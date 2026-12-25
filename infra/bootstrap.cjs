const { readFileSync } = require('node:fs');
const { Client } = require('pg');

async function bootstrap() {
  const {
    APP_DB_USERNAME: username,
    APP_DB_PASSWORD: password,
    PGUSER: master,
    PGDATABASE: database,
    PG_CA: ca,
  } = process.env;
  if (
    !/^[a-z][a-z0-9_]{2,30}$/.test(username ?? '') ||
    username.startsWith('pg_') ||
    username === master ||
    !password ||
    password.length < 20
  ) {
    throw new Error(
      'Invalid database login. Use a dedicated lowercase login and a password of at least 20 characters.',
    );
  }
  const db = new Client({
    ssl: { ca: readFileSync(ca, 'utf8'), rejectUnauthorized: true },
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
  });
  await db.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT pg_advisory_xact_lock(73894712)');
    const {
      rows: [role],
    } = await db.query('SELECT rolcanlogin FROM pg_roles WHERE rolname = $1', [username]);
    if (role) {
      throw new Error('The database login already exists. Use a new login for a fresh deployment.');
    }
    const {
      rows: [statements],
    } = await db.query(
      `
      SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS create_role,
             format('GRANT CONNECT ON DATABASE %I TO %I', $3::text, $1::text) AS grant_connect,
             format('GRANT USAGE, CREATE ON SCHEMA public TO %I', $1::text) AS grant_schema
    `,
      [username, password, database],
    );
    await db.query(statements.create_role);
    await db.query(statements.grant_connect);
    await db.query(statements.grant_schema);
    await db.query('COMMIT');
    console.log('Database login provisioned.');
  } finally {
    await db.end();
  }
}

bootstrap().catch((error) => {
  // PostgreSQL error details can contain fragments of credentials.
  console.error('Database bootstrap failed.', error.code ?? 'configuration');
  process.exitCode = 1;
});
