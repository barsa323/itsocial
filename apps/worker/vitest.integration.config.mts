import { defineConfig } from 'vitest/config';

/** Integration tests: real PostgreSQL, Redis, SeaweedFS and ClamAV from docker compose. */
export default defineConfig({
  test: {
    include: ['test/**/*.int.test.ts'],
    globalSetup: ['test/support/global-setup.ts'],
    environment: 'node',
    testTimeout: 60_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
