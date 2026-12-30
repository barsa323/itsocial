import { describe, expect, it } from 'vitest';
import { EnvValidationError, parseServerEnv } from './index';

const valid = {
  APP_NAME: 'Test platform',
  APP_ENV: 'test',
  WEB_ORIGIN: 'http://localhost:3000',
  DATABASE_URL: 'postgresql://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  S3_ENDPOINT: 'http://localhost:8333',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'super-secret-value',
  S3_BUCKET_QUARANTINE: 'itp-quarantine',
  S3_BUCKET_PUBLIC: 'itp-public',
  CLAMAV_HOST: 'localhost',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_FROM: 'no-reply@localhost',
  JWT_SECRET: 'test-jwt-secret-that-is-long-enough-123456',
  TWO_FACTOR_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
};

describe('parseServerEnv', () => {
  it('applies the default file rules', () => {
    const env = parseServerEnv(valid);
    expect(env.MAX_UPLOAD_BYTES).toBe(500 * 1024 * 1024);
    expect(env.ALLOWED_FILE_TYPES).toEqual([
      'zip',
      '7z',
      'exe',
      'msi',
      'apk',
      'dmg',
      'deb',
      'AppImage',
    ]);
    expect(env.DOWNLOAD_URL_TTL_SECONDS).toBe(300);
    expect(env.REVIEW_ALL_VERSIONS).toBe(true);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.S3_PUBLIC_ENDPOINT).toBeUndefined();
    expect(env.NOTIFICATION_RETENTION_DAYS).toBe(90);
  });

  it('rejects a public storage address that is not a URL', () => {
    expect(() => parseServerEnv({ ...valid, S3_PUBLIC_ENDPOINT: 'files.example' })).toThrow(
      EnvValidationError,
    );
    expect(
      parseServerEnv({ ...valid, S3_PUBLIC_ENDPOINT: 'https://files.example.mn' })
        .S3_PUBLIC_ENDPOINT,
    ).toBe('https://files.example.mn');
  });

  it('takes the Google client only as a pair, and its test server only outside deployments', () => {
    expect(parseServerEnv({ ...valid, GOOGLE_CLIENT_ID: '' }).GOOGLE_CLIENT_ID).toBeUndefined();
    expect(() => parseServerEnv({ ...valid, GOOGLE_CLIENT_ID: 'id' })).toThrow(
      /GOOGLE_CLIENT_SECRET/,
    );
    expect(() => parseServerEnv({ ...valid, GOOGLE_CLIENT_SECRET: 's' })).toThrow(
      /GOOGLE_CLIENT_ID/,
    );
    const test = { ...valid, GOOGLE_TEST_SERVER_URL: 'http://localhost:4010' };
    expect(parseServerEnv(test).GOOGLE_TEST_SERVER_URL).toBe('http://localhost:4010');
    for (const APP_ENV of ['staging', 'production']) {
      expect(() => parseServerEnv({ ...test, APP_ENV })).toThrow(/GOOGLE_TEST_SERVER_URL/);
    }
  });

  it('reads overrides from the environment', () => {
    const env = parseServerEnv({
      ...valid,
      MAX_UPLOAD_BYTES: '1048576',
      ALLOWED_FILE_TYPES: 'zip, apk',
      REVIEW_ALL_VERSIONS: 'false',
    });
    expect(env.MAX_UPLOAD_BYTES).toBe(1_048_576);
    expect(env.ALLOWED_FILE_TYPES).toEqual(['zip', 'apk']);
    expect(env.REVIEW_ALL_VERSIONS).toBe(false);
  });

  it('treats empty values as missing', () => {
    expect(() => parseServerEnv({ ...valid, APP_NAME: '' })).toThrow(EnvValidationError);
  });

  it('names the bad variables but never prints their values', () => {
    try {
      parseServerEnv({ ...valid, S3_SECRET_ACCESS_KEY: '', APP_ENV: 'super-secret-value' });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(EnvValidationError);
      const message = (error as Error).message;
      expect(message).toContain('S3_SECRET_ACCESS_KEY');
      expect(message).toContain('APP_ENV');
      expect(message).not.toContain('super-secret-value');
    }
  });
});
