/**
 * Post images (DECISIONS.md, Z1): upload links, the scan hand-off, attaching to posts and who
 * sees what, against real PostgreSQL, Redis and SeaweedFS. The worker's own part (scan, re-encode,
 * metadata removal) is tested in apps/worker/test/images.int.test.ts; here it is stood in for by
 * marking the row ready the way the worker does.
 */
import { createHash } from 'node:crypto';
import type { ImageUploadTarget, ImageView, PostDetail, PostSummary } from '@itp/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  bearer,
  createTestApp,
  registerUser,
  resetRateLimits,
  type TestApp,
} from './support/app';

let t: TestApp;

beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetRateLimits(t.redis);
  t.fileJobs.images.length = 0;
});

/** 1×1 PNG: enough bytes for the presigned PUT, which checks length and type. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function uploadUrl(owner: Account, body: Record<string, unknown>) {
  return t.http.post('/api/v1/images/upload-url').set(bearer(owner)).send(body);
}

/** Uploads a picture and reports it done: the image is then waiting for its scan. */
async function uploadImage(owner: Account): Promise<ImageView> {
  const res = await uploadUrl(owner, { contentType: 'image/png', size: PNG.length });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  const target = res.body as ImageUploadTarget;
  const put = await fetch(target.uploadUrl, {
    method: 'PUT',
    headers: target.headers,
    body: PNG,
  });
  expect(put.status).toBe(200);
  const done = await t.http.post(`/api/v1/images/${target.image.id}/complete`).set(bearer(owner));
  expect(done.status, JSON.stringify(done.body)).toBe(200);
  return done.body as ImageView;
}

/** What the worker does after a clean scan. */
async function markReady(id: string, size = { width: 640, height: 480 }) {
  await t.prisma.postImage.update({
    where: { id },
    data: {
      status: 'ready',
      ...size,
      bytes: PNG.length,
      sha256: createHash('sha256').update(PNG).digest('hex'),
      scanResult: 'clean',
      processedAt: new Date(),
    },
  });
}

async function readyImage(owner: Account): Promise<string> {
  const image = await uploadImage(owner);
  await markReady(image.id);
  return image.id;
}

async function createPost(author: Account, images: { id: string; alt?: string }[]) {
  return t.http
    .post('/api/v1/posts')
    .set(bearer(author))
    .send({ type: 'blog', title: 'Зурагтай нийтлэл', body: 'Агуулга', images });
}

describe('upload links', () => {
  it('needs a signed-in member', async () => {
    const res = await t.http
      .post('/api/v1/images/upload-url')
      .send({ contentType: 'image/png', size: 10 });
    expect(res.status).toBe(401);
  });

  it('accepts only the four picture types, up to 10 MB', async () => {
    const owner = await registerUser(t);
    const svg = await uploadUrl(owner, { contentType: 'image/svg+xml', size: 100 });
    expect(svg.status).toBe(400);
    expect(svg.body.code).toBe('IMAGE_TYPE_NOT_ALLOWED');
    const big = await uploadUrl(owner, { contentType: 'image/jpeg', size: 10 * 1024 * 1024 + 1 });
    expect(big.status).toBe(400);
    expect(big.body.code).toBe('IMAGE_TOO_LARGE');
    expect(big.body.details).toEqual({ maxBytes: 10 * 1024 * 1024 });
    const empty = await uploadUrl(owner, { contentType: 'image/png', size: 0 });
    expect(empty.status).toBe(400);
  });

  it('points at the quarantine bucket and starts as uploading', async () => {
    const owner = await registerUser(t);
    const res = await uploadUrl(owner, { contentType: 'image/webp', size: 1234 });
    expect(res.status).toBe(200);
    const target = res.body as ImageUploadTarget;
    expect(target.method).toBe('PUT');
    expect(target.headers).toEqual({ 'Content-Type': 'image/webp' });
    const path = new URL(target.uploadUrl).pathname;
    expect(path).toContain(t.env.S3_BUCKET_QUARANTINE);
    expect(path).toContain(`images/${target.image.id}`);
    expect(target.image).toMatchObject({ status: 'uploading', url: null, alt: '' });
  });

  it('limits uploads that are not in a post yet', async () => {
    const owner = await registerUser(t);
    for (let i = 0; i < 12; i += 1) {
      expect((await uploadUrl(owner, { contentType: 'image/png', size: 10 })).status).toBe(200);
    }
    const res = await uploadUrl(owner, { contentType: 'image/png', size: 10 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('TOO_MANY_PENDING_IMAGES');
  });
});

describe('scan hand-off', () => {
  it('queues one scan when the upload is reported done, even if reported twice', async () => {
    const owner = await registerUser(t);
    const image = await uploadImage(owner);
    expect(image.status).toBe('scanning');
    const again = await t.http.post(`/api/v1/images/${image.id}/complete`).set(bearer(owner));
    expect(again.status).toBe(200);
    expect(t.fileJobs.images).toEqual([{ imageId: image.id }]);
  });

  it('is visible only to its owner', async () => {
    const owner = await registerUser(t);
    const other = await registerUser(t);
    const image = await uploadImage(owner);
    for (const req of [
      t.http.get(`/api/v1/images/${image.id}`).set(bearer(other)),
      t.http.post(`/api/v1/images/${image.id}/complete`).set(bearer(other)),
      t.http.delete(`/api/v1/images/${image.id}`).set(bearer(other)),
    ]) {
      const res = await req;
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('IMAGE_NOT_FOUND');
    }
    await markReady(image.id);
    const mine = await t.http.get(`/api/v1/images/${image.id}`).set(bearer(owner));
    expect(mine.body).toMatchObject({ status: 'ready', width: 640, height: 480 });
    expect(new URL(mine.body.url).pathname).toContain(t.env.S3_BUCKET_PUBLIC);
  });

  it('lets the owner delete an upload never put in a post, but not one in a post', async () => {
    const owner = await registerUser(t);
    const loose = await uploadImage(owner);
    expect((await t.http.delete(`/api/v1/images/${loose.id}`).set(bearer(owner))).status).toBe(204);
    expect(await t.prisma.postImage.findUnique({ where: { id: loose.id } })).toBeNull();

    const used = await readyImage(owner);
    expect((await createPost(owner, [{ id: used }])).status).toBe(201);
    const res = await t.http.delete(`/api/v1/images/${used}`).set(bearer(owner));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('IMAGE_NOT_EDITABLE');
  });
});

describe('races', () => {
  it('keeps the row of an upload removed midway, so the clean-up still finds a late file', async () => {
    const owner = await registerUser(t);
    const res = await uploadUrl(owner, { contentType: 'image/png', size: PNG.length });
    const target = res.body as ImageUploadTarget;
    const id = target.image.id;
    expect((await t.http.delete(`/api/v1/images/${id}`).set(bearer(owner))).status).toBe(204);
    // The upload was already on its way: its link still works, so the original is stored.
    const put = await fetch(target.uploadUrl, {
      method: 'PUT',
      headers: target.headers,
      body: PNG,
    });
    expect(put.status).toBe(200);
    expect(await t.prisma.postImage.findUnique({ where: { id } })).toMatchObject({
      status: 'uploading',
      attachedAt: null,
    });
  });

  it('puts a picture in only one of two posts made at the same time', async () => {
    const author = await registerUser(t);
    for (let round = 0; round < 4; round += 1) {
      const id = await readyImage(author);
      const results = await Promise.all([
        createPost(author, [{ id }]),
        createPost(author, [{ id }]),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
      expect(results.find((r) => r.status === 400)?.body.code).toBe('IMAGE_NOT_USABLE');
    }
  });
});

describe('images in posts', () => {
  it('keeps the order and descriptions, and shows only ready images to others', async () => {
    const author = await registerUser(t);
    const reader = await registerUser(t);
    const first = await readyImage(author);
    const pending = (await uploadImage(author)).id;
    const third = await readyImage(author);
    const res = await createPost(author, [
      { id: first, alt: '  Нар жаргах  ' },
      { id: pending },
      { id: third, alt: 'Уул' },
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const post = res.body as PostDetail;
    // The author sees every image on the post's own page, with its state.
    expect(post.images.map((i) => [i.id, i.status, i.alt])).toEqual([
      [first, 'ready', 'Нар жаргах'],
      [pending, 'scanning', ''],
      [third, 'ready', 'Уул'],
    ]);
    expect(post.images[1]?.url).toBeNull();

    const seen = await t.http.get(`/api/v1/posts/${post.id}`).set(bearer(reader));
    expect((seen.body as PostDetail).images.map((i) => i.id)).toEqual([first, third]);
    expect(seen.body.images[0].url).toMatch(/^https?:\/\//);
    const anonymous = await t.http.get(`/api/v1/posts/${post.id}`);
    expect((anonymous.body as PostDetail).images.map((i) => i.id)).toEqual([first, third]);

    // Lists show ready images only, to the author as well.
    const list = await t.http.get(`/api/v1/posts?author=${author.username}`).set(bearer(author));
    expect(list.status).toBe(200);
    const summary = (list.body.items as PostSummary[]).find((p) => p.id === post.id);
    expect(summary?.images.map((i) => i.id)).toEqual([first, third]);

    // Once its scan is clean, the late image appears in its place.
    await markReady(pending);
    const later = await t.http.get(`/api/v1/posts/${post.id}`);
    expect((later.body as PostDetail).images.map((i) => i.id)).toEqual([first, pending, third]);
  });

  it('allows at most four', async () => {
    const author = await registerUser(t);
    const ids: { id: string }[] = [];
    for (let i = 0; i < 5; i += 1) ids.push({ id: await readyImage(author) });
    const res = await createPost(author, ids);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it("refuses someone else's, refused, unfinished or already used images", async () => {
    const author = await registerUser(t);
    const other = await registerUser(t);
    const theirs = await readyImage(other);
    const refused = await readyImage(author);
    await t.prisma.postImage.update({
      where: { id: refused },
      data: { status: 'rejected', scanResult: 'infected' },
    });
    const notUploaded = (
      (await uploadUrl(author, { contentType: 'image/png', size: 10 })).body as ImageUploadTarget
    ).image.id;
    const used = await readyImage(author);
    expect((await createPost(author, [{ id: used }])).status).toBe(201);
    const fresh = await readyImage(author);

    for (const id of [theirs, refused, notUploaded, used]) {
      const res = await createPost(author, [{ id: fresh }, { id }]);
      expect(res.status, id).toBe(400);
      expect(res.body.code).toBe('IMAGE_NOT_USABLE');
    }
    const twice = await createPost(author, [{ id: fresh }, { id: fresh }]);
    expect(twice.body.code).toBe('IMAGE_NOT_USABLE');
    // Nothing was attached by the refused attempts.
    const row = await t.prisma.postImage.findUnique({ where: { id: fresh } });
    expect(row?.postId).toBeNull();
  });

  it('replaces the images on edit, keeps them when left out, and keeps removed ones stored', async () => {
    const author = await registerUser(t);
    const a = await readyImage(author);
    const b = await readyImage(author);
    const c = await readyImage(author);
    const post = (await createPost(author, [{ id: a }, { id: b }])).body as PostDetail;

    const reordered = await t.http
      .patch(`/api/v1/posts/${post.id}`)
      .set(bearer(author))
      .send({ images: [{ id: b, alt: 'Хоёр' }, { id: c }] });
    expect(reordered.status, JSON.stringify(reordered.body)).toBe(200);
    expect((reordered.body as PostDetail).images.map((i) => [i.id, i.alt])).toEqual([
      [b, 'Хоёр'],
      [c, ''],
    ]);

    const titleOnly = await t.http
      .patch(`/api/v1/posts/${post.id}`)
      .set(bearer(author))
      .send({ title: 'Шинэ гарчиг' });
    expect((titleOnly.body as PostDetail).images.map((i) => i.id)).toEqual([b, c]);

    // K7: the removed image stays stored, out of every post, and cannot be deleted by its owner.
    const removed = await t.prisma.postImage.findUnique({ where: { id: a } });
    expect(removed?.postId).toBeNull();
    expect(removed?.attachedAt).not.toBeNull();
    expect((await t.http.delete(`/api/v1/images/${a}`).set(bearer(author))).status).toBe(409);
    // Its owner may still put it in a post again.
    const reuse = await createPost(author, [{ id: a }]);
    expect(reuse.status).toBe(201);

    const cleared = await t.http
      .patch(`/api/v1/posts/${post.id}`)
      .set(bearer(author))
      .send({ images: [] });
    expect((cleared.body as PostDetail).images).toEqual([]);
  });

  it('shows ready images in the feed', async () => {
    const author = await registerUser(t);
    const id = await readyImage(author);
    const post = (await createPost(author, [{ id, alt: 'Зураг' }])).body as PostDetail;
    const feed = await t.http.get('/api/v1/feed?tab=latest');
    expect(feed.status).toBe(200);
    const item = (feed.body.items as PostSummary[]).find((p) => p.id === post.id);
    expect(item?.images).toEqual([
      expect.objectContaining({ id, status: 'ready', alt: 'Зураг', width: 640, height: 480 }),
    ]);
  });
});
