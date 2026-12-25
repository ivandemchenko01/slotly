import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { after, before, test } from 'node:test';
import pg from 'pg';

const origin = 'http://127.0.0.1:3019';
const schema = 'slotly_api_' + randomUUID().replaceAll('-', '');
let adminPool;
let db;
let server;
let serverDone;
let output = '';

async function eventually(check, description, timeout = 15_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  assert.fail(description);
}

before(async () => {
  const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://localhost/');
  assert.match(
    decodeURIComponent(url.pathname),
    /^\/[a-zA-Z0-9_]+_test$/,
    'TEST_DATABASE_URL must specify a PostgreSQL database ending in _test',
  );
  adminPool = new pg.Pool({ connectionString: url.href, connectionTimeoutMillis: 4000 });
  const {
    rows: [database],
  } = await adminPool.query('SELECT current_database() AS name');
  assert.match(database.name, /_test$/);
  await adminPool.query(`CREATE SCHEMA "${schema}"`);

  url.searchParams.set('options', '-c search_path=' + schema);
  db = new pg.Pool({ connectionString: url.href, connectionTimeoutMillis: 4000 });
  server = spawn(process.execPath, ['dist/server/main.js'], {
    env: {
      ...process.env,
      DATABASE_URL: url.href,
      PORT: '3019',
      BIND_HOST: '127.0.0.1',
      APP_ORIGIN: origin,
      AUTH_MODE: 'demo',
      DEMO_SEED: 'false',
      WEBHOOK_URL: '',
      WEBHOOK_SECRET: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverDone = new Promise((resolve) => server.once('close', resolve));
  server.stdout.on('data', (chunk) => {
    output += chunk;
  });
  server.stderr.on('data', (chunk) => {
    output += chunk;
  });
  await eventually(async () => {
    if (server.exitCode !== null) assert.fail('Test API exited during startup.\n' + output);
    if (!output.includes('Slotly demo')) return false;
    return (await fetch(origin + '/api/health')).ok;
  }, 'Test API did not start');
});

after(async () => {
  if (server) {
    if (server.exitCode === null) server.kill();
    await serverDone;
  }
  try {
    await db?.end();
    if (db) await adminPool.query(`DROP SCHEMA "${schema}" CASCADE`);
  } finally {
    await adminPool?.end();
  }
});

async function request(path, { method = 'GET', cookie, body, headers = {}, status = 200 } = {}) {
  const outgoing = { 'X-Slotly': '1', ...headers };
  if (cookie) outgoing.Cookie = cookie;
  if (body !== undefined) outgoing['Content-Type'] = 'application/json';
  const response = await fetch(origin + '/api' + path, {
    method,
    headers: outgoing,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const raw = await response.text();
  const data = response.headers.get('content-type')?.includes('application/json') ? JSON.parse(raw) : raw;
  if (status !== null) assert.equal(response.status, status, method + ' ' + path + '\n' + raw);
  return { status: response.status, headers: response.headers, data };
}

async function login(number) {
  const phone = '+120255501' + String(number).padStart(2, '0');
  const result = await request('/auth/login', {
    method: 'POST',
    body: { phone, code: '0000', firstName: 'Тест', lastName: 'Клиент' },
  });
  const setCookie = result.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly/i);
  return { ...result.data, cookie: setCookie.split(';')[0] };
}

const settings = {
  business: 'Тестовая студия',
  zone: 'UTC',
  capacity: 3,
  rules: Array.from({ length: 7 }, (_, day) => ({ day: day + 1, from: '09:00', to: '15:00' })),
  daysOff: [],
  version: 0,
};

async function save(owner, patch = {}, status = 200) {
  return (
    await request('/admin/calendar', {
      method: 'PUT',
      cookie: owner.cookie,
      body: { ...settings, ...patch },
      status,
    })
  ).data;
}

async function publicCalendar(calendar) {
  return (await request('/calendars/' + calendar.slug)).data;
}

async function reserve(client, calendar, start, { key = randomUUID(), code = '0000', status = 201 } = {}) {
  return request('/bookings', {
    method: 'POST',
    cookie: client.cookie,
    headers: { 'Idempotency-Key': key },
    body: { slug: calendar.slug, start, code },
    status,
  });
}

async function cancel(client, booking, status = 200) {
  return (
    await request('/bookings/' + booking.id, {
      method: 'DELETE',
      cookie: client.cookie,
      status,
    })
  ).data;
}

async function getIcs(client, booking, status = 200) {
  return request('/bookings/' + booking.id + '/calendar.ics', { cookie: client?.cookie, status });
}

test(
  'booking API enforces visibility, capacity, ownership and idempotency',
  { timeout: 40_000 },
  async () => {
    const [owner, otherOwner, ...clients] = await Promise.all(
      Array.from({ length: 14 }, (_, index) => login(index + 1)),
    );
    await request('/bookings', { status: 401 });

    await request('/admin/calendar', {
      method: 'PUT',
      cookie: owner.cookie,
      headers: { Origin: 'https://example.invalid' },
      body: settings,
      status: 403,
    });
    await request('/admin/calendar', {
      method: 'PUT',
      cookie: owner.cookie,
      headers: { 'X-Slotly': '0' },
      body: settings,
      status: 403,
    });

    const calendar = await save(owner);
    const otherCalendar = await save(otherOwner, { business: 'Вторая студия', capacity: 1 });
    const { slots } = await publicCalendar(calendar);
    const target = slots.find((slot) => Date.parse(slot.start) - Date.now() > 3 * 3_600_000);
    const alternatives = slots.filter(
      (slot) => slot.start !== target.start && Date.parse(slot.start) > Date.parse(target.start),
    );
    const alternative = alternatives[0].start;

    const bookingKeys = clients.map(() => randomUUID());
    await reserve(clients[0], calendar, target.start, { code: '1234', status: 401 });
    await reserve(clients[0], calendar, '0000-01-01T09:00:00.000Z', { status: 400 });
    await reserve(clients[0], calendar, '+275760-09-13T00:00:00.000Z', { status: 400 });
    await reserve(clients[0], calendar, '2027-02-30T09:00:00.000Z', { status: 400 });
    const offGrid = new Date(Date.parse(target.start) + 60_000).toISOString();
    await reserve(clients[0], calendar, offGrid, { status: 409 });

    const results = await Promise.all(
      clients.map((client, index) =>
        reserve(client, calendar, target.start, { key: bookingKeys[index], status: null }),
      ),
    );
    assert.deepEqual(
      results.map((result) => result.status).sort(),
      [201, 201, 201, 409, 409, 409, 409, 409, 409, 409, 409, 409],
    );
    console.info('12 одновременных запросов · 3 места · 3 подтверждения · 9 отказов (409)');

    const winnerIndex = results.findIndex((result) => result.status === 201);
    const loserIndex = results.findIndex((result) => result.status === 409);
    const winner = clients[winnerIndex];
    const loser = clients[loserIndex];
    const booking = results[winnerIndex].data;
    const retryKey = bookingKeys[winnerIndex];

    assert.equal((await reserve(winner, calendar, target.start, { key: retryKey })).data.id, booking.id);
    await reserve(winner, calendar, target.start, { key: retryKey, code: '1234', status: 401 });
    await reserve(winner, calendar, alternative, { key: retryKey, status: 409 });

    const filled = await publicCalendar(calendar);
    assert.equal(filled.slots.find((slot) => slot.start === target.start).free, 0);
    assert.deepEqual(Object.keys(filled).sort(), ['slots', 'slug', 'title', 'zone']);
    assert.deepEqual(Object.keys(filled.slots[0]).sort(), ['capacity', 'free', 'start']);
    assert(!JSON.stringify(filled).includes(winner.phone));

    const dashboard = (await request('/admin', { cookie: owner.cookie })).data;
    assert.equal(dashboard.attendees.find((a) => a.id === booking.id).client.phone, winner.phone);
    const otherDashboard = (await request('/admin', { cookie: otherOwner.cookie })).data;
    assert.deepEqual(otherDashboard.attendees, []);

    await cancel(loser, booking, 404);
    await getIcs(loser, booking, 404);
    await getIcs(undefined, booking, 401);
    assert.deepEqual((await request('/bookings', { cookie: loser.cookie })).data, []);
    const ics = await getIcs(winner, booking);
    assert.match(ics.headers.get('content-type'), /^text\/calendar/);
    assert.match(ics.data, /^BEGIN:VCALENDAR\r\n/);
    assert(ics.data.includes('UID:' + booking.id + '@slotly'));

    const overlap = (await reserve(winner, otherCalendar, target.start)).data;
    const visits = (await request('/bookings', { cookie: winner.cookie })).data;
    assert.deepEqual(new Set(visits.map((visit) => visit.id)), new Set([booking.id, overlap.id]));
    const afterCursor = (await request('/bookings?before=' + visits[0].id, { cookie: winner.cookie })).data;
    assert.deepEqual(afterCursor, [visits[1]]);
    const overlaps = (
      await request('/bookings?overlaps=' + encodeURIComponent(target.start), { cookie: winner.cookie })
    ).data;
    assert.equal(overlaps.length, 2);
    assert.deepEqual(
      (await request('/bookings?overlaps=' + encodeURIComponent(alternative), { cookie: winner.cookie }))
        .data,
      [],
    );

    const cancelled = await cancel(winner, booking);
    assert(cancelled.cancelledAt);
    assert.equal((await cancel(winner, booking)).cancelledAt, cancelled.cancelledAt);
    assert.equal(
      (await reserve(winner, calendar, target.start, { key: retryKey })).data.cancelledAt,
      cancelled.cancelledAt,
    );
    await getIcs(winner, booking, 404);
    assert.equal((await publicCalendar(calendar)).slots.find((slot) => slot.start === target.start).free, 1);
    const replacements = await Promise.all(
      [1, 2].map(() => reserve(loser, calendar, target.start, { key: retryKey })),
    );
    const replacement = replacements[0].data;
    assert.notEqual(replacement.id, booking.id);
    assert.equal(replacements[1].data.id, replacement.id);

    const edits = await Promise.all(
      [1, 2].map((capacity) =>
        request('/admin/calendar', {
          method: 'PUT',
          cookie: owner.cookie,
          status: null,
          body: { ...settings, version: calendar.version, capacity },
        }),
      ),
    );
    assert.deepEqual(edits.map((result) => result.status).sort(), [200, 409]);
    const edited = edits.find((result) => result.status === 200).data;
    assert.equal(edited.version, calendar.version + 1);
    const occupied = (await publicCalendar(calendar)).slots.find((slot) => slot.start === target.start);
    assert.equal(occupied.capacity, edited.capacity);
    assert.equal(occupied.free, 0);
    await reserve(winner, calendar, target.start, { status: 409 });

    const dayOff = alternative.slice(0, 10);
    await save(owner, { version: edited.version, capacity: edited.capacity, daysOff: [dayOff] });
    await reserve(winner, calendar, alternative, { status: 409 });

    // Set a visit near the deadline by database clock without relying on wall time or sleeping.
    await db.query(
      "UPDATE bookings SET starts_at = clock_timestamp() + interval '119 minutes' WHERE id = $1",
      [overlap.id],
    );
    await cancel(winner, overlap, 409);

    const {
      rows: [count],
    } = await db.query('SELECT count(*)::int AS total FROM webhook_outbox');
    assert.equal(count.total, 5);
    const receipt = await eventually(async () => {
      const {
        rows: [row],
      } = await db.query(
        `
      SELECT r.payload FROM webhook_outbox o JOIN webhook_receipts r ON r.event_id = o.id
      WHERE o.booking_id = $1 AND o.status = 'sent'
    `,
        [booking.id],
      );
      return row;
    }, 'Mock receiver did not persist booking event');
    assert.equal(receipt.payload.type, 'booking.created');
    assert.equal(receipt.payload.booking.id, booking.id);
    assert.equal(receipt.payload.client.phone, winner.phone);
    await request('/webhooks/booking-mock', {
      method: 'POST',
      status: 401,
      body: { id: receipt.payload.id },
      headers: { 'X-Webhook-Id': receipt.payload.id, 'X-Webhook-Signature': 'sha256=' + '0'.repeat(64) },
    });
  },
);

test('webhook retries a transient receiver failure', { timeout: 25_000 }, async () => {
  const [owner, client] = await Promise.all([login(15), login(16)]);
  const calendar = await save(owner);
  const {
    slots: [slot],
  } = await publicCalendar(calendar);
  await db.query(`
    CREATE FUNCTION reject_fixture_webhook() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NEW.payload->'booking'->>'slug' = TG_ARGV[0] THEN
        RAISE EXCEPTION 'fixture receiver offline';
      END IF;
      RETURN NEW;
    END
    $$;
  `);
  assert.match(calendar.slug, /^[\w-]+$/);
  await db.query(`
    CREATE TRIGGER fixture_webhook_failure BEFORE INSERT ON webhook_receipts
    FOR EACH ROW EXECUTE FUNCTION reject_fixture_webhook('${calendar.slug}')
  `);
  let booking;
  try {
    booking = (await reserve(client, calendar, slot.start)).data;
    await eventually(async () => {
      const {
        rows: [row],
      } = await db.query(
        "SELECT id FROM webhook_outbox WHERE booking_id = $1 AND status = 'pending' AND attempts >= 1",
        [booking.id],
      );
      return row;
    }, 'Outbox did not schedule a retry');
  } finally {
    await db.query('DROP TRIGGER fixture_webhook_failure ON webhook_receipts');
  }

  await eventually(async () => {
    const {
      rows: [row],
    } = await db.query(
      `
      SELECT o.attempts FROM webhook_outbox o JOIN webhook_receipts r ON r.event_id = o.id
      WHERE o.booking_id = $1 AND o.status = 'sent'
    `,
      [booking.id],
    );
    return row?.attempts >= 2;
  }, 'Webhook was not delivered after the receiver recovered');
});

test('booking, outbox and key roll back together on a write failure', async () => {
  const owner = await login(17);
  const client = await login(18);
  const calendar = await save(owner, { capacity: 1 });
  const target = (await publicCalendar(calendar)).slots.find(
    (s) => Date.parse(s.start) > Date.now() + 3600000,
  );
  const key = randomUUID();
  await db.query(`
    CREATE FUNCTION fail_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'outbox unavailable'; END $$;
    CREATE TRIGGER fixture_rollback BEFORE INSERT ON webhook_outbox
    FOR EACH ROW EXECUTE FUNCTION fail_insert()
  `);
  try {
    await reserve(client, calendar, target.start, { key, status: 500 });
    assert.equal((await db.query('SELECT 1 FROM booking_requests WHERE request_key=$1', [key])).rowCount, 0);
    assert.equal((await db.query('SELECT 1 FROM bookings WHERE client_id=$1', [client.id])).rowCount, 0);
    assert.equal((await publicCalendar(calendar)).slots.find((s) => s.start === target.start).free, 1);
  } finally {
    await db.query('DROP TRIGGER fixture_rollback ON webhook_outbox');
  }
  const booking = (await reserve(client, calendar, target.start, { key })).data;
  assert.ok(booking.id);
  const again = (await reserve(client, calendar, target.start)).data;
  assert.equal(booking.id, again.id);
  assert.equal(
    (await db.query('SELECT 1 FROM webhook_outbox WHERE booking_id=$1', [booking.id])).rowCount,
    1,
  );
  await request('/auth/logout', { method: 'POST', cookie: client.cookie });
  await request('/bookings', { cookie: client.cookie, status: 401 });
});
