import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ClamdError, pingClamd } from './index';

const servers: net.Server[] = [];

function startFakeClamd(onData: (socket: net.Socket, data: string) => void): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      socket.on('data', (chunk) => onData(socket, chunk.toString('utf8')));
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

describe('pingClamd', () => {
  it('resolves when clamd answers PONG to zPING', async () => {
    let received = '';
    const port = await startFakeClamd((socket, data) => {
      received = data;
      socket.end('PONG\0');
    });
    await expect(pingClamd({ host: '127.0.0.1', port })).resolves.toBeUndefined();
    expect(received).toBe('zPING\0');
  });

  it('rejects when clamd never answers', async () => {
    const port = await startFakeClamd(() => undefined);
    await expect(pingClamd({ host: '127.0.0.1', port }, 200)).rejects.toThrow(/did not answer/);
  });

  it('rejects when clamd closes without PONG', async () => {
    const port = await startFakeClamd((socket) => socket.end('UNKNOWN COMMAND\0'));
    await expect(pingClamd({ host: '127.0.0.1', port })).rejects.toBeInstanceOf(ClamdError);
  });

  it('rejects when nothing listens on the port', async () => {
    const port = await startFakeClamd(() => undefined);
    await new Promise((r) => servers.pop()!.close(r));
    await expect(pingClamd({ host: '127.0.0.1', port })).rejects.toThrow(/connection failed/);
  });
});
