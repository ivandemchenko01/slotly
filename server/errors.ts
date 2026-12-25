import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Request, Response } from 'express';

// Do not emit pg error details, request bodies, phone numbers or session cookies.
@Catch()
export class SafeErrors implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    if (res.headersSent) return;
    if (error instanceof HttpException && error.getStatus() < 500) {
      const body = error.getResponse();
      res.status(error.getStatus()).json(typeof body === 'string' ? { message: body } : body);
      return;
    }
    const requestId = randomUUID();
    const request = ctx.getRequest<Request>();
    const code = (error as { code?: unknown })?.code;
    const databaseCode = typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : undefined;
    const transient =
      ['40001', '40P01', '57014', '57P01', '53300', '55P03'].includes(databaseCode ?? '') ||
      databaseCode?.startsWith('08');
    Logger.error(
      JSON.stringify({ requestId, route: request.route?.path, method: request.method, code: databaseCode }),
      'HTTP',
    );
    res.status(transient ? 503 : 500).json({ requestId, message: 'Повторите попытку позже' });
  }
}
