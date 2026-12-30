#!/usr/bin/env node
// Creates the separate load-test database itp_perf on the development PostgreSQL, applies the
// migrations and fills it with tools/perf/seed.sql. It never touches the development database.
//
//   pnpm --filter @itp/perf prepare-db
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hash } from '@node-rs/argon2';
import { findWorkspaceRoot, loadRootEnvFile } from '@itp/config';
import pg from 'pg';
import { PERF_DATABASE, PERF_PASSWORD, perfDatabaseUrl } from './common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
loadRootEnvFile();
const adminUrl = process.env.DATABASE_URL;
if (!adminUrl) throw new Error('DATABASE_URL is not set (pnpm setup:env)');
const perfUrl = perfDatabaseUrl(adminUrl);

const admin = new pg.Client({ connectionString: adminUrl });
await admin.connect();
await admin.query(`DROP DATABASE IF EXISTS ${PERF_DATABASE} WITH (FORCE)`);
await admin.query(`CREATE DATABASE ${PERF_DATABASE}`);
await admin.end();
console.log(`Created database ${PERF_DATABASE}.`);

const root = findWorkspaceRoot(here);
// One fixed command line (no user input), run through the shell so pnpm.cmd works on Windows.
const migrate = spawnSync('pnpm --filter @itp/db exec prisma migrate deploy', {
  cwd: root,
  env: { ...process.env, DATABASE_URL: perfUrl },
  stdio: 'inherit',
  shell: true,
});
if (migrate.status !== 0) throw new Error('prisma migrate deploy failed');

const started = Date.now();
const client = new pg.Client({ connectionString: perfUrl });
await client.connect();
const passwordHash = await hash(PERF_PASSWORD);
await client.query(`SELECT set_config('perf.password_hash', $1, false)`, [passwordHash]);
await client.query(readFileSync(path.join(here, 'seed.sql'), 'utf8'));
const counts = await client.query(`
  SELECT 'users' AS t, count(*)::int AS n FROM users UNION ALL
  SELECT 'posts', count(*) FROM posts UNION ALL
  SELECT 'answers', count(*) FROM answers UNION ALL
  SELECT 'comments', count(*) FROM comments UNION ALL
  SELECT 'reactions', count(*) FROM reactions UNION ALL
  SELECT 'taggings', count(*) FROM taggings UNION ALL
  SELECT 'follows', count(*) FROM follows UNION ALL
  SELECT 'apps', count(*) FROM apps UNION ALL
  SELECT 'app_files', count(*) FROM app_files UNION ALL
  SELECT 'downloads', count(*) FROM downloads UNION ALL
  SELECT 'notifications', count(*) FROM notifications`);
await client.end();
console.log(`Seeded in ${Math.round((Date.now() - started) / 1000)} s:`);
for (const row of counts.rows) console.log(`  ${row.t.padEnd(14)} ${row.n.toLocaleString('en')}`);
