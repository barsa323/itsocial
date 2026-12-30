#!/usr/bin/env node
// Creates a local .env from the names in .env.example.
// Secrets are random for every machine; nothing here is a real production value.
//
//   node scripts/init-env.mjs                 create .env (refuses to overwrite)
//   node scripts/init-env.mjs --force         overwrite an existing .env
//   node scripts/init-env.mjs --app-env test  set APP_ENV (local by default)
//   node scripts/init-env.mjs --add-missing   append only the names missing from an existing .env
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const force = args.includes('--force');
const addMissing = args.includes('--add-missing');
const appEnvIndex = args.indexOf('--app-env');
const appEnv = appEnvIndex >= 0 ? args[appEnvIndex + 1] : 'local';
if (!['local', 'test'].includes(appEnv)) {
  console.error('--app-env must be local or test: this script only creates development settings.');
  process.exit(1);
}

const target = path.join(root, '.env');
if (existsSync(target) && !force && !addMissing) {
  console.error('.env already exists. Use --force to replace it.');
  process.exit(1);
}

const secret = (bytes) => randomBytes(bytes).toString('hex');
const alnum = (length) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return Array.from(randomBytes(length), (b) => chars[b % chars.length]).join('');
};

const postgresPassword = secret(16);
const redisPassword = secret(16);

const values = {
  APP_NAME: '"IT платформ (локал)"',
  APP_ENV: appEnv,
  WEB_ORIGIN: 'http://localhost:3000',
  API_URL: 'http://localhost:4000',
  API_PORT: '4000',
  POSTGRES_USER: 'itp',
  POSTGRES_PASSWORD: postgresPassword,
  POSTGRES_DB: 'itp',
  DATABASE_URL: `postgresql://itp:${postgresPassword}@localhost:5432/itp`,
  REDIS_PASSWORD: redisPassword,
  REDIS_URL: `redis://:${redisPassword}@localhost:6379`,
  S3_ENDPOINT: 'http://localhost:8333',
  S3_PUBLIC_ENDPOINT: '',
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: alnum(20),
  S3_SECRET_ACCESS_KEY: secret(20),
  S3_FORCE_PATH_STYLE: 'true',
  S3_BUCKET_QUARANTINE: 'itp-quarantine',
  S3_BUCKET_PUBLIC: 'itp-public',
  CLAMAV_HOST: 'localhost',
  CLAMAV_PORT: '3310',
  SMTP_HOST: 'localhost',
  SMTP_PORT: '1025',
  SMTP_FROM: 'no-reply@localhost',
  SMTP_SECURE: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
  MAILPIT_URL: 'http://localhost:8025',
  MAX_UPLOAD_BYTES: '524288000',
  ALLOWED_FILE_TYPES: 'zip,7z,exe,msi,apk,dmg,deb,AppImage',
  UPLOAD_URL_TTL_SECONDS: '900',
  DOWNLOAD_URL_TTL_SECONDS: '300',
  REVIEW_ALL_VERSIONS: 'false',
  SCAN_TIMEOUT_MINUTES: '60',
  NOTIFICATION_RETENTION_DAYS: '90',
  JWT_SECRET: secret(32),
  TWO_FACTOR_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  ACCESS_TOKEN_TTL_SECONDS: '900',
  REFRESH_TOKEN_TTL_DAYS: '30',
  AUTH_COOKIE_DOMAIN: '',
  TRUST_PROXY_HOPS: '0',
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',
};

const example = readFileSync(path.join(root, '.env.example'), 'utf8');
const missing = [];
const output = example.split(/\r?\n/).map((line) => {
  const match = /^([A-Z0-9_]+)=$/.exec(line);
  if (!match) return line;
  const name = match[1];
  if (!(name in values)) {
    missing.push(name);
    return line;
  }
  return `${name}=${values[name]}`;
});

if (missing.length > 0) {
  console.error(`No local value for: ${missing.join(', ')}. Add it to scripts/init-env.mjs.`);
  process.exit(1);
}

if (addMissing && existsSync(target)) {
  const current = readFileSync(target, 'utf8');
  const present = new Set(
    current
      .split(/\r?\n/)
      .map((line) => /^([A-Z0-9_]+)=/.exec(line)?.[1])
      .filter(Boolean),
  );
  const added = Object.keys(values).filter(
    (name) => example.includes(`\n${name}=`) && !present.has(name),
  );
  const suffix = added.map((name) => `${name}=${values[name]}`).join('\n');
  if (added.length > 0) {
    writeFileSync(target, `${current.replace(/\n*$/, '\n')}${suffix}\n`, { mode: 0o600 });
  }
  console.log(
    added.length > 0 ? `Added to .env: ${added.join(', ')}` : '.env already has every name.',
  );
  process.exit(0);
}

writeFileSync(target, output.join('\n'), { mode: 0o600 });
console.log(`Created ${path.relative(root, target)} (APP_ENV=${appEnv}).`);
