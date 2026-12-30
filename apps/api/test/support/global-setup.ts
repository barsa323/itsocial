/**
 * Integration tests get their own PostgreSQL database and Redis database, created fresh for
 * every run, so they never touch local development data:
 *   PostgreSQL: <DATABASE_URL database>_test  (dropped, recreated, migrated)
 *   Redis:      database 15                  (flushed before each test)
 */
import { loadServerEnv } from '@itp/config';
import { recreateTestDatabase } from '@itp/db/testing';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
    redisUrl: string;
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const env = loadServerEnv();
  const redis = new URL(env.REDIS_URL);
  redis.pathname = '/15';
  project.provide('databaseUrl', await recreateTestDatabase(env.DATABASE_URL, 'test'));
  project.provide('redisUrl', redis.toString());
}
