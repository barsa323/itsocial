import type { PrismaClient } from '@itp/db';
import { deleteObject, listObjectPages, type S3Client } from '@itp/storage';
import { publicFileKey } from '@itp/types';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes in-site notifications that were read more than `retentionDays` ago (owner's decision,
 * DECISIONS M2: read ones after 90 days). Unread notifications are kept.
 */
export async function deleteOldNotifications(
  prisma: PrismaClient,
  retentionDays: number,
  now: Date = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * DAY_MS);
  const { count } = await prisma.notification.deleteMany({
    where: { readAt: { not: null, lt: cutoff } },
  });
  return count;
}

/** Version states that never become public again. */
const FINAL_STATES = new Set(['taken_down', 'rejected']);
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PUBLIC_PREFIX = publicFileKey('');

export interface PublicCleanupResult {
  checked: number;
  deleted: number;
}

/**
 * Deletes public copies nobody can reach any more (DECISIONS M5): the version was taken down or
 * rejected, or the file row is gone, but deleting the copy failed at the time. Download links are
 * signed only for live copies, so these were already unreachable; this frees the space.
 *
 * Kept: the live copy of a file (publicKey matches, including suspended downloads), copies of
 * versions still being published, objects newer than `minAgeMs` (a publish may be writing them)
 * and objects whose names this platform did not make. The quarantine bucket is not touched: its
 * files are evidence until the owner decides how long to keep them (K7, P15).
 */
export async function deleteUnreachablePublicCopies(
  deps: { prisma: PrismaClient; s3: S3Client; publicBucket: string },
  options: { now?: Date; minAgeMs?: number; pageSize?: number } = {},
): Promise<PublicCleanupResult> {
  const now = options.now ?? new Date();
  const olderThan = now.getTime() - (options.minAgeMs ?? 60 * 60 * 1000);
  const result: PublicCleanupResult = { checked: 0, deleted: 0 };

  for await (const page of listObjectPages(
    deps.s3,
    deps.publicBucket,
    PUBLIC_PREFIX,
    options.pageSize,
  )) {
    const candidates = page.flatMap((object) => {
      const id = object.key.slice(PUBLIC_PREFIX.length);
      return FILE_ID.test(id) && object.lastModified.getTime() < olderThan
        ? [{ id, key: object.key }]
        : [];
    });
    if (candidates.length === 0) continue;
    result.checked += candidates.length;

    const rows = await deps.prisma.appFile.findMany({
      where: { id: { in: candidates.map((c) => c.id) } },
      select: { id: true, publicKey: true, version: { select: { scanStatus: true } } },
    });
    const byId = new Map(rows.map((row) => [row.id, row]));

    for (const candidate of candidates) {
      const row = byId.get(candidate.id);
      const unreachable =
        !row ||
        (row.publicKey !== candidate.key && FINAL_STATES.has(row.version.scanStatus as string));
      if (!unreachable) continue;
      await deleteObject(deps.s3, { bucket: deps.publicBucket, key: candidate.key });
      result.deleted += 1;
    }
  }
  return result;
}
