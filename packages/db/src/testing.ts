import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createPrismaClient } from './index';

/**
 * For integration tests only. Drops and recreates "<database of baseUrl>_<suffix>", applies every
 * migration to it and returns its URL. Development data in the base database is never touched.
 */
export async function recreateTestDatabase(baseUrl: string, suffix: string): Promise<string> {
  const base = new URL(baseUrl);
  const dbName = `${base.pathname.slice(1)}_${suffix}`;
  if (!/^[a-z0-9_]+$/.test(dbName)) throw new Error('Unexpected test database name');
  const testUrl = new URL(base);
  testUrl.pathname = `/${dbName}`;

  const admin = createPrismaClient(base.toString());
  try {
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await admin.$disconnect();
  }

  // Run this package's Prisma CLI directly with Node: no shell, no argument quoting issues.
  const packageDir = path.resolve(__dirname, '..');
  const prismaCli = createRequire(path.join(packageDir, 'package.json')).resolve(
    'prisma/build/index.js',
  );
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
    cwd: packageDir,
    env: { ...process.env, DATABASE_URL: testUrl.toString() },
    stdio: 'pipe',
  });
  return testUrl.toString();
}
