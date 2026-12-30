import { HttpStatus } from '@nestjs/common';
import { PAGE_SIZE_DEFAULT, PAGE_SIZE_MAX } from '@itp/types';
import { AppException } from '../common/api-exception.filter';

/** Position in a list ordered by (created_at, id). Opaque to clients. */
export interface Cursor {
  createdAt: Date;
  id: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function encodeCursor(row: { createdAt: Date; id: string }): string {
  return Buffer.from(`${row.createdAt.toISOString()}|${row.id}`, 'utf8').toString('base64url');
}

/** A cursor that was not made by encodeCursor is a client error, never a server error. */
export function decodeCursor(value: string | undefined): Cursor | null {
  if (value === undefined || value === '') return null;
  const [iso, id, extra] = Buffer.from(value, 'base64url').toString('utf8').split('|');
  const createdAt = new Date(iso ?? '');
  if (extra !== undefined || !id || !UUID.test(id) || Number.isNaN(createdAt.getTime())) {
    throw new AppException(HttpStatus.BAD_REQUEST, 'VALIDATION_FAILED', { field: 'cursor' });
  }
  return { createdAt, id };
}

export function pageSize(limit: number | undefined): number {
  if (limit === undefined) return PAGE_SIZE_DEFAULT;
  return Math.min(Math.max(Math.trunc(limit), 1), PAGE_SIZE_MAX);
}

/** Rows were fetched with take: size + 1; the extra row only says that another page exists. */
export function toPage<T extends { createdAt: Date; id: string }, U>(
  rows: T[],
  size: number,
  map: (row: T) => U,
): { items: U[]; nextCursor: string | null } {
  const items = rows.slice(0, size);
  const last = items.at(-1);
  return {
    items: items.map(map),
    nextCursor: rows.length > size && last ? encodeCursor(last) : null,
  };
}
