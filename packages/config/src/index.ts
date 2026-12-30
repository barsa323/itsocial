import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';
import { z } from 'zod';

/** Walks up from `start` until it finds the folder holding pnpm-workspace.yaml. */
export function findWorkspaceRoot(start: string = process.cwd()): string {
  let dir = path.resolve(start);
  for (;;) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) return path.resolve(start);
    dir = parent;
  }
}

/**
 * Loads the repository-root `.env` file into process.env.
 * Values that are already set (for example by CI or the shell) win over the file.
 */
export function loadRootEnvFile(start?: string): void {
  const file = path.join(findWorkspaceRoot(start), '.env');
  if (!existsSync(file)) return;
  const parsed = parseEnv(readFileSync(file, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    if (process.env[key] === undefined && value !== undefined) process.env[key] = value;
  }
}

const booleanString = z
  .enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

const commaList = z
  .string()
  .min(1)
  .transform((value) =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

export const APP_ENVS = ['local', 'test', 'staging', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

const serverEnvFields = z.object({
  APP_NAME: z.string().min(1),
  APP_ENV: z.enum(APP_ENVS),
  API_PORT: z.coerce.number().int().positive().default(4000),
  WEB_ORIGIN: z.url(),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),

  /** Where the API and worker reach the store (inside the server network in production). */
  S3_ENDPOINT: z.url(),
  /**
   * Where browsers reach the store: upload and download links are signed for this address.
   * In production it is the separate download domain (B: files never come from the main site's
   * domain). Empty means the same as S3_ENDPOINT (local development).
   */
  S3_PUBLIC_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default('us-east-1'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanString,
  S3_BUCKET_QUARANTINE: z.string().min(3),
  S3_BUCKET_PUBLIC: z.string().min(3),

  CLAMAV_HOST: z.string().min(1),
  CLAMAV_PORT: z.coerce.number().int().positive().default(3310),

  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().positive(),
  SMTP_FROM: z.string().min(3),
  /** "true" for port 465 (TLS from the start). Other ports upgrade with STARTTLS when offered. */
  SMTP_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  /** Empty locally: Mailpit needs no login. Set by the email provider chosen before step 6. */
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),

  MAX_UPLOAD_BYTES: z.coerce.number().int().positive().default(524_288_000),
  ALLOWED_FILE_TYPES: commaList.default([
    'zip',
    '7z',
    'exe',
    'msi',
    'apk',
    'dmg',
    'deb',
    'AppImage',
  ]),
  UPLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  DOWNLOAD_URL_TTL_SECONDS: z.coerce.number().int().positive().default(300),
  /** true: a moderator approves every version. false: a clean version publishes by itself. */
  REVIEW_ALL_VERSIONS: booleanString,
  /** A version still being scanned after this many minutes becomes scan_failed (retryable). */
  SCAN_TIMEOUT_MINUTES: z.coerce.number().int().positive().default(60),
  /** Read in-site notifications older than this many days are deleted (owner's decision, M2). */
  NOTIFICATION_RETENTION_DAYS: z.coerce.number().int().positive().default(90),

  // Authentication
  /** HMAC key for access tokens (JWT, HS256). At least 32 characters. */
  JWT_SECRET: z.string().min(32),
  /** 32 random bytes, base64. Encrypts two-factor secrets at rest (AES-256-GCM). */
  TWO_FACTOR_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, 'base64').length === 32, 'must be 32 bytes in base64'),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(900),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  /** Cookie domain shared by web and API, e.g. ".example.mn". Empty means host-only (local). */
  AUTH_COOKIE_DOMAIN: z.string().optional(),
  /**
   * Number of reverse proxies in front of the API. 0 locally. Rate limits key on the client IP,
   * so behind a proxy this must match the real hop count or every user shares one limit.
   */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

  /**
   * OAuth client from Google Cloud Console ("Sign in with Google"). Both or neither: without them
   * the button is hidden and only email and password work.
   */
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  /** Tests only: a stand-in for Google (apps/api/test/support/fake-google.ts). */
  GOOGLE_TEST_SERVER_URL: z.url().optional(),
});

export const serverEnvSchema = serverEnvFields.superRefine((env, ctx) => {
  const fail = (name: keyof typeof env, message: string) =>
    ctx.addIssue({ code: 'custom', path: [name], message });
  if (env.GOOGLE_CLIENT_ID && !env.GOOGLE_CLIENT_SECRET) {
    fail('GOOGLE_CLIENT_SECRET', 'required with GOOGLE_CLIENT_ID');
  }
  if (env.GOOGLE_CLIENT_SECRET && !env.GOOGLE_CLIENT_ID) {
    fail('GOOGLE_CLIENT_ID', 'required with GOOGLE_CLIENT_SECRET');
  }
  // Whoever runs that server decides who signs in as whom: never on a real deployment.
  if (env.GOOGLE_TEST_SERVER_URL && !['local', 'test'].includes(env.APP_ENV)) {
    fail('GOOGLE_TEST_SERVER_URL', 'only for local and test');
  }
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export class EnvValidationError extends Error {
  constructor(public readonly variables: string[]) {
    // Only names are reported, never values: values may be secrets.
    super(`Invalid or missing environment variables: ${variables.join(', ')}`);
    this.name = 'EnvValidationError';
  }
}

export function parseServerEnv(source: NodeJS.ProcessEnv = process.env): ServerEnv {
  const input = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = serverEnvSchema.safeParse(input);
  if (!result.success) {
    const names = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new EnvValidationError(names);
  }
  return result.data;
}

/** Loads the root .env (if present) and validates the server configuration. */
export function loadServerEnv(): ServerEnv {
  loadRootEnvFile();
  return parseServerEnv(process.env);
}
