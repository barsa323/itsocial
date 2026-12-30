import { describe, expect, it } from 'vitest';
import { AppException } from '../common/api-exception.filter';
import { decodeCursor, encodeCursor, pageSize, toPage } from './cursor';

const row = {
  createdAt: new Date('2026-12-28T01:02:03.456Z'),
  id: '0194f1a2-0000-7000-8000-000000000001',
};

describe('cursor', () => {
  it('round-trips a position', () => {
    expect(decodeCursor(encodeCursor(row))).toEqual(row);
    expect(decodeCursor(undefined)).toBeNull();
  });

  it('rejects anything it did not make with a 400', () => {
    for (const bad of [
      'abc',
      Buffer.from('x|y').toString('base64url'),
      Buffer.from(`${row.createdAt.toISOString()}|${row.id}|z`).toString('base64url'),
    ]) {
      expect(() => decodeCursor(bad)).toThrow(AppException);
    }
  });

  it('clamps the page size', () => {
    expect(pageSize(undefined)).toBe(20);
    expect(pageSize(0)).toBe(1);
    expect(pageSize(1000)).toBe(50);
  });

  it('gives a next cursor only when an extra row came back', () => {
    const rows = [row, { ...row, id: '0194f1a2-0000-7000-8000-000000000000' }];
    expect(toPage(rows, 2, (r) => r.id).nextCursor).toBeNull();
    const page = toPage(rows, 1, (r) => r.id);
    expect(page.items).toEqual([row.id]);
    expect(decodeCursor(page.nextCursor!)).toEqual(row);
  });
});
