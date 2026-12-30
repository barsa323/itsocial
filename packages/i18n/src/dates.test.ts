import { describe, expect, it } from 'vitest';
import { formatDate, formatDateTime, formatRelative } from './dates';

// 2026-12-28 05:56 UTC is 13:56 in Ulaanbaatar (UTC+8).
const posted = new Date('2026-12-28T05:56:00Z');
const later = (ms: number) => new Date(posted.getTime() + ms);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('dates', () => {
  it('prints the date and time in Mongolian, in Ulaanbaatar time', () => {
    expect(formatDate(posted)).toBe('2026 оны 12-р сарын 28');
    expect(formatDateTime(posted)).toBe('2026 оны 12-р сарын 28, 13:56');
    expect(formatDateTime('2026-12-28T05:56:00Z')).toBe('2026 оны 12-р сарын 28, 13:56');
  });

  it('uses the Ulaanbaatar calendar day, not the UTC one', () => {
    // 20:30 UTC on the 31st is already 04:30 on 1 January in Ulaanbaatar.
    expect(formatDateTime('2026-12-31T20:30:00Z')).toBe('2027 оны 1-р сарын 1, 04:30');
    // Midnight is 00, never 24.
    expect(formatDateTime('2026-12-27T16:00:00Z')).toBe('2026 оны 12-р сарын 28, 00:00');
  });

  it('prints recent times relative to now', () => {
    expect(formatRelative(posted, later(20_000))).toBe('Дөнгөж сая');
    expect(formatRelative(posted, later(5 * MINUTE))).toBe('5 минутын өмнө');
    expect(formatRelative(posted, later(3 * HOUR + 10 * MINUTE))).toBe('3 цагийн өмнө');
    // 13:56 on the 28th, seen at 09:00 on the 29th.
    expect(formatRelative(posted, later(19 * HOUR + 4 * MINUTE))).toBe('Өчигдөр 13:56');
    expect(formatRelative(posted, later(4 * 24 * HOUR))).toBe('4 өдрийн өмнө');
    expect(formatRelative(posted, later(8 * 24 * HOUR))).toBe('2026 оны 12-р сарын 28');
  });

  it('counts calendar days: late last night is yesterday even if under 24 hours ago', () => {
    const lateNight = new Date('2026-12-28T15:30:00Z'); // 23:30 on the 28th
    const morning = new Date('2026-12-29T00:30:00Z'); // 08:30 on the 29th
    expect(formatRelative(lateNight, morning)).toBe('Өчигдөр 23:30');
  });

  it('treats a time slightly in the future as just now', () => {
    expect(formatRelative(later(30_000), posted)).toBe('Дөнгөж сая');
  });
});
