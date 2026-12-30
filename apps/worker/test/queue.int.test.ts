/**
 * Integration test: a job goes through real Redis to a BullMQ worker that pings real ClamAV.
 * Run with `pnpm test:integration` after `pnpm infra:up` (ClamAV must be healthy).
 */
import { randomUUID } from 'node:crypto';
import { loadServerEnv } from '@itp/config';
import { MAINTENANCE_JOBS } from '@itp/types';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, describe, expect, it } from 'vitest';
import { createMaintenanceProcessor } from '../src/maintenance';

const env = loadServerEnv();
const queueName = `maintenance-test-${randomUUID().slice(0, 8)}`;
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue(queueName, { connection });
const events = new QueueEvents(queueName, { connection: connection.duplicate() });
const worker = new Worker(
  queueName,
  createMaintenanceProcessor({ host: env.CLAMAV_HOST, port: env.CLAMAV_PORT }),
  { connection: connection.duplicate() },
);

afterAll(async () => {
  await worker.close();
  await events.close();
  await queue.obliterate({ force: true });
  await queue.close();
  connection.disconnect();
});

describe('maintenance queue (integration)', () => {
  it('runs a ClamAV ping job end to end', async () => {
    await events.waitUntilReady();
    const job = await queue.add(MAINTENANCE_JOBS.clamavPing, {});
    const result = await job.waitUntilFinished(events, 10_000);
    expect(result).toMatchObject({ clamav: 'ok' });
  }, 15_000);
});
