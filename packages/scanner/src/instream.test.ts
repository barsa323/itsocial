import net from 'node:net';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { createClamdStream, parseClamdReply } from './instream';

const servers: net.Server[] = [];

/** A fake clamd that decodes INSTREAM framing and lets the test decide the answer. */
function startFakeClamd(
  answer: (payload: Buffer, socket: net.Socket) => void,
  options: { replyAfterBytes?: number; closeAfterReply?: boolean } = {},
): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => {
      let buffer = Buffer.alloc(0);
      let command: string | null = null;
      const chunks: Buffer[] = [];
      let received = 0;
      socket.on('error', () => undefined);
      socket.on('data', (data: Buffer) => {
        buffer = Buffer.concat([buffer, data]);
        if (command === null) {
          const end = buffer.indexOf(0);
          if (end < 0) return;
          command = buffer.subarray(0, end).toString('utf8');
          buffer = buffer.subarray(end + 1);
          if (command !== 'zINSTREAM') return socket.end('UNKNOWN COMMAND\0');
        }
        while (buffer.length >= 4) {
          const length = buffer.readUInt32BE(0);
          if (length === 0) return answer(Buffer.concat(chunks), socket);
          if (buffer.length < 4 + length) return;
          chunks.push(buffer.subarray(4, 4 + length));
          received += length;
          buffer = buffer.subarray(4 + length);
          if (options.replyAfterBytes !== undefined && received >= options.replyAfterBytes) {
            const limit = 'INSTREAM size limit exceeded. ERROR\0';
            if (options.closeAfterReply) return socket.end(limit);
            socket.write(limit);
            options.replyAfterBytes = Number.POSITIVE_INFINITY;
          }
        }
      });
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
  });
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((r) => s.close(r))));
});

async function scan(port: number, data: Buffer, timeoutMs?: number) {
  const clamd = createClamdStream({ host: '127.0.0.1', port }, timeoutMs);
  const chunks: Buffer[] = [];
  for (let i = 0; i < data.length; i += 1000) chunks.push(data.subarray(i, i + 1000));
  await pipeline(Readable.from(chunks), clamd.writable);
  return clamd.verdict;
}

describe('parseClamdReply', () => {
  it.each([
    ['stream: OK\0', { kind: 'clean' }],
    [
      'stream: Eicar-Test-Signature FOUND\0',
      { kind: 'infected', signature: 'Eicar-Test-Signature' },
    ],
    [
      'stream: Heuristics.Limits.Exceeded.MaxFileSize FOUND\0',
      { kind: 'limits_exceeded', detail: 'Heuristics.Limits.Exceeded.MaxFileSize' },
    ],
    [
      'stream: Heuristics.Encrypted.Zip FOUND\0',
      { kind: 'encrypted', signature: 'Heuristics.Encrypted.Zip' },
    ],
    [
      'INSTREAM size limit exceeded. ERROR\0',
      { kind: 'limits_exceeded', detail: 'INSTREAM size limit exceeded. ERROR' },
    ],
    ['Can not allocate memory ERROR\0', { kind: 'error', detail: 'Can not allocate memory ERROR' }],
    ['\0', { kind: 'error', detail: 'empty reply' }],
  ])('%j', (reply, verdict) => {
    expect(parseClamdReply(reply)).toEqual(verdict);
  });
});

describe('createClamdStream', () => {
  it('sends every byte in INSTREAM frames and reports clean', async () => {
    let seen: Buffer = Buffer.alloc(0);
    const port = await startFakeClamd((payload, socket) => {
      seen = payload;
      socket.end('stream: OK\0');
    });
    const data = Buffer.from(Array.from({ length: 5500 }, (_, i) => i % 251));
    await expect(scan(port, data)).resolves.toEqual({ kind: 'clean' });
    expect(seen.equals(data)).toBe(true);
  });

  it('reports the signature of an infected stream', async () => {
    const port = await startFakeClamd((_payload, socket) =>
      socket.end('stream: Eicar-Test-Signature FOUND\0'),
    );
    await expect(scan(port, Buffer.from('x'))).resolves.toEqual({
      kind: 'infected',
      signature: 'Eicar-Test-Signature',
    });
  });

  it('finishes the pipeline when clamd stops early at its size limit', async () => {
    const port = await startFakeClamd(() => undefined, { replyAfterBytes: 2000 });
    await expect(scan(port, Buffer.alloc(200_000, 1))).resolves.toMatchObject({
      kind: 'limits_exceeded',
    });
  });

  it('is never clean when clamd answers and hangs up in the middle of the stream', async () => {
    const port = await startFakeClamd(() => undefined, {
      replyAfterBytes: 2000,
      closeAfterReply: true,
    });
    const verdict = await scan(port, Buffer.alloc(200_000, 1));
    // Either the answer or the broken connection arrives first: both mean "not checked".
    expect(['limits_exceeded', 'error']).toContain(verdict.kind);
  });

  it('reports an error, never clean, when clamd is unreachable', async () => {
    const port = await startFakeClamd(() => undefined);
    await new Promise((r) => servers.pop()!.close(r));
    await expect(scan(port, Buffer.from('x'))).resolves.toMatchObject({ kind: 'error' });
  });

  it('reports an error when clamd does not answer in time', async () => {
    const port = await startFakeClamd(() => undefined);
    await expect(scan(port, Buffer.from('x'), 200)).resolves.toMatchObject({
      kind: 'error',
      detail: expect.stringMatching(/did not answer/),
    });
  });

  it('reports an error when clamd closes without an answer', async () => {
    const port = await startFakeClamd((_payload, socket) => socket.destroy());
    await expect(scan(port, Buffer.from('x'))).resolves.toMatchObject({ kind: 'error' });
  });
});
