import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

/** Integration tests: real PostgreSQL and Redis from docker compose (pnpm infra:up). */
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.int.spec.ts'],
    globalSetup: ['test/support/global-setup.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // One file at a time: the tests share one database and one Redis.
    fileParallelism: false,
  },
});
