/** What a backup holds, stored next to it, and checked by every restore. */
export interface Manifest {
  version: 1;
  createdAt: string;
  /** Object key of the encrypted dump. */
  dumpKey: string;
  /** SHA-256 and size of the encrypted dump as uploaded. */
  sha256: string;
  bytes: number;
  /** Exact row count of every table, taken in the same snapshot as the dump. */
  rowCounts: Record<string, number>;
  /** Applied Prisma migrations, by name. */
  migrations: string[];
  serverVersion: string;
}

export const BACKUP_PREFIX = 'postgres/';

/** postgres/2026/12/28/itp-20261228T180000Z: sorts by time, one folder per day. */
export function backupBaseKey(at: Date): string {
  const iso = at.toISOString(); // 2026-12-28T18:00:00.000Z
  const [y, m, d] = [iso.slice(0, 4), iso.slice(5, 7), iso.slice(8, 10)];
  const stamp = iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  return `${BACKUP_PREFIX}${y}/${m}/${d}/itp-${stamp}`;
}

export const dumpKeyOf = (base: string) => `${base}.dump.age`;
export const manifestKeyOf = (base: string) => `${base}.manifest.json`;

/** The newest manifest among object keys (keys sort by time). */
export function latestManifestKey(keys: Iterable<string>): string | null {
  let latest: string | null = null;
  for (const key of keys) {
    if (key.startsWith(BACKUP_PREFIX) && key.endsWith('.manifest.json')) {
      if (latest === null || key > latest) latest = key;
    }
  }
  return latest;
}

/** Every difference between what the manifest promised and what the restore holds. */
export function compareRestore(
  manifest: Pick<Manifest, 'rowCounts' | 'migrations'>,
  restored: Pick<Manifest, 'rowCounts' | 'migrations'>,
): string[] {
  const problems: string[] = [];
  const tables = new Set([...Object.keys(manifest.rowCounts), ...Object.keys(restored.rowCounts)]);
  for (const table of [...tables].sort()) {
    const expected = manifest.rowCounts[table];
    const actual = restored.rowCounts[table];
    if (expected === undefined) problems.push(`unexpected table ${table}`);
    else if (actual === undefined) problems.push(`missing table ${table}`);
    else if (expected !== actual) problems.push(`${table}: ${actual} rows, expected ${expected}`);
  }
  if (manifest.migrations.join('\n') !== restored.migrations.join('\n')) {
    problems.push('applied migrations differ');
  }
  if (Object.keys(manifest.rowCounts).length === 0) problems.push('the manifest lists no tables');
  return problems;
}
