import {
  Body,
  Controller,
  ExecutionContext,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
  UnauthorizedException,
  BadRequestException,
  createParamDecorator,
  ForbiddenException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { randomBytes, createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { z } from 'zod';
import type { User } from '../shared/types';
import { pool, tx } from './db';

const key = 'slotly_session';
const hash = (raw: string) => createHash('sha256').update(raw).digest('hex');
const options = () => ({
  httpOnly: true,
  secure: process.env.APP_ORIGIN?.startsWith('https://') ?? false,
  sameSite: 'lax' as const,
  path: '/',
});
const person = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[\p{L}\p{M}][\p{L}\p{M} ’'.-]*$/u);
const profile = z
  .object({
    phone: z.string().trim().min(6).max(32),
    code: z.string().max(10),
    firstName: person.optional(),
    lastName: person.optional(),
  })
  .strict();
const userFields = 'id, first_name AS "firstName", last_name AS "lastName", phone';
export function verifyCode(code: unknown) {
  if (process.env.AUTH_MODE !== 'demo') throw new ForbiddenException('Вход отключён');
  if (code !== '0000') throw new UnauthorizedException('Неверный код подтверждения');
}
async function session(req: Request): Promise<User | null> {
  const token = req.cookies?.[key];
  if (typeof token !== 'string' || token.length !== 64) return null;
  const result = await pool.query<User>(
    `SELECT ${userFields} FROM users JOIN sessions ON user_id=id WHERE token_hash=$1 AND expires_at>now()`,
    [hash(token)],
  );
  return result.rows[0] ?? null;
}
export const CurrentUser = createParamDecorator(async (_: unknown, ctx: ExecutionContext) => {
  const user = await session(ctx.switchToHttp().getRequest());
  if (!user) throw new UnauthorizedException('Войдите снова');
  return user;
});

@Controller('auth')
export class AuthController {
  @Get('me')
  async me(@Req() req: Request) {
    return { user: await session(req), demo: process.env.DEMO_SEED === 'true' };
  }
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async login(@Body() raw: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const parsed = profile.safeParse(raw);
    if (!parsed.success) throw new BadRequestException('Проверьте телефон, имя и фамилию');
    const { phone, code, firstName, lastName } = parsed.data;
    const parsedPhone = parsePhoneNumberFromString(phone, { extract: false });
    if (!parsedPhone?.isPossible() || parsedPhone.ext)
      throw new BadRequestException('Укажите телефон с кодом страны, например +7 900 123-45-67');
    verifyCode(code);
    const token = randomBytes(32).toString('hex');
    const user = await tx(async (db) => {
      if (firstName && lastName)
        await db.query(
          'INSERT INTO users(phone,first_name,last_name) VALUES ($1,$2,$3) ON CONFLICT(phone) DO NOTHING',
          [parsedPhone.number, firstName, lastName],
        );
      const existing = (
        await db.query<User>(`SELECT ${userFields} FROM users WHERE phone=$1`, [parsedPhone.number])
      ).rows[0];
      if (!existing)
        throw new BadRequestException({
          message: 'Для первого входа укажите имя и фамилию',
          code: 'PROFILE_REQUIRED',
        });
      const previous = req.cookies?.[key];
      if (typeof previous === 'string')
        await db.query('DELETE FROM sessions WHERE token_hash=$1', [hash(previous)]);
      await db.query("INSERT INTO sessions VALUES($1,$2,now()+interval '7 days')", [
        hash(token),
        existing.id,
      ]);
      return existing;
    });
    res.cookie(key, token, { ...options(), maxAge: 7 * 86400000 });
    return user;
  }
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = req.cookies?.[key];
    if (typeof token === 'string')
      await pool.query('DELETE FROM sessions WHERE token_hash=$1', [hash(token)]);
    res.clearCookie(key, options());
    return { ok: true };
  }
}
