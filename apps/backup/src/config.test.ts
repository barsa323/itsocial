import { describe, expect, it } from 'vitest';
import { libpqEnv, parseBackupEnv, withDatabase } from './config';

const valid = {
  DATABASE_URL: 'postgresql://itp:p%40ss@postgres:5432/itp',
  BACKUP_S3_ENDPOINT: 'https://s3.example.com',
  BACKUP_S3_BUCKET: 'itp-backups',
  BACKUP_S3_ACCESS_KEY_ID: 'key',
  BACKUP_S3_SECRET_ACCESS_KEY: 'very-secret-value',
  BACKUP_AGE_RECIPIENT: `age1${'q'.repeat(58)}`,
};

describe('backup settings', () => {
  it('applies defaults', () => {
    const env = parseBackupEnv(valid);
    expect(env.BACKUP_UTC_HOUR).toBe(18);
    expect(env.BACKUP_S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.BACKUP_AGE_IDENTITY_FILE).toBeUndefined();
  });

  it('names bad settings without printing their values', () => {
    expect(() =>
      parseBackupEnv({ ...valid, BACKUP_AGE_RECIPIENT: 'very-secret-value', BACKUP_S3_BUCKET: '' }),
    ).toThrow(/^Invalid or missing backup settings: BACKUP_S3_BUCKET, BACKUP_AGE_RECIPIENT$/);
  });

  it('passes the password to libpq in the environment, decoded', () => {
    expect(libpqEnv(valid.DATABASE_URL)).toEqual({
      PGHOST: 'postgres',
      PGPORT: '5432',
      PGUSER: 'itp',
      PGPASSWORD: 'p@ss',
      PGDATABASE: 'itp',
    });
    expect(libpqEnv(valid.DATABASE_URL, 'restore_check_1').PGDATABASE).toBe('restore_check_1');
    expect(withDatabase(valid.DATABASE_URL, 'restore_check_1')).toBe(
      'postgresql://itp:p%40ss@postgres:5432/restore_check_1',
    );
  });
});
