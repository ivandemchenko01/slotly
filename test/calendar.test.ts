import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PoolClient } from 'pg';
import {
  applyOccupancy,
  generateStarts,
  isScheduledStart,
  isSlotAvailable,
  validateSettings,
} from '../server/calendar';
import type { Calendar, Settings } from '../shared/types';

const settings: Settings = {
  business: 'Студия',
  zone: 'Europe/Moscow',
  capacity: 2,
  rules: [{ day: 1, from: '09:30', to: '12:00' }],
  daysOff: [],
  version: 0,
};

const iso = (starts: number[]) => starts.map((start) => new Date(start).toISOString());

test('uses local dates and 60-minute windows and starts strictly after now', () => {
  const starts = generateStarts(
    {
      ...settings,
      rules: [...settings.rules, { day: 1, from: '23:00', to: '24:00' }],
      daysOff: ['2026-12-28'],
    },
    Date.parse('2026-12-21T06:30:00Z'),
  );
  assert.deepEqual(iso(starts).slice(0, 5), [
    '2026-12-21T07:30:00.000Z',
    '2026-12-21T20:00:00.000Z',
    '2027-01-04T06:30:00.000Z',
    '2027-01-04T07:30:00.000Z',
    '2027-01-04T20:00:00.000Z',
  ]);
});

test('covers exactly 30 local dates including today', () => {
  const daily = {
    ...settings,
    rules: Array.from({ length: 7 }, (_, i) => ({ day: i + 1, from: '10:00', to: '11:00' })),
  };
  const now = Date.parse('2026-12-20T23:00:00Z');
  const starts = generateStarts(daily, now);
  assert.equal(starts.length, 30);
  assert.equal(iso(starts)[0], '2026-12-21T07:00:00.000Z');
  assert.equal(iso(starts).at(-1), '2027-01-19T07:00:00.000Z');
  assert(starts.every((start) => isScheduledStart(daily, start, now)));
  assert(!isScheduledStart(daily, Date.parse('2027-01-20T07:00:00Z'), now));
  assert(!isScheduledStart(daily, starts[0] + 1, now));
  assert(!isScheduledStart(daily, starts[0], starts[0]));
  assert(!isScheduledStart({ ...daily, daysOff: ['2026-12-21'] }, starts[0], now));
});

test('does not offer appointments touching a missing or ambiguous DST hour', () => {
  const sunday = {
    ...settings,
    zone: 'America/New_York',
    rules: [{ day: 7, from: '00:00', to: '05:00' }],
  };
  const spring = iso(generateStarts(sunday, Date.parse('2026-03-08T04:00:00Z')));
  assert.deepEqual(
    spring.filter((start) => start.startsWith('2026-03-08')),
    ['2026-03-08T05:00:00.000Z', '2026-03-08T07:00:00.000Z', '2026-03-08T08:00:00.000Z'],
  );
  const autumn = iso(generateStarts(sunday, Date.parse('2026-11-01T03:00:00Z')));
  assert.deepEqual(
    autumn.filter((start) => start.startsWith('2026-11-01')),
    ['2026-11-01T07:00:00.000Z', '2026-11-01T08:00:00.000Z', '2026-11-01T09:00:00.000Z'],
  );
  const beforeAutumn = Date.parse('2026-11-01T03:00:00Z');
  assert(!isScheduledStart(sunday, Date.parse('2026-11-01T05:00:00Z'), beforeAutumn));
  assert(!isScheduledStart(sunday, Date.parse('2026-11-01T06:00:00Z'), beforeAutumn));
  assert(isScheduledStart(sunday, Date.parse('2026-11-01T07:00:00Z'), beforeAutumn));
});

test('checks occupancy only within one hour on either side of the requested start', async () => {
  const now = new Date('2026-12-21T06:00:00Z');
  const start = Date.parse('2026-12-21T06:30:00Z');
  const calendar: Calendar = { ...settings, id: 'test-calendar', slug: 'studio', title: 'Студия' };
  let requests = 0;
  const db = {
    async query(sql: string, params?: unknown[]) {
      if (!params) return { rows: [{ server_now: now }] };
      requests++;
      assert.match(sql, /starts_at > \$2 AND starts_at < \$3/);
      assert.deepEqual(params, [calendar.id, new Date(start - 3_600_000), new Date(start + 3_600_000)]);
      return { rows: [{ starts_at: new Date(start + 15 * 60_000), count: 1 }] };
    },
  } as unknown as PoolClient;
  assert(!(await isSlotAvailable(db, calendar, start + 1)));
  assert.equal(requests, 0);
  assert(!(await isSlotAvailable(db, calendar, start)));
  assert.equal(requests, 1);
});

test('retains a fully booked start and hides new starts overlapping an existing visit', () => {
  const starts = ['09:00', '10:00', '11:00', '12:00'].map((time) => Date.parse(`2026-12-21T${time}:00Z`));
  const visits = [
    { start: starts[0], count: 3 },
    { start: Date.parse('2026-12-21T10:30:00Z'), count: 1 },
  ];
  assert.deepEqual(applyOccupancy(starts, 2, visits), [
    { start: '2026-12-21T09:00:00.000Z', capacity: 2, free: 0 },
    { start: '2026-12-21T12:00:00.000Z', capacity: 2, free: 2 },
  ]);
});

test('rejects overlapping windows, short windows and invalid calendar data', () => {
  assert.throws(
    () =>
      validateSettings({
        ...settings,
        rules: [...settings.rules, { day: 1, from: '11:00', to: '12:00' }],
      }),
    /пересекаться/,
  );
  assert.throws(
    () =>
      validateSettings({
        ...settings,
        rules: [{ day: 1, from: '10:00', to: '10:59' }],
      }),
    /60 минут/,
  );
  assert.throws(() => validateSettings({ ...settings, daysOff: ['2026-02-30'] }), /даты/);
  assert.throws(() => validateSettings({ ...settings, capacity: 101 }), /вместимость/);
  assert.throws(() => validateSettings({ ...settings, zone: 'Unknown/Zone' }), /часовой пояс/);
});
