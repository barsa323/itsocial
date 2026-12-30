import { type ChildProcess, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Starts a program with plain arguments (no shell). Its stderr is collected (not logged: it can
 * name tables, never data) to explain a failure.
 */
export function start(
  command: string,
  args: string[],
  env: Record<string, string> = {},
): ChildProcess & { done: Promise<void> } {
  const child = spawn(command, args, {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr!.on('data', (chunk: Buffer) => {
    if (stderr.length < 4000) stderr += chunk.toString();
  });
  const done = new Promise<void>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${code ?? signal}: ${stderr.trim()}`));
    });
  });
  return Object.assign(child, { done });
}

/** Counts bytes and hashes them on the way through. */
export function hashingStream(): Transform & { result(): { sha256: string; bytes: number } } {
  const hash = createHash('sha256');
  let bytes = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      hash.update(chunk);
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  return Object.assign(stream, { result: () => ({ sha256: hash.digest('hex'), bytes }) });
}

/** `producer | filter > file`, hashing what lands in the file. Both programs must succeed. */
export async function pipeToFile(
  producer: ReturnType<typeof start>,
  filter: ReturnType<typeof start>,
  file: string,
): Promise<{ sha256: string; bytes: number }> {
  const hashing = hashingStream();
  await Promise.all([
    pipeline(producer.stdout!, filter.stdin!),
    pipeline(filter.stdout!, hashing, createWriteStream(file, { mode: 0o600 })),
    producer.done,
    filter.done,
  ]);
  return hashing.result();
}

/** `filter < file | consumer`. Both programs must succeed. */
export async function pipeFromFile(
  file: string,
  filter: ReturnType<typeof start>,
  consumer: ReturnType<typeof start>,
): Promise<void> {
  await Promise.all([
    pipeline(createReadStream(file), filter.stdin!),
    pipeline(filter.stdout!, consumer.stdin!),
    filter.done,
    consumer.done,
  ]);
}
