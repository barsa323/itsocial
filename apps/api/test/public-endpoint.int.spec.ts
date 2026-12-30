/**
 * Production serves files from a separate download domain (B: security), with a reverse proxy in
 * front of the store. The API signs browser links for that address (S3_PUBLIC_ENDPOINT) while it
 * still reaches the store itself at S3_ENDPOINT. These tests send the signed requests to the real
 * SeaweedFS the way the proxy does: to the internal address, keeping the public Host header.
 */
import { createHash } from 'node:crypto';
import http from 'node:http';
import { PutObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@itp/storage';
import { publicFileKey, type UploadTarget } from '@itp/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { S3 } from '../src/infra/infra.module';
import {
  bearer,
  createTestApp,
  makeDeveloper,
  registerUser,
  resetRateLimits,
  type TestApp,
} from './support/app';

const PUBLIC_HOST = 'files.itp.test';

let t: TestApp;
let s3: S3Client;

beforeAll(async () => {
  t = await createTestApp({ S3_PUBLIC_ENDPOINT: `https://${PUBLIC_HOST}` });
  s3 = t.app.get<S3Client>(S3);
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetRateLimits(t.redis);
});

const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x05, 0x06]), Buffer.alloc(18)]);
const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

interface ProxiedResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/**
 * What the reverse proxy does: forward the browser's request to the store's internal address
 * without changing the path, the query or the Host header the link was signed for.
 */
function viaProxy(
  signedUrl: string,
  init: { method: string; headers?: Record<string, string>; body?: Buffer },
): Promise<ProxiedResponse> {
  const signed = new URL(signedUrl);
  const internal = new URL(t.env.S3_ENDPOINT);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: internal.hostname,
        port: internal.port,
        method: init.method,
        path: `${signed.pathname}${signed.search}`,
        headers: { ...init.headers, host: signed.host },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}

describe('links for the separate download domain', () => {
  it('signs upload and download links for the public address, and the store accepts them through the proxy', async () => {
    const dev = await registerUser(t, { prefix: 'pub' });
    await makeDeveloper(t, dev);
    const app = await t.http
      .post('/api/v1/apps')
      .set(bearer(dev))
      .send({
        name: 'Хэрэгсэл',
        slug: `pub-${Date.now().toString(36)}`,
        summary: 'Татах домэйны туршилт',
        category: 'developer-tools',
      })
      .expect(201);
    const version = await t.http
      .post(`/api/v1/apps/${app.body.id}/versions`)
      .set(bearer(dev))
      .send({ version: '1.0.0', changelog: 'Анхны хувилбар' })
      .expect(201);

    const target = (
      await t.http
        .post(`/api/v1/versions/${version.body.id}/upload-url`)
        .set(bearer(dev))
        .send({ platform: 'windows', fileName: 'tool.zip', size: ZIP.length })
        .expect(200)
    ).body as UploadTarget;
    expect(new URL(target.uploadUrl).host).toBe(PUBLIC_HOST);
    expect(new URL(target.uploadUrl).protocol).toBe('https:');

    const put = await viaProxy(target.uploadUrl, {
      method: 'PUT',
      headers: { ...target.headers, 'content-length': String(ZIP.length) },
      body: ZIP,
    });
    expect(put.status, put.body.toString()).toBe(200);

    // The API checks the uploaded object through its own (internal) address.
    await t.http.post(`/api/v1/versions/${version.body.id}/submit`).set(bearer(dev)).expect(200);

    // Publish as the worker would, then ask for a download link.
    await t.prisma.appFile.update({
      where: { id: target.fileId },
      data: { scanStatus: 'clean', sha256: sha256(ZIP), scannedAt: new Date() },
    });
    const key = publicFileKey(target.fileId);
    await s3.send(new PutObjectCommand({ Bucket: t.env.S3_BUCKET_PUBLIC, Key: key, Body: ZIP }));
    await t.prisma.appFile.update({ where: { id: target.fileId }, data: { publicKey: key } });
    await t.prisma.appVersion.update({
      where: { id: version.body.id },
      data: { scanStatus: 'published', publishedAt: new Date() },
    });
    await t.prisma.app.update({
      where: { id: app.body.id },
      data: { status: 'published', publishedAt: new Date() },
    });

    const member = await registerUser(t, { prefix: 'pubdl' });
    const link = await t.http
      .post(`/api/v1/files/${target.fileId}/download-url`)
      .set(bearer(member))
      .expect(200);
    expect(new URL(link.body.url).host).toBe(PUBLIC_HOST);

    const download = await viaProxy(link.body.url, { method: 'GET' });
    expect(download.status).toBe(200);
    expect(download.body.equals(ZIP)).toBe(true);
    expect(download.headers['content-disposition']).toMatch(/^attachment;/);

    // A proxy that rewrote the Host header would break every signature: the store refuses it.
    const internal = new URL(t.env.S3_ENDPOINT);
    const rewritten = new URL(link.body.url);
    rewritten.protocol = internal.protocol;
    rewritten.host = internal.host;
    expect((await fetch(rewritten)).status).toBe(403);
  });
});
