-- Run with psql against a disposable development database. No application records are touched.
\set ON_ERROR_STOP on
BEGIN;
SELECT 'slotly_plan_' || pg_backend_pid() AS bench_schema \gset
CREATE SCHEMA :"bench_schema";
SET LOCAL search_path TO :"bench_schema";
\ir ../server/schema.sql
\ir ../server/indexes.sql

INSERT INTO users(id,first_name,last_name,phone)
SELECT md5(i::text)::uuid, 'Test', 'User', i::text FROM generate_series(1,1000) i;
INSERT INTO calendars(id,owner_id,slug,business,zone,capacity,rules,days_off)
SELECT md5(i::text)::uuid,md5(i::text)::uuid,'demo'||i,'Demo','UTC',5,'[]','[]'
FROM generate_series(1,100) i;
INSERT INTO bookings(calendar_id, client_id, starts_at, cancelled_at)
SELECT md5(c::text)::uuid, md5((1+(h*5+p)%1000)::text)::uuid,
       '2027-01-01 00:00Z'::timestamptz + h * interval '1 hour',
       CASE WHEN p=4 AND h%2=0 THEN now() END
FROM generate_series(1,100) c CROSS JOIN generate_series(0,399) h CROSS JOIN generate_series(0,4) p;
ANALYZE bookings;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT starts_at,count(*)::int FROM bookings
WHERE calendar_id=md5('17')::uuid AND cancelled_at IS NULL
AND starts_at>'2027-01-05 09:00Z' AND starts_at<'2027-01-05 11:00Z'
GROUP BY starts_at ORDER BY starts_at;
EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
SELECT id,starts_at FROM bookings WHERE client_id=md5('19')::uuid ORDER BY starts_at DESC,id DESC LIMIT 50;
ROLLBACK;
