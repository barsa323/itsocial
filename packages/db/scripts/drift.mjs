#!/usr/bin/env node
// Schema drift check: the migrations, the database and schema.prisma must describe the same
// tables. Some SQL is written by hand (search functions, generated columns, partial indexes),
// and `prisma migrate dev` would otherwise generate a migration that undoes it.
//
//   pnpm db:drift      (needs DATABASE_URL; makes and drops a scratch database for the replay)
//
// Exit code 0: no drift. 1: drift (the SQL Prisma would generate is printed) or an error.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRootEnvFile } from '@itp/config';
import pg from 'pg';

loadRootEnvFile();
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const scratch = `itp_drift_${Date.now()}`;
const scratchUrl = new URL(url);
scratchUrl.pathname = `/${scratch}`;
const admin = new URL(url);
admin.pathname = '/postgres';

function diff(label, from, env) {
  const result = spawnSync(
    `pnpm exec prisma migrate diff ${from} --to-schema prisma/schema.prisma --script --exit-code`,
    { cwd: root, env: { ...process.env, ...env }, encoding: 'utf8', shell: true },
  );
  // --exit-code: 0 no difference, 2 a difference, anything else an error.
  if (result.status === 0) {
    console.log(`OK    ${label}`);
    return true;
  }
  console.log(`${result.status === 2 ? 'DRIFT' : 'ERROR'} ${label}`);
  console.log(result.stdout.trim());
  console.error(result.stderr.trim());
  return false;
}

const client = new pg.Client({ connectionString: admin.toString() });
await client.connect();
await client.query(`CREATE DATABASE ${scratch}`);
let ok;
try {
  const history = diff('migrations = schema.prisma', '--from-migrations prisma/migrations', {
    SHADOW_DATABASE_URL: scratchUrl.toString(),
  });
  const live = diff('database = schema.prisma', '--from-config-datasource', {});
  ok = history && live;
} finally {
  await client.query(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`);
  await client.end();
}
process.exit(ok ? 0 : 1);
