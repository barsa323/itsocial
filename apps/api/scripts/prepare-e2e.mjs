/**
 * Playwright runs this before it starts the API (apps/web/playwright.config.ts). End-to-end tests
 * get their own stores, emptied on every run, so they never leave test accounts and posts in the
 * development data you look at with `pnpm dev`:
 *   PostgreSQL: "<database of E2E_BASE_DATABASE_URL>_e2e"  (dropped, recreated, migrated)
 *   Redis:      the database in REDIS_URL, which must not be 0 (emptied)
 */
import { recreateTestDatabase } from '@itp/db/testing';
import { Redis } from 'ioredis';

const base = process.env.E2E_BASE_DATABASE_URL;
const target = process.env.DATABASE_URL;
const redisUrl = process.env.REDIS_URL;
if (!base || !target || !redisUrl) {
  console.error('prepare-e2e: E2E_BASE_DATABASE_URL, DATABASE_URL and REDIS_URL are required');
  process.exit(1);
}

// Refuse anything but the separate stores: this script deletes everything in them.
const redisDb = new URL(redisUrl).pathname.slice(1);
if (!/_e2e$/.test(new URL(target).pathname) || !/^[1-9]\d*$/.test(redisDb)) {
  console.error('prepare-e2e: refusing to empty a store that is not the separate e2e one');
  process.exit(1);
}

const url = await recreateTestDatabase(base, 'e2e');
if (url !== new URL(target).toString()) {
  console.error('prepare-e2e: DATABASE_URL does not name the database that was prepared');
  process.exit(1);
}

const redis = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
try {
  await redis.flushdb();
} finally {
  redis.disconnect();
}
console.log(
  `prepare-e2e: fresh database ${new URL(url).pathname.slice(1)}, Redis database ${redisDb}`,
);
