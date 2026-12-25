-- names and types are the shared contract
CREATE TABLE IF NOT EXISTS users (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), first_name text NOT NULL, last_name text NOT NULL, phone text UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), expires_at timestamptz NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS calendars (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_id uuid UNIQUE NOT NULL REFERENCES users(id),
 slug text UNIQUE NOT NULL, business text NOT NULL, zone text NOT NULL,
 capacity integer NOT NULL CHECK(capacity BETWEEN 1 AND 100), rules jsonb NOT NULL, days_off jsonb NOT NULL,
 version int NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS bookings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), calendar_id uuid NOT NULL REFERENCES calendars(id),
 client_id uuid NOT NULL REFERENCES users(id), starts_at timestamptz NOT NULL, cancelled_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS active_clients ON bookings(calendar_id, starts_at, client_id) WHERE cancelled_at IS NULL;
CREATE INDEX IF NOT EXISTS calendar_visits ON bookings(calendar_id, starts_at);
