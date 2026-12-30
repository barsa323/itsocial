import { Client } from 'pg';

/** Exact row counts of every table in the public schema and the applied migrations. */
export async function describeDatabase(
  client: Client,
): Promise<{ rowCounts: Record<string, number>; migrations: string[] }> {
  const tables = await client.query<{ name: string }>(
    `SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  const rowCounts: Record<string, number> = {};
  for (const { name } of tables.rows) {
    const result = await client.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM public.${client.escapeIdentifier(name)}`,
    );
    rowCounts[name] = Number(result.rows[0]!.count);
  }
  const migrations = rowCounts._prisma_migrations
    ? (
        await client.query<{ name: string }>(
          `SELECT migration_name AS name FROM _prisma_migrations
           WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`,
        )
      ).rows.map((row) => row.name)
    : [];
  return { rowCounts, migrations };
}

/**
 * Opens a read-only snapshot and exports it, so pg_dump (--snapshot) and the row counts see
 * exactly the same data. Keep the returned client open until pg_dump has finished.
 */
export async function openSnapshot(databaseUrl: string): Promise<{
  client: Client;
  snapshot: string;
  serverVersion: string;
  close(): Promise<void>;
}> {
  const client = new Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot = (await client.query<{ id: string }>('SELECT pg_export_snapshot() AS id'))
      .rows[0]!.id;
    const serverVersion = (await client.query<{ v: string }>('SHOW server_version')).rows[0]!.v;
    return {
      client,
      snapshot,
      serverVersion,
      close: async () => {
        await client.query('COMMIT').catch(() => undefined);
        await client.end();
      },
    };
  } catch (error) {
    await client.end();
    throw error;
  }
}

/** Database names made by the restore check: fixed prefix, digits only after it. */
export const RESTORE_DB_PREFIX = 'restore_check_';

export async function createDatabase(adminUrl: string, name: string): Promise<void> {
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)} TEMPLATE template0`);
  } finally {
    await client.end();
  }
}

export async function dropDatabase(adminUrl: string, name: string): Promise<void> {
  if (!name.startsWith(RESTORE_DB_PREFIX)) throw new Error('Refusing to drop that database');
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`);
  } finally {
    await client.end();
  }
}
