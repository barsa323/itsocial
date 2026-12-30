const HOUR_MS = 60 * 60 * 1000;
/** Ulaanbaatar is UTC+8 all year (no daylight saving time since 2017). */
const ULAANBAATAR_OFFSET_MS = 8 * HOUR_MS;

/** The next time strictly after `now` whose UTC hour is `utcHour` (minute 0). */
export function nextRunAt(now: Date, utcHour: number): Date {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour, 0, 0, 0),
  );
  if (next.getTime() <= now.getTime()) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}

/**
 * B: "restore it every month". The check follows the backup made on the 1st of the month,
 * Ulaanbaatar date.
 */
export function isMonthlyRestoreDay(at: Date): boolean {
  return new Date(at.getTime() + ULAANBAATAR_OFFSET_MS).getUTCDate() === 1;
}
