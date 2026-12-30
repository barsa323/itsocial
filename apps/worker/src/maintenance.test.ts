import net from 'node:net';
import { MAINTENANCE_JOBS } from '@itp/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMaintenanceProcessor } from './maintenance';

let server: net.Server;
let port: number;

beforeAll(async () => {
  server = net.createServer((socket) => socket.on('data', () => socket.end('PONG\0')));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as net.AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

describe('maintenance processor', () => {
  it('answers a ClamAV ping job', async () => {
    const process = createMaintenanceProcessor({ host: '127.0.0.1', port });
    await expect(process({ name: MAINTENANCE_JOBS.clamavPing })).resolves.toMatchObject({
      clamav: 'ok',
    });
  });

  it('fails the ping job when ClamAV is down', async () => {
    const process = createMaintenanceProcessor({ host: '127.0.0.1', port: 1 });
    await expect(process({ name: MAINTENANCE_JOBS.clamavPing })).rejects.toThrow();
  });

  it('fails unknown jobs instead of skipping them', async () => {
    const process = createMaintenanceProcessor({ host: '127.0.0.1', port });
    await expect(process({ name: 'something-else' })).rejects.toThrow(/Unknown maintenance job/);
  });

  it('refuses the clean-up jobs when it has no database or storage', async () => {
    const process = createMaintenanceProcessor({ host: '127.0.0.1', port });
    for (const name of [
      MAINTENANCE_JOBS.scanTimeout,
      MAINTENANCE_JOBS.notificationRetention,
      MAINTENANCE_JOBS.publicCleanup,
    ]) {
      await expect(process({ name })).rejects.toThrow(/needs the database/);
    }
  });
});
