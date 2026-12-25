import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import type { Booking, User } from '../shared/types';
import { asBooking, type BookingRow } from './attendees';
import { CurrentUser, verifyCode } from './auth';
import { isSlotAvailable, loadCalendar } from './calendar';
import { pool, tx } from './db';

const bookingSelect = `
  SELECT b.id, c.slug, c.zone, b.starts_at, b.cancelled_at,
         COALESCE(NULLIF(c.business, ''), concat_ws(' ', owner.first_name, owner.last_name)) AS title
  FROM bookings b
  JOIN calendars c ON c.id = b.calendar_id
  JOIN users owner ON owner.id = c.owner_id
`;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const isoStartPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

function validStart(start: unknown): start is string {
  return (
    typeof start === 'string' &&
    isoStartPattern.test(start) &&
    !start.startsWith('0000-') &&
    Number.isFinite(Date.parse(start)) &&
    new Date(start).toISOString() === start
  );
}

function icsDate(date: Date): string {
  return date.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
}

function icsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function foldIcs(line: string): string {
  const parts: string[] = [];
  let part = '';
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > 75) {
      parts.push(part);
      part = ' ';
      size = 1;
    }
    part += char;
    size += bytes;
  }
  parts.push(part);
  return parts.join('\r\n');
}

async function bookingById(db: PoolClient, id: string): Promise<Booking> {
  const { rows } = await db.query<BookingRow>(bookingSelect + ' WHERE b.id = $1', [id]);
  if (!rows[0]) throw new NotFoundException('Запись не найдена.');
  return asBooking(rows[0]);
}

@Controller('bookings')
export class BookingController {
  @Get()
  async list(
    @CurrentUser() user: User,
    @Query('overlaps') overlaps?: string,
    @Query('before') before?: string,
  ): Promise<Booking[]> {
    if (overlaps !== undefined) {
      if (!validStart(overlaps)) throw new BadRequestException('Неверное время визита');
      const { rows } = await pool.query<BookingRow>(
        bookingSelect +
          `
        WHERE b.client_id=$1 AND b.cancelled_at IS NULL
        AND b.starts_at > $2::timestamptz - interval '1 hour'
        AND b.starts_at < $2::timestamptz + interval '1 hour'
        ORDER BY b.starts_at, b.id`,
        [user.id, overlaps],
      );
      return rows.map(asBooking);
    }
    if (before !== undefined && (typeof before !== 'string' || !uuidPattern.test(before)))
      throw new BadRequestException('Неверный курсор');
    const cursor = before
      ? ` AND (b.starts_at,b.id) < (SELECT starts_at,id FROM bookings WHERE client_id=$1 AND id=$2)`
      : '';
    const { rows } = await pool.query<BookingRow>(
      bookingSelect + ' WHERE b.client_id = $1' + cursor + ' ORDER BY b.starts_at DESC, b.id DESC LIMIT 50',
      before ? [user.id, before] : [user.id],
    );
    return rows.map(asBooking);
  }

  @Get(':id/calendar.ics')
  @Header('Content-Type', 'text/calendar; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="booking.ics"')
  @Header('Cache-Control', 'private, no-store')
  async calendarFile(@CurrentUser() user: User, @Param('id') id: string): Promise<string> {
    if (!uuidPattern.test(id)) throw new NotFoundException('Запись не найдена.');
    const booking = await tx(async (db) => {
      const { rows } = await db.query<BookingRow>(
        bookingSelect + ' WHERE b.id = $1 AND b.client_id = $2 AND b.cancelled_at IS NULL',
        [id, user.id],
      );
      if (!rows[0]) throw new NotFoundException('Запись не найдена.');
      return rows[0];
    });
    return (
      [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Slotly//Booking//RU',
        'BEGIN:VEVENT',
        `UID:${booking.id}@slotly`,
        `DTSTAMP:${icsDate(new Date())}`,
        `DTSTART:${icsDate(booking.starts_at)}`,
        `DTEND:${icsDate(new Date(booking.starts_at.getTime() + 3_600_000))}`,
        `SUMMARY:${icsText(booking.title)}`,
        'END:VEVENT',
        'END:VCALENDAR',
      ]
        .map(foldIcs)
        .join('\r\n') + '\r\n'
    );
  }

  @Post()
  async create(
    @CurrentUser() user: User,
    @Headers('idempotency-key') key: string | undefined,
    @Body() body: { slug?: unknown; start?: unknown; code?: unknown } | undefined,
  ): Promise<Booking> {
    verifyCode(body?.code);
    const slug = body?.slug;
    const start = body?.start;
    if (!key || !uuidPattern.test(key)) {
      throw new BadRequestException('Укажите UUID в заголовке Idempotency-Key.');
    }
    if (typeof slug !== 'string' || !slug || slug.length > 200 || slug.includes('\0') || !validStart(start)) {
      throw new BadRequestException('Укажите календарь и время из списка доступных.');
    }

    return tx(async (db) => {
      // A competing insert of the same key waits for this transaction to finish.
      await db.query(
        `
        INSERT INTO booking_requests(client_id, request_key, slug, starts_at)
        VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING
      `,
        [user.id, key, slug, start],
      );
      const { rows: requests } = await db.query<{ same_payload: boolean; booking_id: string | null }>(
        `
        SELECT slug = $3 AND starts_at = $4::timestamptz AS same_payload, booking_id
        FROM booking_requests WHERE client_id = $1 AND request_key = $2
      `,
        [user.id, key, slug, start],
      );
      const request = requests[0];
      if (!request.same_payload) {
        throw new ConflictException('Этот ключ запроса уже использован для другой записи.');
      }
      if (request.booking_id) return bookingById(db, request.booking_id);

      const calendar = await loadCalendar(db, slug, true);
      const { rows: active } = await db.query<{ id: string }>(
        `
        SELECT id FROM bookings
        WHERE calendar_id = $1 AND client_id = $2 AND starts_at = $3 AND cancelled_at IS NULL
      `,
        [calendar.id, user.id, start],
      );

      let booking: Booking;
      if (active[0]) {
        booking = await bookingById(db, active[0].id);
      } else {
        if (!(await isSlotAvailable(db, calendar, Date.parse(start)))) {
          throw new ConflictException('Это время недоступно для записи.');
        }
        const { rows } = await db.query<{ id: string }>(
          `
          INSERT INTO bookings(calendar_id, client_id, starts_at)
          SELECT $1, $2, $3::timestamptz WHERE $3::timestamptz > clock_timestamp()
          RETURNING id
        `,
          [calendar.id, user.id, start],
        );
        if (!rows[0]) throw new ConflictException('Это время недоступно для записи.');
        booking = await bookingById(db, rows[0].id);
        await db.query('INSERT INTO webhook_outbox(booking_id, payload) VALUES ($1, $2)', [
          booking.id,
          JSON.stringify({
            type: 'booking.created',
            booking,
            client: { firstName: user.firstName, lastName: user.lastName, phone: user.phone },
          }),
        ]);
      }

      await db.query(
        `
        UPDATE booking_requests SET booking_id = $3 WHERE client_id = $1 AND request_key = $2
      `,
        [user.id, key, booking.id],
      );
      return booking;
    });
  }

  @Delete(':id')
  async cancel(@CurrentUser() user: User, @Param('id') id: string): Promise<Booking> {
    if (!uuidPattern.test(id)) throw new NotFoundException('Запись не найдена.');
    return tx(async (db) => {
      const { rows } = await db.query<{ calendar_id: string }>(
        'SELECT calendar_id FROM bookings WHERE id = $1 AND client_id = $2',
        [id, user.id],
      );
      if (!rows[0]) throw new NotFoundException('Запись не найдена.');
      await db.query('SELECT id FROM calendars WHERE id = $1 FOR UPDATE', [rows[0].calendar_id]);
      const { rowCount } = await db.query(
        `
        UPDATE bookings SET cancelled_at = clock_timestamp()
        WHERE id = $1 AND client_id = $2 AND cancelled_at IS NULL
          AND starts_at >= clock_timestamp() + interval '2 hours'
      `,
        [id, user.id],
      );
      const booking = await bookingById(db, id);
      if (!rowCount && !booking.cancelledAt) {
        throw new ConflictException('Отменить запись можно минимум за два часа до начала.');
      }
      return booking;
    });
  }
}
