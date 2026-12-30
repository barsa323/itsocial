#!/usr/bin/env node
// Creates the server's settings file (deploy/.env) with fresh random secrets.
// Run it on the server itself: the secrets never leave it and never go into git.
//
//   node deploy/make-env.mjs --app-name "Нэр" --domain example.mn --acme-email ops@example.mn
//       [--files-domain files.example.mn]   (default: files.<domain>)
//   node deploy/make-env.mjs --local-test   (deploy/.env.localtest: this stack on this computer,
//                                            https://localhost:8443, see deploy/README.md)
//   node deploy/make-env.mjs --demo --domain <site host> --files-domain <files host>
//                                           (deploy/.env.demo: .devcontainer/start.sh)
//
// SMTP_* stay empty until the email service is chosen (DECISIONS: before launch). The API and
// the worker refuse to start until they are filled in, naming the missing settings.
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const localTest = args.includes('--local-test');
const demo = args.includes('--demo');
const force = args.includes('--force');

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const hostname = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
let appName, siteHost, filesHost, acmeEmail;
if (localTest) {
  appName = 'IT платформ (локал production туршилт)';
  siteHost = 'localhost:8443';
  filesHost = 'files.localhost:8443';
  acmeEmail = 'local-test@localhost';
} else {
  appName = demo ? 'IT платформ (туршилт)' : option('--app-name');
  const domain = option('--domain');
  acmeEmail = demo ? 'unused@localhost' : option('--acme-email');
  if (!appName || !domain || !acmeEmail) {
    fail(
      'Usage: node deploy/make-env.mjs --app-name "<name>" --domain <domain> --acme-email <email>',
    );
  }
  siteHost = domain;
  filesHost = option('--files-domain') ?? `files.${domain}`;
  for (const host of [siteHost, filesHost]) {
    if (!hostname.test(host)) fail(`Not a domain name: ${host}`);
  }
  if (filesHost === siteHost) fail('The files domain must differ from the site domain.');
}

const target = path.join(here, localTest ? '.env.localtest' : demo ? '.env.demo' : '.env');
if (existsSync(target) && !force)
  fail(`${path.relative(process.cwd(), target)} exists. Use --force to replace it.`);

const secret = (bytes) => randomBytes(bytes).toString('hex');
const alnum = (length) => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return Array.from(randomBytes(length), (b) => chars[b % chars.length]).join('');
};
const quote = (value) => `"${value.replace(/["\\]/g, '\\$&')}"`;

const postgresPassword = secret(24);
const redisPassword = secret(24);

const values = {
  // Compose project settings (read by deploy/compose.prod.yml)
  SITE_ADDRESS: `https://${siteHost}`,
  FILES_ADDRESS: `https://${filesHost}`,
  ACME_EMAIL: acmeEmail,
  IMAGE_TAG: 'latest',
  ENV_FILE: path.basename(target),
  ...(localTest
    ? { CADDY_HTTP_PORT: '8080', CADDY_HTTPS_PORT: '8443', CADDY_LOCAL_CERTS: 'local_certs' }
    : {}),
  ...(demo ? { DEMO_SITE_HOST: siteHost, DEMO_FILES_HOST: filesHost } : {}),

  // Application (same names as .env.example)
  APP_NAME: quote(appName),
  APP_ENV: localTest || demo ? 'staging' : 'production',
  WEB_ORIGIN: `https://${siteHost}`,
  API_URL: 'http://api:4000',
  API_PORT: '4000',
  POSTGRES_USER: 'itp',
  POSTGRES_PASSWORD: postgresPassword,
  POSTGRES_DB: 'itp',
  DATABASE_URL: `postgresql://itp:${postgresPassword}@postgres:5432/itp`,
  REDIS_PASSWORD: redisPassword,
  REDIS_URL: `redis://:${redisPassword}@redis:6379`,
  S3_ENDPOINT: 'http://seaweedfs:8333',
  S3_PUBLIC_ENDPOINT: `https://${filesHost}`,
  S3_REGION: 'us-east-1',
  S3_ACCESS_KEY_ID: alnum(20),
  S3_SECRET_ACCESS_KEY: secret(24),
  S3_FORCE_PATH_STYLE: 'true',
  S3_BUCKET_QUARANTINE: 'itp-quarantine',
  S3_BUCKET_PUBLIC: 'itp-public',
  CLAMAV_HOST: 'clamav',
  CLAMAV_PORT: '3310',
  // Local test: the development Mailpit on this computer. Demo: its own Mailpit. Production: the
  // chosen provider.
  SMTP_HOST: localTest ? 'host.docker.internal' : demo ? 'mailpit' : '',
  SMTP_PORT: localTest || demo ? '1025' : '587',
  SMTP_FROM: localTest || demo ? 'no-reply@localhost' : '',
  SMTP_SECURE: 'false',
  SMTP_USER: '',
  SMTP_PASSWORD: '',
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
  // Empty: cookies belong to the site's own host only, so the files domain never receives them.
  AUTH_COOKIE_DOMAIN: '',
  // Caddy is the one proxy in front of the API and the web server.
  TRUST_PROXY_HOPS: '1',
  // Google sign-in (README). Empty: the button is hidden.
  GOOGLE_CLIENT_ID: '',
  GOOGLE_CLIENT_SECRET: '',

  // Database backups (deploy/backup): another provider's S3-compatible bucket, encrypted with
  // the age public key of a private key kept off this server. Filled in by the owner.
  BACKUP_S3_ENDPOINT: '',
  BACKUP_S3_REGION: '',
  BACKUP_S3_BUCKET: '',
  BACKUP_S3_ACCESS_KEY_ID: '',
  BACKUP_S3_SECRET_ACCESS_KEY: '',
  BACKUP_AGE_RECIPIENT: '',
};

const lines = [
  '# Generated by deploy/make-env.mjs. Secret: never commit, never send.',
  ...Object.entries(values).map(([name, value]) => `${name}=${value}`),
  '',
];
writeFileSync(target, lines.join('\n'), { mode: 0o600 });
console.log(`Created ${path.relative(process.cwd(), target)}.`);
if (!localTest && !demo)
  console.log('Fill in SMTP_* and BACKUP_* before starting (deploy/README.md).');
