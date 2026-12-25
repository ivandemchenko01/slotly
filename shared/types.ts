export interface User {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
}
export interface Rule {
  day: number;
  from: string;
  to: string;
} // ISO 1..7, HH:mm, several windows/day
export interface Settings {
  business: string;
  zone: string;
  capacity: number;
  rules: Rule[];
  daysOff: string[];
  version: number;
}
export interface Calendar extends Settings {
  id: string;
  slug: string;
  title: string;
}
export interface Slot {
  start: string;
  free: number;
  capacity: number;
}
export interface PublicCalendar {
  slug: string;
  title: string;
  zone: string;
  slots: Slot[];
}
export interface Booking {
  id: string;
  slug: string;
  title: string;
  zone: string;
  start: string;
  cancelledAt: string | null;
}
export interface Attendee extends Booking {
  client: User;
  delivery: 'pending' | 'sending' | 'sent' | 'failed';
  attempts: number;
}
export interface Dashboard {
  calendar: Calendar;
  slots: Slot[];
  attendees: Attendee[];
}
