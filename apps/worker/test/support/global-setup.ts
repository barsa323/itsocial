/**
 * Worker integration tests use their own database, "<DATABASE_URL database>_worker_test",
 * dropped, recreated and migrated on every run. Development data is never touched, and the API
 * tests (database "_test") can run at the same time.
 */
import { loadServerEnv } from '@itp/config';
import { recreateTestDatabase } from '@itp/db/testing';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject): Promise<void> {
  const env = loadServerEnv();
  project.provide('databaseUrl', await recreateTestDatabase(env.DATABASE_URL, 'worker_test'));
}
