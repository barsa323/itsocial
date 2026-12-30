import net from 'node:net';

export interface ClamdAddress {
  host: string;
  port: number;
}

export class ClamdError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClamdError';
  }
}

/**
 * Sends the clamd "zPING" command and waits for "PONG".
 * Rejects on refusal, on timeout, or when clamd closes without answering.
 */
export function pingClamd(address: ClamdAddress, timeoutMs = 2000): Promise<void> {
  return new Promise((resolve, reject) => {
    let answer = '';
    let settled = false;
    const socket = net.createConnection({ host: address.host, port: address.port });

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };

    const timer = setTimeout(
      () => finish(new ClamdError(`clamd did not answer within ${timeoutMs} ms`)),
      timeoutMs,
    );

    socket.on('connect', () => socket.write('zPING\0'));
    socket.on('data', (chunk: Buffer) => {
      answer += chunk.toString('utf8');
      if (answer.includes('PONG')) finish();
    });
    socket.on('error', (error) =>
      finish(
        new ClamdError(
          `clamd connection failed: ${[(error as NodeJS.ErrnoException).code, error.message].filter(Boolean).join(' ')}`,
        ),
      ),
    );
    socket.on('close', () => finish(new ClamdError('clamd closed the connection without PONG')));
  });
}

export * from './instream';
export * from './file-type';
