/**
 * Database backups (B: "copy the database to another place every day, restore it every month").
 *
 *   node dist/main.js backup                 dump → encrypt (age) → upload, with a manifest
 *   node dist/main.js restore-check [key]    download → verify hash → decrypt → restore into a
 *                                            new, temporary database → compare every table's
 *                                            row count and the migrations → drop it
 *   node dist/main.js schedule               daily backup; restore check on the 1st of the month
 *   node dist/main.js fetch-dump [key]       download → verify hash → write the still
 *                                            encrypted dump to stdout (full restore, README)
 *   node dist/main.js show-manifest [key]    print a manifest (the latest by default)
 *   node dist/main.js create-bucket          for tests and first setup only
 */
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { createStorageClient, listObjectPages } from '@itp/storage';
import { Client } from 'pg';
import { type BackupEnv, libpqEnv, parseBackupEnv, withDatabase } from './config';
import {
  BACKUP_PREFIX,
  backupBaseKey,
  compareRestore,
  dumpKeyOf,
  latestManifestKey,
  type Manifest,
  manifestKeyOf,
} from './manifest';
import {
  createDatabase,
  describeDatabase,
  dropDatabase,
  openSnapshot,
  RESTORE_DB_PREFIX,
} from './postgres';
import { hashingStream, pipeFromFile, pipeToFile, start } from './processes';
import { isMonthlyRestoreDay, nextRunAt } from './schedule';

function log(event: string, data: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ ...data, at: new Date().toISOString(), event });
  // Errors go to stderr so that they never end up inside a dump written to stdout (fetch-dump).
  if (event === 'error') console.error(line);
  else console.log(line);
}

function storage(env: BackupEnv): S3Client {
  return createStorageClient({
    endpoint: env.BACKUP_S3_ENDPOINT,
    region: env.BACKUP_S3_REGION,
    accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID,
    secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY,
    forcePathStyle: env.BACKUP_S3_FORCE_PATH_STYLE,
  });
}

async function workDir(env: BackupEnv): Promise<string> {
  await mkdir(env.BACKUP_WORK_DIR, { recursive: true });
  return mkdtemp(path.join(env.BACKUP_WORK_DIR, 'itp-backup-'));
}

async function backup(env: BackupEnv, s3: S3Client): Promise<Manifest> {
  const started = Date.now();
  const dir = await workDir(env);
  const file = path.join(dir, 'dump.age');
  const base = backupBaseKey(new Date());
  try {
    const snap = await openSnapshot(env.DATABASE_URL);
    let described: Awaited<ReturnType<typeof describeDatabase>>;
    let written: { sha256: string; bytes: number };
    try {
      described = await describeDatabase(snap.client);
      const dump = start(
        'pg_dump',
        ['--format=custom', '--no-owner', '--no-privileges', `--snapshot=${snap.snapshot}`],
        libpqEnv(env.DATABASE_URL),
      );
      const encrypt = start('age', ['--encrypt', '--recipient', env.BACKUP_AGE_RECIPIENT]);
      written = await pipeToFile(dump, encrypt, file);
    } finally {
      await snap.close();
    }

    const manifest: Manifest = {
      version: 1,
      createdAt: new Date(started).toISOString(),
      dumpKey: dumpKeyOf(base),
      sha256: written.sha256,
      bytes: written.bytes,
      rowCounts: described.rowCounts,
      migrations: described.migrations,
      serverVersion: snap.serverVersion,
    };
    await s3.send(
      new PutObjectCommand({
        Bucket: env.BACKUP_S3_BUCKET,
        Key: manifest.dumpKey,
        Body: createReadStream(file),
        ContentLength: written.bytes,
        ContentType: 'application/octet-stream',
      }),
    );
    // The manifest goes last: a backup without one is incomplete and never chosen for restore.
    await s3.send(
      new PutObjectCommand({
        Bucket: env.BACKUP_S3_BUCKET,
        Key: manifestKeyOf(base),
        Body: JSON.stringify(manifest, null, 2),
        ContentType: 'application/json',
      }),
    );
    log('backup.done', {
      key: manifest.dumpKey,
      bytes: manifest.bytes,
      tables: Object.keys(manifest.rowCounts).length,
      seconds: Math.round((Date.now() - started) / 1000),
    });
    return manifest;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function download(s3: S3Client, bucket: string, key: string, file: string) {
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!(object.Body instanceof Readable)) throw new Error('Unexpected S3 response body');
  const hashing = hashingStream();
  await pipeline(object.Body, hashing, createWriteStream(file, { mode: 0o600 }));
  return hashing.result();
}

async function findLatest(s3: S3Client, bucket: string): Promise<string> {
  const keys: string[] = [];
  for await (const page of listObjectPages(s3, bucket, BACKUP_PREFIX)) {
    keys.push(...page.map((item) => item.key));
  }
  const latest = latestManifestKey(keys);
  if (!latest) throw new Error('No backup found');
  return latest;
}

interface VerifiedDump {
  manifestKey: string;
  manifest: Manifest;
  dir: string;
  /** The encrypted dump, its hash and size already compared with the manifest. */
  file: string;
}

/** Downloads a backup into a new work folder; the caller removes `dir`. */
async function fetchVerified(
  env: BackupEnv,
  s3: S3Client,
  manifestKey?: string,
): Promise<VerifiedDump> {
  const key = manifestKey ?? (await findLatest(s3, env.BACKUP_S3_BUCKET));
  const manifestObject = await s3.send(
    new GetObjectCommand({ Bucket: env.BACKUP_S3_BUCKET, Key: key }),
  );
  const manifest = JSON.parse(await manifestObject.Body!.transformToString()) as Manifest;
  const dir = await workDir(env);
  const file = path.join(dir, 'dump.age');
  try {
    const got = await download(s3, env.BACKUP_S3_BUCKET, manifest.dumpKey, file);
    if (got.sha256 !== manifest.sha256 || got.bytes !== manifest.bytes) {
      throw new Error('The downloaded backup does not match its manifest (hash or size)');
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  return { manifestKey: key, manifest, dir, file };
}

/** Writes a verified, still encrypted dump to stdout: decrypting needs the private key. */
async function fetchDump(env: BackupEnv, s3: S3Client, manifestKey?: string): Promise<void> {
  if (process.stdout.isTTY) throw new Error('fetch-dump writes binary data: redirect it to a file');
  const { dir, file } = await fetchVerified(env, s3, manifestKey);
  try {
    await pipeline(createReadStream(file), process.stdout, { end: false });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

interface RestoreCheckResult {
  manifestKey: string;
  createdAt: string;
  tables: number;
  rows: number;
  seconds: number;
}

async function restoreCheck(
  env: BackupEnv,
  s3: S3Client,
  manifestKey?: string,
): Promise<RestoreCheckResult> {
  if (!env.BACKUP_AGE_IDENTITY_FILE) {
    throw new Error('BACKUP_AGE_IDENTITY_FILE is not set: the private key is needed to restore');
  }
  const started = Date.now();
  const { manifestKey: key, manifest, dir, file } = await fetchVerified(env, s3, manifestKey);
  const database = `${RESTORE_DB_PREFIX}${Date.now()}`;
  try {
    await createDatabase(env.DATABASE_URL, database);
    try {
      const decrypt = start('age', ['--decrypt', '--identity', env.BACKUP_AGE_IDENTITY_FILE]);
      const restore = start(
        'pg_restore',
        ['--no-owner', '--no-privileges', '--exit-on-error', `--dbname=${database}`],
        libpqEnv(env.DATABASE_URL, database),
      );
      await pipeFromFile(file, decrypt, restore);

      const client = new Client({ connectionString: withDatabase(env.DATABASE_URL, database) });
      await client.connect();
      let restored: Awaited<ReturnType<typeof describeDatabase>>;
      try {
        restored = await describeDatabase(client);
      } finally {
        await client.end();
      }
      const problems = compareRestore(manifest, restored);
      if (problems.length > 0) {
        throw new Error(`Restore check failed: ${problems.join('; ')}`);
      }
      const result: RestoreCheckResult = {
        manifestKey: key,
        createdAt: manifest.createdAt,
        tables: Object.keys(restored.rowCounts).length,
        rows: Object.values(restored.rowCounts).reduce((sum, n) => sum + n, 0),
        seconds: Math.round((Date.now() - started) / 1000),
      };
      log('restore-check.passed', { ...result });
      return result;
    } finally {
      await dropDatabase(env.DATABASE_URL, database);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function hasIdentity(env: BackupEnv): Promise<boolean> {
  if (!env.BACKUP_AGE_IDENTITY_FILE) return false;
  return stat(env.BACKUP_AGE_IDENTITY_FILE).then(
    (s) => s.isFile(),
    () => false,
  );
}

async function schedule(env: BackupEnv, s3: S3Client): Promise<never> {
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      stopping = true;
      log('schedule.stop', { signal });
      process.exit(0);
    });
  }
  log('schedule.start', { utcHour: env.BACKUP_UTC_HOUR });
  for (;;) {
    const next = nextRunAt(new Date(), env.BACKUP_UTC_HOUR);
    log('schedule.next', { nextAt: next.toISOString() });
    await new Promise((resolve) => setTimeout(resolve, next.getTime() - Date.now()));
    if (stopping) break;
    try {
      const manifest = await backup(env, s3);
      if (isMonthlyRestoreDay(next)) {
        if (await hasIdentity(env)) {
          await restoreCheck(env, s3, manifestKeyOf(manifest.dumpKey.replace(/\.dump\.age$/, '')));
        } else {
          log('restore-check.skipped', { reason: 'no private key on this server: run it by hand' });
        }
      }
    } catch (error) {
      // The next night tries again. Watch for this line (deploy/README.md).
      log('backup.failed', { error: (error as Error).message });
    }
  }
  process.exit(0);
}

async function main(): Promise<void> {
  const [command, argument] = process.argv.slice(2);
  const env = parseBackupEnv(process.env);
  const s3 = storage(env);
  switch (command) {
    case 'backup':
      await backup(env, s3);
      break;
    case 'restore-check':
      await restoreCheck(env, s3, argument);
      break;
    case 'schedule':
      await schedule(env, s3);
      break;
    case 'create-bucket':
      await s3.send(new CreateBucketCommand({ Bucket: env.BACKUP_S3_BUCKET }));
      log('bucket.created', { bucket: env.BACKUP_S3_BUCKET });
      break;
    case 'fetch-dump':
      await fetchDump(env, s3, argument);
      break;
    case 'show-manifest': {
      const key = argument ?? (await findLatest(s3, env.BACKUP_S3_BUCKET));
      const object = await s3.send(
        new GetObjectCommand({ Bucket: env.BACKUP_S3_BUCKET, Key: key }),
      );
      console.log(await object.Body!.transformToString());
      break;
    }
    default:
      throw new Error(
        'Usage: backup | restore-check [manifest key] | fetch-dump [manifest key] | show-manifest [manifest key] | schedule | create-bucket',
      );
  }
  s3.destroy();
}

main().catch((error: unknown) => {
  log('error', { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
