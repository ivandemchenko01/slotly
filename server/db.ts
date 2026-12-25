import { Pool, PoolClient } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const env = process.env;
export const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 16,
  connectionTimeoutMillis: 4000,
  statement_timeout: 8000,
  idle_in_transaction_session_timeout: 10000,
  ...(env.PG_CA ? { ssl: { ca: readFileSync(env.PG_CA, 'utf8'), rejectUnauthorized: true } } : {}),
});
pool.on('error', (error) => console.error('Idle database connection failed', error.name));

export async function tx<T>(
  fn: (db: PoolClient) => Promise<T>,
  mode: 'write' | 'snapshot' = 'write',
): Promise<T> {
  const db = await pool.connect();
  let broken = false;
  try {
    await db.query(mode === 'snapshot' ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    const result = await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await db.query('ROLLBACK');
    } catch {
      broken = true;
    }
    throw error;
  } finally {
    db.release(broken);
  }
}

export async function setup() {
  await tx(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(73894711)');
    await db.query(
      'CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())',
    );
    for (const file of ['schema.sql', 'booking.sql', 'indexes.sql']) {
      if ((await db.query('SELECT 1 FROM migrations WHERE name=$1', [file])).rowCount) continue;
      await db.query(readFileSync(resolve('server', file), 'utf8'));
      await db.query('INSERT INTO migrations(name) VALUES($1)', [file]);
    }
    if (env.DEMO_SEED === 'true') {
      await db.query(
        `INSERT INTO users(first_name,last_name,phone) VALUES('Анна','Миронова','+12025550101') ON CONFLICT DO NOTHING`,
      );
      await db.query(
        `INSERT INTO calendars(owner_id,slug,business,zone,capacity,rules,days_off)
        SELECT id,'studio','Студия пилатеса «Линия»','Europe/Moscow',6,$1,'[]' FROM users WHERE phone='+12025550101'
        ON CONFLICT DO NOTHING`,
        [
          JSON.stringify(
            Array.from({ length: 7 }, (_, i) => [
              { day: i + 1, from: '09:00', to: '13:00' },
              { day: i + 1, from: '15:00', to: '21:00' },
            ]).flat(),
          ),
        ],
      );
    }
  });
}
