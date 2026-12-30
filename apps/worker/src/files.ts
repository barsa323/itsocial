import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FileScanStatus, PrismaClient, VersionStatus } from '@itp/db';
import { format, lookup } from '@itp/i18n';
import {
  createClamdStream,
  FILE_HEAD_BYTES,
  FILE_TAIL_BYTES,
  matchesFileType,
  type ClamdAddress,
} from '@itp/scanner';
import {
  deleteObject,
  ObjectHashMismatchError,
  ObjectNotFoundError,
  openObject,
  promoteVerifiedObject,
  type S3Client,
} from '@itp/storage';
import {
  type EmailJob,
  type EmailTemplate,
  FILE_JOBS,
  type ImageJobData,
  publicFileKey,
  type PublishJobData,
  type RejectCode,
  RESCAN_PENDING,
  type RescanJobData,
  type ScanJobData,
} from '@itp/types';
import { type ImageScanResult, scanImage } from './images';

export interface FilesDeps {
  prisma: PrismaClient;
  s3: S3Client;
  buckets: { quarantine: string; public: string };
  clamd: ClamdAddress;
  maxUploadBytes: number;
  reviewAllVersions: boolean;
  /** Origin of the web app, for links in emails. */
  webOrigin: string;
  enqueueEmail(job: EmailJob): Promise<void>;
  /** Where approved files are staged while their hash is checked. Defaults to the OS temp dir. */
  tmpDir?: string;
  clamdTimeoutMs?: number;
}

/**
 * What the scan concluded about one file. Reason codes (scanResult):
 *   infected:    the signature name clamd reported
 *   invalid:     encrypted_archive, type_mismatch, empty_file
 *   scan_failed: missing_upload, too_large, limits_exceeded, scanner_error, storage_error,
 *                timeout (set by failStuckScans)
 */
export interface FileOutcome {
  status: Extract<FileScanStatus, 'clean' | 'infected' | 'invalid' | 'scan_failed'>;
  scanResult: string | null;
  sha256: string | null;
  size: number | null;
}

class TooLargeError extends Error {}

/**
 * Reads the object once and, in the same pass, hashes it, keeps its first and last bytes for
 * the type check and streams it to clamd. The bytes are never written to disk or executed.
 * Anything short of a clean answer from clamd is never "clean".
 */
export async function inspectObject(
  deps: Pick<FilesDeps, 's3' | 'clamd' | 'maxUploadBytes' | 'clamdTimeoutMs'>,
  ref: { bucket: string; key: string },
  fileType: string,
): Promise<FileOutcome> {
  const failed = (scanResult: string, size: number | null = null): FileOutcome => ({
    status: 'scan_failed',
    scanResult,
    sha256: null,
    size,
  });

  let object;
  try {
    object = await openObject(deps.s3, ref);
  } catch (error) {
    return failed(error instanceof ObjectNotFoundError ? 'missing_upload' : 'storage_error');
  }
  if (object.size > deps.maxUploadBytes) {
    object.body.destroy();
    return failed('too_large', object.size);
  }

  const hash = createHash('sha256');
  let size = 0;
  let head = Buffer.alloc(0);
  let tail = Buffer.alloc(0);
  const measure = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      // The stored size can lie (or change); the bytes actually read decide.
      if (size > deps.maxUploadBytes) return callback(new TooLargeError());
      hash.update(chunk);
      if (head.length < FILE_HEAD_BYTES) {
        head = Buffer.concat([head, chunk.subarray(0, FILE_HEAD_BYTES - head.length)]);
      }
      tail = Buffer.concat([tail, chunk]).subarray(-FILE_TAIL_BYTES);
      callback(null, chunk);
    },
  });

  const clamd = createClamdStream(deps.clamd, deps.clamdTimeoutMs);
  try {
    await pipeline(object.body, measure, clamd.writable);
  } catch (error) {
    return failed(error instanceof TooLargeError ? 'too_large' : 'storage_error', size);
  }
  const verdict = await clamd.verdict;
  const sha256 = hash.digest('hex');

  switch (verdict.kind) {
    case 'infected':
      return { status: 'infected', scanResult: verdict.signature, sha256, size };
    case 'encrypted':
      return { status: 'invalid', scanResult: 'encrypted_archive', sha256, size };
    case 'limits_exceeded':
      return failed('limits_exceeded', size);
    case 'error':
      return failed('scanner_error', size);
    case 'clean':
      if (size === 0) return { status: 'invalid', scanResult: 'empty_file', sha256, size };
      if (!matchesFileType(fileType, head, tail)) {
        return { status: 'invalid', scanResult: 'type_mismatch', sha256, size };
      }
      return { status: 'clean', scanResult: null, sha256, size };
  }
}

/** The version's next state from its files' outcomes (task section A6). */
export function decideVersion(
  outcomes: FileOutcome[],
):
  { status: 'rejected'; rejectCode: RejectCode } | { status: 'scan_failed' } | { status: 'clean' } {
  if (outcomes.some((o) => o.status === 'infected')) {
    return { status: 'rejected', rejectCode: 'virus_found' };
  }
  if (outcomes.some((o) => o.status === 'invalid')) {
    return { status: 'rejected', rejectCode: 'invalid_file' };
  }
  if (outcomes.length === 0 || outcomes.some((o) => o.status === 'scan_failed')) {
    return { status: 'scan_failed' };
  }
  return { status: 'clean' };
}

const versionInclude = {
  files: { orderBy: { createdAt: 'asc' } },
  app: {
    select: {
      id: true,
      slug: true,
      name: true,
      owner: { select: { id: true, email: true, username: true } },
    },
  },
} as const;

type LoadedVersion = NonNullable<Awaited<ReturnType<typeof loadVersion>>>;
type LoadedFile = LoadedVersion['files'][number];

/** An uploaded file, not a GitHub link. The database keeps the two apart. */
function isUpload(file: LoadedFile): file is LoadedFile & { storageKey: string } {
  return file.storageKey !== null;
}

function loadVersion(prisma: PrismaClient, versionId: string) {
  return prisma.appVersion.findUnique({ where: { id: versionId }, include: versionInclude });
}

/**
 * Tells the developer by email and by an in-site notification (step 5). The notification kinds
 * have the same names as the email templates.
 */
async function notify(
  deps: FilesDeps,
  version: LoadedVersion,
  template: Extract<
    EmailTemplate,
    'version_published' | 'version_rejected' | 'version_scan_failed'
  >,
  reason?: string,
): Promise<void> {
  await deps.prisma.notification.create({
    data: {
      userId: version.app.owner.id,
      kind: template,
      targetType: 'app_version',
      targetId: version.id,
      data: {
        app: version.app.name.slice(0, 300),
        slug: version.app.slug,
        version: version.version,
        ...(reason ? { reason: reason.slice(0, 300) } : {}),
      },
    },
  });
  await deps.enqueueEmail({
    to: version.app.owner.email,
    template,
    params: {
      username: version.app.owner.username,
      link: `${deps.webOrigin}/publish/${version.app.slug}`,
      app: version.app.name,
      version: version.version,
      ...(reason ? { reason } : {}),
    },
  });
}

/** Human words for a reason code, from mn.json. */
export function describeScanResult(code: string): string {
  const known = lookup(`apps.scanResults.${code}`);
  return (
    known ?? format(lookup('apps.scanResults.signature') ?? '{signature}', { signature: code })
  );
}

export type ScanVersionResult =
  | { outcome: 'skipped' }
  | { outcome: 'rejected' | 'scan_failed' | 'in_review' | 'published' | 'rescanned' };

/**
 * Scans every file of a submitted version and moves the version on:
 *   scanning → rejected      (a virus, an encrypted archive or a file that is not its type)
 *   scanning → scan_failed   (the scanner or storage did not work: never treated as clean)
 *   scanning → published     (clean; the owner's choice, DECISIONS V1)
 *   scanning → in_review     (clean, but REVIEW_ALL_VERSIONS is on: a moderator must look)
 * GitHub links are not scanned: they stay "not_scanned" and do not hold the version back.
 * A job from an older attempt (submitted_at changed) or for a version that is no longer
 * scanning changes nothing.
 */
export async function scanVersion(deps: FilesDeps, job: ScanJobData): Promise<ScanVersionResult> {
  const version = await loadVersion(deps.prisma, job.versionId);
  if (!version || !isCurrentAttempt(version, 'scanning', job.submittedAt)) {
    return { outcome: 'skipped' };
  }

  const uploads = version.files.filter(isUpload);
  const outcomes: FileOutcome[] = [];
  for (const file of uploads) {
    outcomes.push(
      await inspectObject(
        deps,
        { bucket: deps.buckets.quarantine, key: file.storageKey },
        file.fileType,
      ),
    );
  }
  const linksOnly = version.files.length > 0 && uploads.length === 0;
  const decision = linksOnly ? ({ status: 'clean' } as const) : decideVersion(outcomes);

  let next: VersionStatus;
  if (decision.status === 'clean') {
    // Without review the version stays "scanning" until its files are in the public bucket.
    next = deps.reviewAllVersions ? 'in_review' : 'scanning';
  } else {
    next = decision.status;
  }

  const saved = await deps.prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ scan_status: VersionStatus; submitted_at: Date | null }[]>`
      SELECT scan_status, submitted_at FROM app_versions WHERE id = ${version.id}::uuid FOR UPDATE`;
    const row = locked[0];
    if (
      !row ||
      row.scan_status !== 'scanning' ||
      row.submitted_at?.toISOString() !== job.submittedAt
    ) {
      return false;
    }
    const scannedAt = new Date();
    for (const [index, file] of uploads.entries()) {
      const outcome = outcomes[index]!;
      await tx.appFile.update({
        where: { id: file.id },
        data: {
          scanStatus: outcome.status,
          scanResult: outcome.scanResult,
          sha256: outcome.sha256,
          ...(outcome.size !== null && outcome.size > 0 ? { size: BigInt(outcome.size) } : {}),
          scannedAt,
        },
      });
    }
    await tx.appVersion.update({
      where: { id: version.id },
      data: {
        scanStatus: next,
        rejectCode: decision.status === 'rejected' ? decision.rejectCode : null,
      },
    });
    return true;
  });
  if (!saved) return { outcome: 'skipped' };

  if (decision.status === 'rejected') {
    const detail = outcomes.find((o) => o.status === 'infected' || o.status === 'invalid');
    await notify(deps, version, 'version_rejected', describeScanResult(detail?.scanResult ?? ''));
    return { outcome: 'rejected' };
  }
  if (decision.status === 'scan_failed') {
    await notify(deps, version, 'version_scan_failed');
    return { outcome: 'scan_failed' };
  }
  if (next === 'in_review') return { outcome: 'in_review' };

  return promoteAndPublish(deps, version.id, { from: 'scanning', submittedAt: job.submittedAt });
}

function isCurrentAttempt(
  version: { scanStatus: VersionStatus; submittedAt: Date | null },
  status: VersionStatus,
  submittedAt?: string,
): boolean {
  if (version.scanStatus !== status) return false;
  return submittedAt === undefined || version.submittedAt?.toISOString() === submittedAt;
}

/**
 * Publishes a version a moderator approved: in_review (with reviewed_at set) → published.
 * Throws on storage errors so the queue retries; the caller reverts the approval when the
 * retries run out, which puts the version back in the review queue.
 */
export async function publishVersion(
  deps: FilesDeps,
  job: PublishJobData,
): Promise<ScanVersionResult> {
  const version = await deps.prisma.appVersion.findUnique({
    where: { id: job.versionId },
    select: { scanStatus: true, reviewedAt: true },
  });
  if (!version || version.scanStatus !== 'in_review' || !version.reviewedAt) {
    return { outcome: 'skipped' };
  }
  return promoteAndPublish(deps, job.versionId, { from: 'in_review' });
}

/** After the publish job failed for good: the version goes back to the review queue. */
export async function revertApproval(prisma: PrismaClient, versionId: string): Promise<void> {
  await prisma.appVersion.updateMany({
    where: { id: versionId, scanStatus: 'in_review' },
    data: { reviewedAt: null, reviewedById: null },
  });
}

/**
 * Copies each file's scanned bytes to the public bucket, checking that they still hash to the
 * stored SHA-256 (approval item 6). If any file changed after its scan, nothing of the version
 * is published: the version is rejected with "file_changed" and the copies made so far are
 * removed.
 */
async function promoteAndPublish(
  deps: FilesDeps,
  versionId: string,
  guard: { from: 'scanning' | 'in_review'; submittedAt?: string },
): Promise<ScanVersionResult> {
  const version = await loadVersion(deps.prisma, versionId);
  if (!version || !isCurrentAttempt(version, guard.from, guard.submittedAt)) {
    return { outcome: 'skipped' };
  }
  // GitHub links have no bytes here to copy.
  const files = version.files.filter(isUpload);
  if (version.files.length === 0 || files.some((f) => f.scanStatus !== 'clean' || !f.sha256)) {
    // Cannot happen through the API; refuse rather than publish anything unscanned.
    throw new Error(`Version ${version.id} has files that are not clean`);
  }

  let changed: (typeof files)[number] | null = null;
  let current: (typeof files)[number] | null = null;
  try {
    for (const file of files) {
      if (file.publicKey) continue; // copied by an earlier attempt of this job
      current = file;
      const key = publicFileKey(file.id);
      await promoteVerifiedObject(deps.s3, {
        source: { bucket: deps.buckets.quarantine, key: file.storageKey },
        target: { bucket: deps.buckets.public, key },
        expectedSha256: file.sha256!,
        ...(deps.tmpDir ? { tmpDir: deps.tmpDir } : {}),
      });
      await deps.prisma.appFile.update({ where: { id: file.id }, data: { publicKey: key } });
    }
  } catch (error) {
    if (!(error instanceof ObjectHashMismatchError)) {
      if (guard.from === 'scanning') {
        // Auto-publish: the scan job does not retry; the developer can retry the scan.
        await deps.prisma.appVersion.updateMany({
          where: { id: version.id, scanStatus: 'scanning', submittedAt: version.submittedAt },
          data: { scanStatus: 'scan_failed' },
        });
        await notify(deps, version, 'version_scan_failed');
        return { outcome: 'scan_failed' };
      }
      throw error;
    }
    changed = current;
  }

  if (changed) {
    const fresh = await deps.prisma.appFile.findMany({
      where: { versionId: version.id, publicKey: { not: null } },
      select: { publicKey: true },
    });
    await deps.prisma.$transaction([
      deps.prisma.appFile.updateMany({
        where: { versionId: version.id },
        data: { publicKey: null },
      }),
      deps.prisma.appFile.update({
        where: { id: changed.id },
        data: { scanStatus: 'invalid', scanResult: 'file_changed' },
      }),
      deps.prisma.appVersion.updateMany({
        where: { id: version.id, scanStatus: guard.from },
        data: { scanStatus: 'rejected', rejectCode: 'file_changed' },
      }),
    ]);
    for (const row of fresh) {
      await deleteObject(deps.s3, { bucket: deps.buckets.public, key: row.publicKey! }).catch(
        () => undefined,
      );
    }
    await notify(deps, version, 'version_rejected', describeScanResult('file_changed'));
    return { outcome: 'rejected' };
  }

  const published = await deps.prisma.$transaction(async (tx) => {
    const moved = await tx.appVersion.updateMany({
      where: {
        id: version.id,
        scanStatus: guard.from,
        ...(guard.submittedAt ? { submittedAt: version.submittedAt } : {}),
      },
      data: { scanStatus: 'published', publishedAt: new Date() },
    });
    if (moved.count === 0) return false;
    await tx.$executeRaw`
      UPDATE apps SET status = 'published', published_at = COALESCE(published_at, now()),
        updated_at = now()
      WHERE id = ${version.app.id}::uuid AND status = 'draft'`;
    return true;
  });
  if (!published) return { outcome: 'skipped' };
  await notify(deps, version, 'version_published');
  return { outcome: 'published' };
}

/**
 * A scan that has not finished within the limit (worker crash, lost job) is marked scan_failed
 * so it never sits in "scanning" for ever. The developer can retry it.
 */
export async function failStuckScans(prisma: PrismaClient, olderThanMs: number): Promise<number> {
  const before = new Date(Date.now() - olderThanMs);
  return prisma.$transaction(async (tx) => {
    const stuck = await tx.appVersion.findMany({
      where: { scanStatus: 'scanning', submittedAt: { lt: before } },
      select: { id: true },
    });
    if (stuck.length === 0) return 0;
    const ids = stuck.map((v) => v.id);
    await tx.appFile.updateMany({
      where: { versionId: { in: ids }, scanStatus: 'scanning' },
      data: { scanStatus: 'scan_failed', scanResult: 'timeout' },
    });
    const moved = await tx.appVersion.updateMany({
      where: { id: { in: ids }, scanStatus: 'scanning', submittedAt: { lt: before } },
      data: { scanStatus: 'scan_failed' },
    });
    return moved.count;
  });
}

/** rescan_result for one public copy. A virus outranks everything; then a changed file. */
export function rescanResultOf(outcome: FileOutcome, expectedSha256: string | null): string {
  switch (outcome.status) {
    case 'infected':
      return `infected:${outcome.scanResult ?? ''}`.slice(0, 200);
    case 'invalid':
      return `invalid:${outcome.scanResult ?? ''}`;
    case 'scan_failed':
      return `failed:${outcome.scanResult ?? ''}`;
    case 'clean':
      return outcome.sha256 === expectedSha256 ? 'clean' : 'file_changed';
  }
}

/**
 * Scans the public copies of a published version again after a moderator asked for it
 * (step 5). Reads the very bytes members download, hashes them and checks them against the
 * stored SHA-256. It only records rescan_result: suspending downloads or taking the version
 * down stays the moderator's decision (approval item 7). Copies that are no longer public
 * (taken down meanwhile) are marked "failed:not_public".
 */
export async function rescanVersion(
  deps: FilesDeps,
  job: RescanJobData,
): Promise<ScanVersionResult> {
  const files = await deps.prisma.appFile.findMany({
    where: { versionId: job.versionId, rescanResult: RESCAN_PENDING },
    select: { id: true, publicKey: true, fileType: true, sha256: true },
    orderBy: { createdAt: 'asc' },
  });
  if (files.length === 0) return { outcome: 'skipped' };
  for (const file of files) {
    const result = file.publicKey
      ? rescanResultOf(
          await inspectObject(
            deps,
            { bucket: deps.buckets.public, key: file.publicKey },
            file.fileType,
          ),
          file.sha256,
        )
      : 'failed:not_public';
    await deps.prisma.appFile.updateMany({
      where: { id: file.id, rescanResult: RESCAN_PENDING },
      data: { rescanResult: result, rescannedAt: new Date() },
    });
  }
  return { outcome: 'rescanned' };
}

/** After a rescan job crashed: its unfinished files are marked "failed:worker_error". */
export async function failPendingRescan(prisma: PrismaClient, versionId: string): Promise<void> {
  await prisma.appFile.updateMany({
    where: { versionId, rescanResult: RESCAN_PENDING },
    data: { rescanResult: 'failed:worker_error', rescannedAt: new Date() },
  });
}

/** Processor for the "files" queue. Unknown job names fail instead of being skipped. */
export function createFilesProcessor(deps: FilesDeps) {
  return async (job: {
    name: string;
    data: unknown;
  }): Promise<ScanVersionResult | ImageScanResult> => {
    switch (job.name) {
      case FILE_JOBS.scanVersion:
        return scanVersion(deps, job.data as ScanJobData);
      case FILE_JOBS.publishVersion:
        return publishVersion(deps, job.data as PublishJobData);
      case FILE_JOBS.rescanVersion:
        return rescanVersion(deps, job.data as RescanJobData);
      case FILE_JOBS.scanImage:
        return scanImage(deps, job.data as ImageJobData);
      default:
        throw new Error(`Unknown files job: ${job.name}`);
    }
  };
}
