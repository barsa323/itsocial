import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { parseServerEnv, type AppEnv } from '@itp/config';
import { messages } from '@itp/i18n';
import type { DependencyName } from '@itp/types';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { HEALTH_INDICATORS, type HealthIndicator } from '../src/health/health.indicators';

function testEnv(appEnv: AppEnv) {
  return parseServerEnv({
    APP_NAME: 'Test platform',
    APP_ENV: appEnv,
    WEB_ORIGIN: 'http://localhost:3000',
    DATABASE_URL: 'postgresql://u:p@127.0.0.1:1/db',
    REDIS_URL: 'redis://127.0.0.1:1',
    S3_ENDPOINT: 'http://127.0.0.1:1',
    S3_ACCESS_KEY_ID: 'k',
    S3_SECRET_ACCESS_KEY: 's',
    S3_BUCKET_QUARANTINE: 'itp-quarantine',
    S3_BUCKET_PUBLIC: 'itp-public',
    CLAMAV_HOST: '127.0.0.1',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: '1025',
    SMTP_FROM: 'no-reply@localhost',
    JWT_SECRET: 'test-jwt-secret-that-is-long-enough-123456',
    TWO_FACTOR_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  });
}

const up = (name: DependencyName): HealthIndicator => ({ name, check: async () => undefined });
const down = (name: DependencyName, reason: string): HealthIndicator => ({
  name,
  check: async () => {
    throw new Error(reason);
  },
});

let app: INestApplication | undefined;

async function createApp(appEnv: AppEnv, indicators: HealthIndicator[]) {
  const env = testEnv(appEnv);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(HEALTH_INDICATORS)
    .useValue(indicators)
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, env);
  await app.init();
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const allUp = () => [up('postgres'), up('redis'), up('storage'), up('clamav')];

describe('GET /api/v1/health', () => {
  it('answers 200 with only { status: "ok" } when every dependency works', async () => {
    const server = (await createApp('production', allUp())).getHttpServer();
    const res = await request(server).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('answers 503 with only { status: "error" } and hides which dependency failed', async () => {
    const indicators = [
      up('postgres'),
      down('redis', 'ECONNREFUSED 10.0.0.5:6379'),
      up('storage'),
      up('clamav'),
    ];
    const server = (await createApp('production', indicators)).getHttpServer();
    const res = await request(server).get('/api/v1/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'error' });
    expect(res.text).not.toContain('redis');
    expect(res.text).not.toContain('10.0.0.5');
  });

  it('does not send the x-powered-by header', async () => {
    const server = (await createApp('production', allUp())).getHttpServer();
    const res = await request(server).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('GET /api/v1/health/details', () => {
  it('is hidden (404, standard error shape) outside the local environment', async () => {
    for (const appEnv of ['production', 'staging', 'test'] as const) {
      const server = (await createApp(appEnv, allUp())).getHttpServer();
      const res = await request(server).get('/api/v1/health/details');
      expect(res.status, appEnv).toBe(404);
      expect(res.body).toEqual({
        code: 'NOT_FOUND',
        message: messages.errors.NOT_FOUND,
        details: {},
      });
      await app?.close();
      app = undefined;
    }
  });

  it('lists every dependency in the local environment', async () => {
    const indicators = [
      up('postgres'),
      down('redis', 'connection refused'),
      up('storage'),
      up('clamav'),
    ];
    const server = (await createApp('local', indicators)).getHttpServer();
    const res = await request(server).get('/api/v1/health/details');
    expect(res.status).toBe(503);
    expect(res.body.status).toBe('error');
    expect(res.body.checks.map((c: { name: string }) => c.name)).toEqual([
      'postgres',
      'redis',
      'storage',
      'clamav',
    ]);
    expect(res.body.checks[1]).toMatchObject({
      name: 'redis',
      ok: false,
      error: 'connection refused',
    });
  });

  it('treats a dependency that hangs as down', async () => {
    const hanging: HealthIndicator = { name: 'clamav', check: () => new Promise(() => undefined) };
    const server = (
      await createApp('local', [up('postgres'), up('redis'), up('storage'), hanging])
    ).getHttpServer();
    const res = await request(server).get('/api/v1/health/details');
    expect(res.status).toBe(503);
    expect(res.body.checks[3]).toMatchObject({ name: 'clamav', ok: false });
    expect(res.body.checks[3].error).toMatch(/timed out/);
  });
});

describe('error format', () => {
  it('returns { code, message, details } in Mongolian for unknown routes', async () => {
    const server = (await createApp('production', allUp())).getHttpServer();
    const res = await request(server).get('/api/v1/no-such-route');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ code: 'NOT_FOUND', message: 'Хүссэн зүйл олдсонгүй', details: {} });
  });
});

describe('OpenAPI', () => {
  it('serves the OpenAPI document with the health endpoint', async () => {
    const server = (await createApp('production', allUp())).getHttpServer();
    const res = await request(server).get('/api/docs-json');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.paths)).toContain('/api/v1/health');
  });
});
