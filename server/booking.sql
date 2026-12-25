CREATE TABLE IF NOT EXISTS booking_requests (
 client_id uuid NOT NULL REFERENCES users(id),
 request_key uuid NOT NULL,
 slug text NOT NULL,
 starts_at timestamptz NOT NULL,
 booking_id uuid REFERENCES bookings(id),
 PRIMARY KEY (client_id, request_key)
);

CREATE TABLE IF NOT EXISTS webhook_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 booking_id uuid NOT NULL UNIQUE REFERENCES bookings(id),
 payload jsonb NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed')),
 attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
 available_at timestamptz NOT NULL DEFAULT now(),
 leased_until timestamptz,
 lease_token uuid
);

CREATE INDEX IF NOT EXISTS webhook_due ON webhook_outbox(available_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS webhook_leases ON webhook_outbox(leased_until) WHERE status = 'sending';

CREATE TABLE IF NOT EXISTS webhook_receipts (
 event_id uuid PRIMARY KEY REFERENCES webhook_outbox(id),
 payload jsonb NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now()
);
