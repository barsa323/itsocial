import { z } from 'zod';

const required = z.string().min(1);

export const backupEnvSchema = z.object({
  /** The live database. Its user must be able to create and drop databases (restore check). */
  DATABASE_URL: required,
  /** Another provider's S3-compatible store: backups must not share the server's fate. */
  BACKUP_S3_ENDPOINT: z.url(),
  BACKUP_S3_REGION: required.default('us-east-1'),
  BACKUP_S3_BUCKET: z.string().min(3),
  BACKUP_S3_ACCESS_KEY_ID: required,
  BACKUP_S3_SECRET_ACCESS_KEY: required,
  BACKUP_S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .default('true')
    .transform((value) => value === 'true'),
  /** age public key ("age1..."). Dumps are encrypted with it before they leave the server. */
  BACKUP_AGE_RECIPIENT: z.string().regex(/^age1[0-9a-z]{58}$/, 'must be an age public key'),
  /**
   * File with the matching age private key, needed only to restore. Without it the monthly
   * restore check cannot run and says so (the owner may keep the key off the server).
   */
  BACKUP_AGE_IDENTITY_FILE: z.string().optional(),
  /** Hour of the daily backup in UTC. 18 = 02:00 in Ulaanbaatar. */
  BACKUP_UTC_HOUR: z.coerce.number().int().min(0).max(23).default(18),
  /** Folder for the dump while it is encrypted, uploaded or restored. Needs room for one dump. */
  BACKUP_WORK_DIR: required.default('/work'),
});

export type BackupEnv = z.infer<typeof backupEnvSchema>;

export function parseBackupEnv(source: NodeJS.ProcessEnv): BackupEnv {
  const input = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = backupEnvSchema.safeParse(input);
  if (!result.success) {
    // Names only, never values: they are secrets.
    const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new Error(`Invalid or missing backup settings: ${names.join(', ')}`);
  }
  return result.data;
}

/** libpq settings from a connection URL, so the password is never on a command line. */
export function libpqEnv(databaseUrl: string, database?: string): Record<string, string> {
  const url = new URL(databaseUrl);
  return {
    PGHOST: url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: database ?? decodeURIComponent(url.pathname.replace(/^\//, '')),
  };
}

/** The same URL pointing at another database on the same server. */
export function withDatabase(databaseUrl: string, database: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${encodeURIComponent(database)}`;
  return url.toString();
}
