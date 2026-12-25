import { randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { DateTime, IANAZone } from 'luxon';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Calendar, Dashboard, PublicCalendar, Settings, Slot, User } from '../shared/types';
import { CurrentUser } from './auth';
import { listAttendees } from './attendees';
import { tx } from './db';

const HOUR_MS = 60 * 60 * 1000;
const PUBLIC_DAYS = 30;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const settingsSchema = z.object({
  business: z
    .string()
    .trim()
    .max(100)
    .regex(/^[^\p{Cc}]*$/u),
  zone: z
    .string()
    .max(100)
    .refine((zone) => IANAZone.isValidZone(zone)),
  capacity: z.number().int().min(1).max(100),
  rules: z
    .array(
      z.object({
        day: z.number().int().min(1).max(7),
        from: z.string().regex(CLOCK),
        to: z.string().refine((time) => time === '24:00' || CLOCK.test(time)),
      }),
    )
    .min(1)
    .max(168),
  daysOff: z
    .array(z.string().refine((date) => DATE.test(date) && DateTime.fromISO(date, { zone: 'utc' }).isValid))
    .max(365),
  version: z.number().int().min(0).max(2_147_483_646),
});

function minutes(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

export function validateSettings(raw: unknown): Settings {
  const parsed = settingsSchema.safeParse(raw);
  if (!parsed.success) {
    const messages: Record<string, string> = {
      business: 'Введите название длиной до 100 символов.',
      zone: 'Выберите действующий часовой пояс.',
      capacity: 'Укажите вместимость от 1 до 100 участников.',
      rules: 'Укажите рабочие дни и корректные интервалы времени.',
      daysOff: 'Укажите даты исключений в формате ГГГГ-ММ-ДД.',
      version: 'Обновите страницу и повторите сохранение.',
    };
    const field = String(parsed.error.issues[0]?.path[0] ?? '');
    throw new BadRequestException(messages[field] ?? 'Проверьте настройки расписания.');
  }
  const settings = parsed.data;
  settings.rules.sort((a, b) => a.day - b.day || a.from.localeCompare(b.from));
  for (const [index, rule] of settings.rules.entries()) {
    if (minutes(rule.to) - minutes(rule.from) < 60) {
      throw new BadRequestException('Рабочий интервал должен длиться минимум 60 минут.');
    }
    const previous = settings.rules[index - 1];
    if (previous?.day === rule.day && minutes(previous.to) > minutes(rule.from)) {
      throw new BadRequestException('Рабочие интервалы одного дня не должны пересекаться.');
    }
  }
  settings.daysOff = [...new Set(settings.daysOff)].sort();
  return settings;
}

function localTime(day: DateTime, minute: number, zone: string): DateTime | undefined {
  // Advance the civil date in UTC before applying the calendar zone.
  const civil = day.plus({ minutes: minute });
  const local = civil.setZone(zone, { keepLocalTime: true });
  if (local.hour !== civil.hour || local.minute !== civil.minute || local.day !== civil.day) {
    return undefined;
  }
  return local.getPossibleOffsets().length === 1 ? local : undefined;
}

function civilDay(time: number, zone: string): DateTime {
  const { year, month, day } = DateTime.fromMillis(time, { zone });
  return DateTime.utc(year, month, day);
}

function* dailyStarts(
  settings: Settings,
  day: DateTime,
  excluded: Set<string>,
  now: number,
): Generator<number> {
  if (excluded.has(day.toISODate()!)) return;
  for (const rule of settings.rules) {
    if (rule.day !== day.weekday) continue;
    const end = minutes(rule.to);
    for (let minute = minutes(rule.from); minute + 60 <= end; minute += 60) {
      const start = localTime(day, minute, settings.zone)?.toMillis();
      const finish = localTime(day, minute + 60, settings.zone)?.toMillis();
      if (start !== undefined && start > now && finish === start + HOUR_MS) {
        yield start;
      }
    }
  }
}

export function generateStarts(settings: Settings, now = Date.now()): number[] {
  const firstDay = civilDay(now, settings.zone);
  const excluded = new Set(settings.daysOff);
  const starts: number[] = [];
  for (let offset = 0; offset < PUBLIC_DAYS; offset++) {
    starts.push(...dailyStarts(settings, firstDay.plus({ days: offset }), excluded, now));
  }
  return starts.sort((a, b) => a - b);
}

export function isScheduledStart(settings: Settings, start: number, now: number): boolean {
  if (start <= now) return false;
  const day = civilDay(start, settings.zone);
  const firstDay = civilDay(now, settings.zone);
  if (day < firstDay || day >= firstDay.plus({ days: PUBLIC_DAYS })) return false;
  for (const offered of dailyStarts(settings, day, new Set(settings.daysOff), now)) {
    if (start === offered) return true;
  }
  return false;
}

interface CalendarRow {
  id: string;
  slug: string;
  business: string;
  zone: string;
  capacity: number;
  rules: Settings['rules'];
  days_off: Settings['daysOff'];
  version: number;
  title: string;
}

const calendarQuery = `
  SELECT calendars.*, COALESCE(NULLIF(calendars.business, ''), owner.first_name || ' ' || owner.last_name) AS title
  FROM calendars JOIN users AS owner ON owner.id = calendars.owner_id
`;

function toCalendar(row: CalendarRow): Calendar {
  return {
    id: row.id,
    slug: row.slug,
    business: row.business,
    title: row.title,
    zone: row.zone,
    capacity: row.capacity,
    rules: row.rules,
    daysOff: row.days_off,
    version: row.version,
  };
}

export async function loadCalendar(db: PoolClient, slug: string, lock: boolean): Promise<Calendar> {
  const {
    rows: [row],
  } = await db.query<CalendarRow>(
    `${calendarQuery} WHERE calendars.slug = $1 ${lock ? 'FOR UPDATE OF calendars' : ''}`,
    [slug],
  );
  if (!row) throw new NotFoundException('Календарь не найден.');
  return toCalendar(row);
}

export function applyOccupancy(
  starts: number[],
  capacity: number,
  visits: { start: number; count: number }[],
): Slot[] {
  const slots: Slot[] = [];
  let index = 0;
  for (const start of starts) {
    while (index < visits.length && visits[index].start <= start - HOUR_MS) index++;
    const first = visits[index];
    const current = first?.start === start ? first : undefined;
    const other = current ? visits[index + 1] : first;
    if (other && other.start < start + HOUR_MS) continue;
    slots.push({
      start: new Date(start).toISOString(),
      capacity,
      free: Math.max(0, capacity - (current?.count ?? 0)),
    });
  }
  return slots;
}

async function occupiedSlots(db: PoolClient, calendar: Calendar, starts: number[]): Promise<Slot[]> {
  const { rows } = await db.query<{ starts_at: Date; count: number }>(
    `
    SELECT starts_at, count(*)::int AS count
    FROM bookings
    WHERE calendar_id = $1 AND cancelled_at IS NULL
      AND starts_at > $2 AND starts_at < $3
    GROUP BY starts_at ORDER BY starts_at
  `,
    [calendar.id, new Date(starts[0] - HOUR_MS), new Date(starts[starts.length - 1] + HOUR_MS)],
  );
  return applyOccupancy(
    starts,
    calendar.capacity,
    rows.map((row) => ({
      start: row.starts_at.getTime(),
      count: row.count,
    })),
  );
}

export async function listSlots(db: PoolClient, calendar: Calendar): Promise<Slot[]> {
  const starts = generateStarts(calendar);
  return starts.length ? occupiedSlots(db, calendar, starts) : [];
}

// The caller holds the calendar lock while checking availability and inserting.
export async function isSlotAvailable(db: PoolClient, calendar: Calendar, start: number): Promise<boolean> {
  const {
    rows: [clock],
  } = await db.query<{ server_now: Date }>('SELECT clock_timestamp() AS server_now');
  if (!isScheduledStart(calendar, start, clock.server_now.getTime())) return false;
  const [slot] = await occupiedSlots(db, calendar, [start]);
  return slot !== undefined && slot.free > 0;
}

type EmptyDashboard = { calendar: null; slots: []; attendees: [] };

@Controller()
export class CalendarController {
  @Get('calendars/:slug')
  publicCalendar(@Param('slug') slug: string): Promise<PublicCalendar> {
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(slug)) throw new NotFoundException('Календарь не найден.');
    return tx(async (db) => {
      const calendar = await loadCalendar(db, slug, false);
      const slots = await listSlots(db, calendar);
      return { slug: calendar.slug, title: calendar.title, zone: calendar.zone, slots };
    }, 'snapshot');
  }

  @Get('admin')
  dashboard(@CurrentUser() user: User): Promise<Dashboard | EmptyDashboard> {
    return tx(async (db) => {
      const {
        rows: [row],
      } = await db.query<CalendarRow>(`${calendarQuery} WHERE calendars.owner_id = $1`, [user.id]);
      if (!row) return { calendar: null, slots: [], attendees: [] };
      const calendar = toCalendar(row);
      const slots = await listSlots(db, calendar);
      const attendees = await listAttendees(db, calendar);
      return { calendar, slots, attendees };
    }, 'snapshot');
  }

  @Put('admin/calendar')
  save(@CurrentUser() user: User, @Body() raw: unknown): Promise<Calendar> {
    const settings = validateSettings(raw);
    return tx(async (db) => {
      // Serialize first-time setups as well as updates for the same owner.
      await db.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id]);
      const {
        rows: [existing],
      } = await db.query<CalendarRow>(
        `${calendarQuery} WHERE calendars.owner_id = $1 FOR UPDATE OF calendars`,
        [user.id],
      );
      if (settings.version !== (existing?.version ?? 0)) {
        throw new ConflictException('Расписание уже изменилось. Обновите страницу и повторите сохранение.');
      }
      if (existing && existing.zone !== settings.zone) {
        throw new BadRequestException('После создания календаря его часовой пояс зафиксирован.');
      }
      const fields = [
        settings.business,
        settings.zone,
        settings.capacity,
        JSON.stringify(settings.rules),
        JSON.stringify(settings.daysOff),
        user.id,
      ];
      if (existing) {
        await db.query(
          `
          UPDATE calendars SET business = $1, zone = $2, capacity = $3, rules = $4,
            days_off = $5, version = version + 1 WHERE owner_id = $6
        `,
          fields,
        );
      } else {
        await db.query(
          `
          INSERT INTO calendars (business, zone, capacity, rules, days_off, owner_id, slug)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
        `,
          [...fields, randomBytes(12).toString('base64url')],
        );
      }
      const {
        rows: [saved],
      } = await db.query<CalendarRow>(`${calendarQuery} WHERE calendars.owner_id = $1`, [user.id]);
      return toCalendar(saved);
    });
  }
}
