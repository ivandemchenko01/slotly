import {
  BadRequestException,
  Controller,
  Headers,
  HttpCode,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { pool, tx } from './db';

const mockSecret = randomBytes(32);
const maxAttempts = 5;
const signaturePattern = /^sha256=[a-f0-9]{64}$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function signature(body: string | Buffer, eventId: string, secret: string | Buffer): string {
  return (
    'sha256=' +
    createHmac('sha256', secret)
      .update(eventId + '.')
      .update(body)
      .digest('hex')
  );
}

interface EventRow {
  id: string;
  payload: object;
  attempts: number;
  lease_token: string;
}

@Controller('webhooks')
export class WebhookController {
  @Post('booking-mock')
  @HttpCode(204)
  async receive(
    @Req() request: { rawBody?: Buffer },
    @Headers('x-webhook-id') eventId?: string,
    @Headers('x-webhook-signature') supplied?: string,
  ): Promise<void> {
    if (!request.rawBody || !eventId || !uuidPattern.test(eventId)) {
      throw new BadRequestException('Некорректное событие webhook.');
    }
    const expected = signature(request.rawBody, eventId, mockSecret);
    if (
      !supplied ||
      !signaturePattern.test(supplied) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
    ) {
      throw new UnauthorizedException('Некорректная подпись webhook.');
    }
    await pool.query(
      `
      INSERT INTO webhook_receipts(event_id, payload) VALUES ($1, $2::jsonb)
      ON CONFLICT DO NOTHING
    `,
      [eventId, request.rawBody.toString('utf8')],
    );
  }
}

@Injectable()
export class WebhookWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookWorker.name);
  private readonly url: string;
  private readonly secret: string | Buffer;
  private timer?: ReturnType<typeof setInterval>;
  private inFlight?: Promise<void>;

  constructor() {
    const external = process.env.WEBHOOK_URL?.trim();
    const secret = process.env.WEBHOOK_SECRET;
    if (external) {
      const endpoint = new URL(external);
      const local =
        endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
      if ((!local && endpoint.protocol !== 'https:') || endpoint.username || endpoint.password || !secret) {
        throw new Error(
          'WEBHOOK_URL требует HTTPS (кроме localhost), без учётных данных. Настройте WEBHOOK_SECRET.',
        );
      }
    }
    this.url = external || 'http://127.0.0.1:' + (process.env.PORT || '3000') + '/api/webhooks/booking-mock';
    this.secret = external && secret ? secret : mockSecret;
  }

  onModuleInit(): void {
    this.timer = setInterval(() => {
      if (this.inFlight) return;
      this.inFlight = this.deliverNext()
        .catch(() => {
          this.logger.warn('Не удалось обработать очередь webhook.');
        })
        .finally(() => {
          this.inFlight = undefined;
        });
    }, 500);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    clearInterval(this.timer);
    await this.inFlight;
  }

  private async claim(): Promise<EventRow | undefined> {
    return tx(async (db) => {
      // Lock expired terminal leases with SKIP LOCKED as well as dispatchable events.
      await db.query(
        `
        WITH expired AS (
          SELECT id FROM webhook_outbox
          WHERE status = 'sending' AND leased_until <= now() AND attempts >= $1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE webhook_outbox SET status = 'failed', leased_until = NULL, lease_token = NULL
        FROM expired WHERE webhook_outbox.id = expired.id
      `,
        [maxAttempts],
      );
      const { rows } = await db.query<EventRow>(
        `
        WITH next_event AS (
          SELECT id FROM webhook_outbox
          WHERE attempts < $1
            AND ((status = 'pending' AND available_at <= now())
              OR (status = 'sending' AND leased_until <= now()))
          ORDER BY available_at, id
          LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        UPDATE webhook_outbox
        SET status = 'sending', attempts = attempts + 1,
            leased_until = now() + interval '20 seconds', lease_token = gen_random_uuid()
        FROM next_event WHERE webhook_outbox.id = next_event.id
        RETURNING webhook_outbox.id, payload, attempts, lease_token
      `,
        [maxAttempts],
      );
      return rows[0];
    });
  }

  private async deliverNext(): Promise<void> {
    const event = await this.claim();
    if (!event) return;
    const body = JSON.stringify({ ...event.payload, id: event.id });
    let delivered = false;
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Id': event.id,
          'X-Webhook-Signature': signature(body, event.id, this.secret),
        },
        body,
      });
      delivered = response.ok;
      await response.body?.cancel();
    } catch {
      // The receiver may have committed the event before the connection closed.
    }

    const status = delivered ? 'sent' : event.attempts >= maxAttempts ? 'failed' : 'pending';
    const delay = Math.min(60, 2 ** event.attempts);
    await pool.query(
      `
      UPDATE webhook_outbox SET status = $3, lease_token = NULL, leased_until = NULL,
        available_at = now() + $4 * interval '1 second'
      WHERE id = $1 AND lease_token = $2
    `,
      [event.id, event.lease_token, status, delay],
    );
  }
}
