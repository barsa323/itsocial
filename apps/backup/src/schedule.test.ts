import { describe, expect, it } from 'vitest';
import { isMonthlyRestoreDay, nextRunAt } from './schedule';

describe('backup schedule', () => {
  it('runs at the next occurrence of the hour, never now', () => {
    expect(nextRunAt(new Date('2026-12-28T10:00:00Z'), 18).toISOString()).toBe(
      '2026-12-28T18:00:00.000Z',
    );
    expect(nextRunAt(new Date('2026-12-28T18:00:00Z'), 18).toISOString()).toBe(
      '2026-12-29T18:00:00.000Z',
    );
    expect(nextRunAt(new Date('2026-12-31T19:00:00Z'), 18).toISOString()).toBe(
      '2027-01-01T18:00:00.000Z',
    );
  });

  it('checks a restore after the backup of the 1st, Ulaanbaatar date', () => {
    // 18:00 UTC on 31 December is 02:00 on 1 January in Ulaanbaatar.
    expect(isMonthlyRestoreDay(new Date('2026-12-31T18:00:00Z'))).toBe(true);
    expect(isMonthlyRestoreDay(new Date('2027-01-01T18:00:00Z'))).toBe(false);
  });
});
