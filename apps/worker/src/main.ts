import { loadServerEnv } from '@itp/config';
import { createPrismaClient } from '@itp/db';
import { pingClamd } from '@itp/scanner';
import { createStorageClient } from '@itp/storage';
import {
  EMAIL_JOBS,
  type EmailJob,
  FILE_JOBS,
  MAINTENANCE_JOBS,
  type PublishJobData,
  QUEUE_NAMES,
  type RescanJobData,
} from '@itp/types';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { createTransport } from 'nodemailer';
import { createEmailProcessor } from './email';
import { createFilesProcessor, failPendingRescan, revertApproval } from './files';
import { createMaintenanceProcessor } from './maintenance';

function log(message: string): void {
  console.log(`${new Date().toISOString()} [worker] ${message}`);
}

async function main(): Promise<void> {
  const env = loadServerEnv();
  const clamd = { host: env.CLAMAV_HOST, port: env.CLAMAV_PORT };
  const prisma = createPrismaClient(env.DATABASE_URL);
  const s3 = createStorageClient({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    accessKeyId: env.S3_ACCESS_KEY_ID,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  });

  // BullMQ workers need maxRetriesPerRequest: null so blocking commands are not cut off.
  const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on('error', (error: Error) => log(`Redis connection problem: ${error.message}`));

  const maintenanceQueue = new Queue(QUEUE_NAMES.maintenance, {
    connection: connection.duplicate(),
  });
  const emailQueue = new Queue(QUEUE_NAMES.email, { connection: connection.duplicate() });

  const worker = new Worker(
    QUEUE_NAMES.maintenance,
    createMaintenanceProcessor(clamd, {
      prisma,
      scanTimeoutMs: env.SCAN_TIMEOUT_MINUTES * 60_000,
      notificationRetentionDays: env.NOTIFICATION_RETENTION_DAYS,
      s3,
      publicBucket: env.S3_BUCKET_PUBLIC,
      quarantineBucket: env.S3_BUCKET_QUARANTINE,
    }),
    { connection, concurrency: 1 },
  );
  worker.on('failed', (job, error) => log(`job ${job?.name ?? '?'} failed: ${error.message}`));
  worker.on('ready', () => log(`listening on queue "${QUEUE_NAMES.maintenance}"`));
  // Every 10 minutes, scans that never finished become scan_failed (the developer can retry).
  await maintenanceQueue.upsertJobScheduler(
    MAINTENANCE_JOBS.scanTimeout,
    { every: 10 * 60_000 },
    { name: MAINTENANCE_JOBS.scanTimeout, opts: { removeOnComplete: 10, removeOnFail: 50 } },
  );
  // Daily clean-ups at night, Ulaanbaatar time. A failed run is simply repeated the next night.
  for (const [name, pattern] of [
    [MAINTENANCE_JOBS.notificationRetention, '0 3 * * *'],
    [MAINTENANCE_JOBS.publicCleanup, '30 3 * * *'],
    [MAINTENANCE_JOBS.imageCleanup, '0 4 * * *'],
  ] as const) {
    await maintenanceQueue.upsertJobScheduler(
      name,
      { pattern, tz: 'Asia/Ulaanbaatar' },
      { name, opts: { removeOnComplete: 30, removeOnFail: 50 } },
    );
  }
  worker.on('completed', (job, result: unknown) => {
    if (job.name !== MAINTENANCE_JOBS.clamavPing) log(`${job.name}: ${JSON.stringify(result)}`);
  });

  const transport = createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    secure: env.SMTP_SECURE,
    ...(env.SMTP_USER ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? '' } } : {}),
  });
  const emailWorker = new Worker(
    QUEUE_NAMES.email,
    createEmailProcessor(transport, env.SMTP_FROM, env.APP_NAME),
    { connection: connection.duplicate(), concurrency: 4 },
  );
  // The address is personal data: log only the job id, never the recipient.
  emailWorker.on('failed', (job, error) =>
    log(`email job ${job?.id ?? '?'} failed: ${error.message}`),
  );
  emailWorker.on('ready', () => log(`listening on queue "${QUEUE_NAMES.email}"`));

  const filesWorker = new Worker(
    QUEUE_NAMES.files,
    createFilesProcessor({
      prisma,
      s3,
      buckets: { quarantine: env.S3_BUCKET_QUARANTINE, public: env.S3_BUCKET_PUBLIC },
      clamd,
      maxUploadBytes: env.MAX_UPLOAD_BYTES,
      reviewAllVersions: env.REVIEW_ALL_VERSIONS,
      webOrigin: env.WEB_ORIGIN,
      enqueueEmail: async (job: EmailJob) => {
        await emailQueue.add(EMAIL_JOBS.send, job, {
          attempts: 5,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 1_000,
          removeOnFail: 5_000,
        });
      },
    }),
    // Large files take minutes to scan: a long lock keeps a busy job from looking stalled.
    { connection: connection.duplicate(), concurrency: 2, lockDuration: 5 * 60_000 },
  );
  filesWorker.on('completed', (job, result: unknown) =>
    log(`files job ${job.name} ${job.id ?? '?'}: ${JSON.stringify(result)}`),
  );
  filesWorker.on('failed', (job, error) => {
    log(`files job ${job?.name ?? '?'} ${job?.id ?? '?'} failed: ${error.message}`);
    if (job?.name === FILE_JOBS.publishVersion && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      // Out of retries: put the version back in the review queue instead of leaving it stuck.
      void revertApproval(prisma, (job.data as PublishJobData).versionId).catch((e: Error) =>
        log(`could not return version to review: ${e.message}`),
      );
    }
    if (job?.name === FILE_JOBS.rescanVersion) {
      // Never leave a rescan "pending" for ever: the moderator sees it failed and can ask again.
      void failPendingRescan(prisma, (job.data as RescanJobData).versionId).catch((e: Error) =>
        log(`could not record the failed rescan: ${e.message}`),
      );
    }
  });
  filesWorker.on('ready', () => log(`listening on queue "${QUEUE_NAMES.files}"`));

  try {
    await pingClamd(clamd);
    log('ClamAV is reachable');
  } catch (error) {
    // Not fatal: ClamAV may still be downloading its virus database. Until it is up, scans end
    // as scan_failed (never as clean) and can be retried.
    log(`ClamAV is not reachable yet: ${(error as Error).message}`);
  }

  const shutdown = async (signal: string) => {
    log(`${signal} received, finishing current jobs`);
    await Promise.all([worker.close(), emailWorker.close(), filesWorker.close()]);
    await Promise.all([maintenanceQueue.close(), emailQueue.close()]);
    transport.close();
    await prisma.$disconnect();
    connection.disconnect();
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
