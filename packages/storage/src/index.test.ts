import { describe, expect, it } from 'vitest';
import {
  attachmentDisposition,
  createImageUrl,
  createStorageClient,
  isSha256Hex,
  promoteVerifiedObject,
} from './index';

describe('storage helpers', () => {
  it('gives the same image link for a whole window and a new one after it', async () => {
    const client = createStorageClient({
      endpoint: 'http://files.localhost:8333',
      region: 'us-east-1',
      accessKeyId: 'x',
      secretAccessKey: 'y',
      forcePathStyle: true,
    });
    const ref = { bucket: 'public', key: 'images/abc' };
    const at = (iso: string) => createImageUrl(client, { ...ref, now: new Date(iso) });
    const a = await at('2026-12-30T10:05:00Z');
    const b = await at('2026-12-30T10:59:59Z');
    const c = await at('2026-12-30T11:00:00Z');
    expect(a).toBe(b);
    expect(c).not.toBe(a);
    const url = new URL(a);
    expect(url.origin).toBe('http://files.localhost:8333');
    expect(url.searchParams.get('X-Amz-Date')).toBe('20261230T100000Z');
    // Two windows: at least one full hour left for a page rendered at the end of its window.
    expect(url.searchParams.get('X-Amz-Expires')).toBe('7200');
    expect(url.searchParams.get('response-content-disposition')).toBe('inline');
  });

  it('recognises SHA-256 hex strings', () => {
    expect(isSha256Hex('a'.repeat(64))).toBe(true);
    expect(isSha256Hex('A'.repeat(64))).toBe(false);
    expect(isSha256Hex('a'.repeat(63))).toBe(false);
  });

  it('keeps Cyrillic file names in the download header', () => {
    const header = attachmentDisposition('Өгөгдөл "v1".zip');
    expect(header).toMatch(/^attachment; /);
    expect(header).toContain(`filename*=UTF-8''${encodeURIComponent('Өгөгдөл "v1".zip')}`);
    expect(header).toContain('filename="_______ _v1_.zip"');
  });

  it('refuses to promote without a valid expected hash, before touching storage', async () => {
    const client = createStorageClient({
      endpoint: 'http://127.0.0.1:1',
      region: 'us-east-1',
      accessKeyId: 'x',
      secretAccessKey: 'y',
      forcePathStyle: true,
    });
    await expect(
      promoteVerifiedObject(client, {
        source: { bucket: 'a', key: 'k' },
        target: { bucket: 'b', key: 'k' },
        expectedSha256: 'not-a-hash',
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });
});
