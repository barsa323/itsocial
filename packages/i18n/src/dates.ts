import mn from './mn.json';
import { format } from './format';

/**
 * Dates in Mongolian without the browser's locale data. Chrome ships no Mongolian date names, so
 * Intl.DateTimeFormat('mn') falls back to English there ("Dec 28, 2026, 1:56 PM") while Node.js
 * prints Mongolian: the page then hydrates with other text than the server sent. Here Intl only
 * supplies the numbers (in the platform's time zone, which every engine knows) and the words come
 * from mn.json, so server and browser print the same thing.
 */
export const TIME_ZONE = 'Asia/Ulaanbaatar';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

interface Parts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const numbers = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: 'numeric',
  hourCycle: 'h23',
});

function partsOf(date: Date): Parts {
  const parts: Partial<Record<keyof Parts, number>> = {};
  for (const { type, value } of numbers.formatToParts(date)) {
    if (
      type === 'year' ||
      type === 'month' ||
      type === 'day' ||
      type === 'hour' ||
      type === 'minute'
    ) {
      parts[type] = Number(value);
    }
  }
  // Some engines print midnight as 24 even with h23.
  return { ...(parts as Parts), hour: (parts.hour ?? 0) % 24 };
}

function toDate(value: Date | string): Date {
  return value instanceof Date ? value : new Date(value);
}

function time({ hour, minute }: Parts): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function dateOf(parts: Parts): string {
  return format(mn.dates.date, { year: parts.year, month: parts.month, day: parts.day });
}

/** "2026 оны 12-р сарын 28" */
export function formatDate(value: Date | string): string {
  return dateOf(partsOf(toDate(value)));
}

/** "2026 оны 12-р сарын 28, 13:56" */
export function formatDateTime(value: Date | string): string {
  const parts = partsOf(toDate(value));
  return format(mn.dates.dateTime, { date: dateOf(parts), time: time(parts) });
}

/** Calendar days from a to b in the platform's time zone (0 = the same day). */
function calendarDays(a: Parts, b: Parts): number {
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY,
  );
}

/**
 * "Дөнгөж сая", "5 минутын өмнө", "3 цагийн өмнө", "Өчигдөр 13:56", "4 өдрийн өмнө", then the
 * date itself after a week. A time in the future (clocks that disagree) counts as just now.
 */
export function formatRelative(value: Date | string, now: Date = new Date()): string {
  const date = toDate(value);
  const elapsed = now.getTime() - date.getTime();
  if (elapsed < MINUTE) return mn.dates.justNow;
  if (elapsed < HOUR) return format(mn.dates.minutesAgo, { count: Math.floor(elapsed / MINUTE) });
  const parts = partsOf(date);
  const days = calendarDays(parts, partsOf(now));
  if (days === 0) return format(mn.dates.hoursAgo, { count: Math.floor(elapsed / HOUR) });
  if (days === 1) return format(mn.dates.yesterday, { time: time(parts) });
  if (days < 7) return format(mn.dates.daysAgo, { count: days });
  return dateOf(parts);
}
