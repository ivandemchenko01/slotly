import 'reflect-metadata';
import { Controller, Get, Module, OnModuleDestroy } from '@nestjs/common';
import { APP_GUARD, NestFactory } from '@nestjs/core';
import { SkipThrottle, ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { resolve } from 'node:path';
import { AuthController } from './auth';
import { BookingController } from './booking';
import { CalendarController } from './calendar';
import { WebhookWorker, WebhookController } from './webhook';
import { SafeErrors } from './errors';
import { pool, setup } from './db';

@Controller()
class Health {
  @Get('health')
  @SkipThrottle()
  async check() {
    await pool.query('SELECT 1');
    return { status: 'ok' };
  }
}
@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60000, limit: 180 }])],
  controllers: [Health, AuthController, BookingController, CalendarController, WebhookController],
  providers: [WebhookWorker, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
class AppModule implements OnModuleDestroy {
  private readonly cleanup = setInterval(
    () =>
      pool
        .query('DELETE FROM sessions WHERE expires_at < now()')
        .catch(() => console.warn('Session cleanup skipped')),
    3600000,
  ).unref();
  onModuleDestroy() {
    clearInterval(this.cleanup);
  }
}
async function bootstrap() {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.BIND_HOST || '127.0.0.1';
  const origin = new URL(process.env.APP_ORIGIN || 'http://localhost:' + port);
  if (process.env.AUTH_MODE !== 'demo')
    throw new Error('Only AUTH_MODE=demo is supported. Never use test codes for real data.');
  if (
    !['localhost', '127.0.0.1'].includes(origin.hostname) &&
    (origin.protocol !== 'https:' || process.env.ALLOW_RESTRICTED_DEMO !== 'true')
  )
    throw new Error('The demo requires localhost or a restricted HTTPS perimeter.');
  if (!process.env.DATABASE_URL && !process.env.PGHOST) throw new Error('Configure DATABASE_URL or PGHOST');
  await setup();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  app.useGlobalFilters(new SafeErrors());
  app.disable('x-powered-by');
  if (origin.protocol === 'https:') app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { 'upgrade-insecure-requests': origin.protocol === 'https:' ? [] : null },
      },
      strictTransportSecurity: origin.protocol === 'https:',
    }),
  );
  app.use(cookieParser());
  const assets = resolve('dist/public');
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (req.path !== '/health' && req.path !== '/webhooks/booking-mock') {
      if (
        req.headers.host !== origin.host ||
        (req.headers.origin && req.headers.origin !== origin.origin) ||
        (!['GET', 'HEAD'].includes(req.method) && req.headers['x-slotly'] !== '1')
      ) {
        res.status(403).json({ message: 'Откройте приложение с его основного адреса' });
        return;
      }
    }
    next();
  });
  app.use(express.static(assets, { index: false }));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' && /^\/(?:admin|visits|c\/[\w-]+)?\/?$/.test(req.path))
      return res.sendFile(resolve(assets, 'index.html'));
    next();
  });
  await app.listen(port, host);
  console.info('Slotly demo', origin.origin);
}
bootstrap().catch((error) => {
  console.error('Startup failed', error.message);
  process.exit(1);
});
