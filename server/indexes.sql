-- Page by a stable tie-breaker even when one client visits several businesses at once.
CREATE INDEX IF NOT EXISTS client_visits_cursor ON bookings(client_id, starts_at, id);
