import pg from 'pg';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
const url = new URL(process.env.TEST_DATABASE_URL ?? 'postgresql://localhost/');
assert.match(url.pathname, /^\/[a-zA-Z0-9_]+_test$/, 'Set TEST_DATABASE_URL to a dedicated *_test database');
const schema = 'ui_' + randomUUID().replaceAll('-', '');
const db = new pg.Client({ connectionString: url.href });
await db.connect();
assert.match((await db.query('select current_database() as db')).rows[0].db, /_test$/);
await db.query('CREATE SCHEMA ' + schema);
url.searchParams.set('options', '-c search_path=' + schema);
Object.assign(process.env, {
  DATABASE_URL: url.href,
  PORT: '3020',
  BIND_HOST: '127.0.0.1',
  APP_ORIGIN: 'http://127.0.0.1:3020',
  AUTH_MODE: 'demo',
  DEMO_SEED: 'true',
  WEBHOOK_URL: '',
});
async function cleanup() {
  await db.query('DROP SCHEMA ' + schema + ' CASCADE');
  await db.end();
}
process.once('SIGTERM', cleanup);
process.once('SIGINT', cleanup);
await import('../dist/server/main.js');
