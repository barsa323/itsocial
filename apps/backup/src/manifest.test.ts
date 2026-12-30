import { describe, expect, it } from 'vitest';
import {
  backupBaseKey,
  compareRestore,
  dumpKeyOf,
  latestManifestKey,
  manifestKeyOf,
} from './manifest';

describe('backup keys', () => {
  it('names a backup by its UTC time, one folder per day', () => {
    const base = backupBaseKey(new Date('2026-12-28T18:00:05.123Z'));
    expect(base).toBe('postgres/2026/12/28/itp-20261228T180005Z');
    expect(dumpKeyOf(base)).toBe(`${base}.dump.age`);
    expect(manifestKeyOf(base)).toBe(`${base}.manifest.json`);
  });

  it('picks the newest complete backup: a dump without a manifest is never chosen', () => {
    const older = manifestKeyOf(backupBaseKey(new Date('2026-11-30T18:00:00Z')));
    const newer = manifestKeyOf(backupBaseKey(new Date('2026-12-01T18:00:00Z')));
    const unfinished = dumpKeyOf(backupBaseKey(new Date('2026-12-02T18:00:00Z')));
    expect(latestManifestKey([newer, unfinished, older, 'other/x.manifest.json'])).toBe(newer);
    expect(latestManifestKey([unfinished])).toBeNull();
  });
});

describe('restore comparison', () => {
  const manifest = { rowCounts: { users: 3, posts: 10 }, migrations: ['a', 'b'] };

  it('accepts an identical restore', () => {
    expect(compareRestore(manifest, structuredClone(manifest))).toEqual([]);
  });

  it('names every difference', () => {
    expect(
      compareRestore(manifest, { rowCounts: { users: 2, extra: 1 }, migrations: ['a'] }),
    ).toEqual([
      'unexpected table extra',
      'missing table posts',
      'users: 2 rows, expected 3',
      'applied migrations differ',
    ]);
  });

  it('refuses a manifest without tables', () => {
    expect(
      compareRestore({ rowCounts: {}, migrations: [] }, { rowCounts: {}, migrations: [] }),
    ).toEqual(['the manifest lists no tables']);
  });
});
