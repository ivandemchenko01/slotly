import type { PoolClient } from 'pg';
import type { Attendee, Booking, Calendar } from '../shared/types';

export interface BookingRow {
  id: string;
  slug: string;
  title: string;
  zone: string;
  starts_at: Date;
  cancelled_at: Date | null;
}

interface AttendeeRow extends BookingRow {
  client_id: string;
  first_name: string;
  last_name: string;
  phone: string;
  status: Attendee['delivery'];
  attempts: number;
}

export function asBooking(row: BookingRow): Booking {
  return {
    id: row.id,
    slug: row.slug,
    zone: row.zone,
    title: row.title,
    start: row.starts_at.toISOString(),
    cancelledAt: row.cancelled_at?.toISOString() ?? null,
  };
}

export async function listAttendees(db: PoolClient, calendar: Calendar): Promise<Attendee[]> {
  const { rows } = await db.query<AttendeeRow>(
    `
    SELECT b.id, b.starts_at, b.cancelled_at, b.client_id,
           client.first_name, client.last_name, client.phone,
           COALESCE(o.status, 'pending') AS status, COALESCE(o.attempts, 0) AS attempts
    FROM bookings b
    JOIN users client ON client.id = b.client_id
    LEFT JOIN webhook_outbox o ON o.booking_id = b.id
    WHERE b.calendar_id = $1 AND b.starts_at >= now() - interval '30 days'
    ORDER BY b.starts_at DESC, b.created_at DESC
  `,
    [calendar.id],
  );
  return rows.map((row) => ({
    ...asBooking({ ...row, slug: calendar.slug, zone: calendar.zone, title: calendar.title }),
    client: { id: row.client_id, firstName: row.first_name, lastName: row.last_name, phone: row.phone },
    delivery: row.status,
    attempts: row.attempts,
  }));
}
