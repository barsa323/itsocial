import { loadRootEnvFile } from '@itp/config';
import { defineConfig } from 'prisma/config';

loadRootEnvFile();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    // `prisma generate` does not connect, so an empty value is enough when no database exists (e.g. in a fresh CI checkout).
    url: process.env.DATABASE_URL ?? '',
    // Only for `prisma migrate diff --from-migrations` (pnpm db:drift): an empty scratch database.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL || undefined,
  },
});
