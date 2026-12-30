import net from 'node:net';
import { Writable } from 'node:stream';
import type { ClamdAddress } from './index';

/**
 * What clamd said about one stream.
 *  - clean:           no signature matched
 *  - infected:        a signature matched (EICAR, a virus, a trojan ...)
 *  - encrypted:       an encrypted archive: its content cannot be checked
 *  - limits_exceeded: the file is bigger than clamd's limits, so it was NOT fully checked
 *  - error:           clamd failed, timed out or could not be reached
 * Only "clean" means the bytes were checked and nothing was found.
 */
export type ClamdVerdict =
  | { kind: 'clean' }
  | { kind: 'infected'; signature: string }
  | { kind: 'encrypted'; signature: string }
  | { kind: 'limits_exceeded'; detail: string }
  | { kind: 'error'; detail: string };

/** Turns clamd's one-line answer to INSTREAM into a verdict. Unknown answers are errors. */
export function parseClamdReply(raw: string): ClamdVerdict {
  const reply = raw.replace(/\0/g, '').trim();
  if (reply === '') return { kind: 'error', detail: 'empty reply' };
  if (/size limit exceeded/i.test(reply)) return { kind: 'limits_exceeded', detail: reply };
  if (/^stream: OK$/.test(reply)) return { kind: 'clean' };

  const found = /^stream: (.+) FOUND$/.exec(reply);
  if (found?.[1]) {
    const signature = found[1].slice(0, 150);
    // AlertExceedsMax reports a file over MaxFileSize/MaxScanSize as this "signature".
    if (signature.startsWith('Heuristics.Limits.Exceeded')) {
      return { kind: 'limits_exceeded', detail: signature };
    }
    // AlertEncrypted reports archives it cannot open.
    if (signature.startsWith('Heuristics.Encrypted')) return { kind: 'encrypted', signature };
    return { kind: 'infected', signature };
  }
  return { kind: 'error', detail: reply.slice(0, 150) };
}

export interface ClamdStream {
  /** Write the file's bytes here, then end it. */
  writable: Writable;
  /** Resolves once clamd answers, fails or times out. Never rejects. */
  verdict: Promise<ClamdVerdict>;
}

/**
 * Streams bytes to clamd with the INSTREAM command: nothing is written to disk and nothing is
 * executed. Each chunk is sent as a 4-byte big-endian length followed by the bytes; a zero length
 * ends the stream. If clamd answers early (for example "size limit exceeded"), the rest of the
 * bytes are accepted and dropped so the caller's pipeline still finishes.
 */
export function createClamdStream(address: ClamdAddress, timeoutMs = 10 * 60_000): ClamdStream {
  const socket = net.createConnection({ host: address.host, port: address.port });
  let reply = '';
  let done = false;
  let pending: (() => void) | null = null;
  let resolveVerdict!: (verdict: ClamdVerdict) => void;
  const verdict = new Promise<ClamdVerdict>((resolve) => (resolveVerdict = resolve));

  const release = () => {
    const callback = pending;
    pending = null;
    callback?.();
  };
  const finish = (result: ClamdVerdict) => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    socket.destroy();
    release();
    resolveVerdict(result);
  };

  const timer = setTimeout(
    () => finish({ kind: 'error', detail: `clamd did not answer within ${timeoutMs} ms` }),
    timeoutMs,
  );

  socket.write('zINSTREAM\0');
  socket.on('data', (chunk: Buffer) => {
    reply += chunk.toString('utf8');
    if (reply.includes('\0')) finish(parseClamdReply(reply));
  });
  socket.on('drain', release);
  // clamd may answer and close while bytes are still on the way (for example at its size
  // limit); the write then fails. The answer, if one arrived, is still the verdict: decide on
  // "close", which always follows "error".
  let failure = '';
  socket.on('error', (error: NodeJS.ErrnoException) => {
    failure = `clamd connection failed: ${[error.code, error.message].filter(Boolean).join(' ')}`;
  });
  socket.on('close', () =>
    finish(
      reply
        ? parseClamdReply(reply)
        : { kind: 'error', detail: failure || 'clamd closed the connection' },
    ),
  );

  const writable = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      if (done || chunk.length === 0) return callback();
      const header = Buffer.alloc(4);
      header.writeUInt32BE(chunk.length, 0);
      socket.write(header);
      if (socket.write(chunk)) return callback();
      pending = callback;
    },
    final(callback) {
      if (!done) socket.write(Buffer.alloc(4));
      callback();
    },
    destroy(error, callback) {
      if (error) finish({ kind: 'error', detail: `stream aborted: ${error.message}` });
      callback(error);
    },
  });

  return { writable, verdict };
}
