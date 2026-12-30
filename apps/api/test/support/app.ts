import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { loadRootEnvFile, parseServerEnv, type ServerEnv } from '@itp/config';
import type { PrismaClient } from '@itp/db';
import {
  BEARER_MODE_HEADER,
  type EmailJob,
  type ImageJobData,
  type PublishJobData,
  type RescanJobData,
  type ScanJobData,
} from '@itp/types';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { expect, inject } from 'vitest';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/app.setup';
import { PRISMA, REDIS } from '../../src/infra/infra.module';
import { FILE_JOBS_QUEUE, type FileJobs } from '../../src/apps/file-jobs';
import { totpCode, totpStep } from '../../src/auth/totp';
import { MAILER, type Mailer } from '../../src/mail/mail.module';

/** Records scan, publish and rescan jobs instead of queueing them: API tests play the worker's part. */
export class MemoryFileJobs implements FileJobs {
  readonly scans: ScanJobData[] = [];
  readonly publishes: PublishJobData[] = [];
  readonly rescans: RescanJobData[] = [];
  readonly images: ImageJobData[] = [];
  /** Set to make the next call fail, as when Redis is down. */
  failNext = false;
  private check() {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('queue unavailable');
    }
  }
  async scan(data: ScanJobData): Promise<void> {
    this.check();
    this.scans.push(data);
  }
  async publish(data: PublishJobData): Promise<void> {
    this.check();
    this.publishes.push(data);
  }
  async rescan(data: RescanJobData): Promise<void> {
    this.check();
    this.rescans.push(data);
  }
  async scanImage(data: ImageJobData): Promise<void> {
    this.check();
    this.images.push(data);
  }
}

/** Collects outgoing email instead of queueing it, so tests can follow the links. */
export class MemoryMailer implements Mailer {
  readonly sent: EmailJob[] = [];
  async send(job: EmailJob): Promise<void> {
    this.sent.push(job);
  }
  lastTo(to: string): EmailJob {
    const job = [...this.sent].reverse().find((j) => j.to === to);
    if (!job) throw new Error(`No email sent to ${to}`);
    return job;
  }
  tokenFor(to: string): string {
    const token = new URL(this.lastTo(to).params.link).searchParams.get('token');
    if (!token) throw new Error('No token in link');
    return token;
  }
}

export interface TestApp {
  app: INestApplication;
  http: ReturnType<typeof request>;
  env: ServerEnv;
  prisma: PrismaClient;
  redis: Redis;
  mailer: MemoryMailer;
  fileJobs: MemoryFileJobs;
  close(): Promise<void>;
}

/** `overrides` replaces configuration values for this app only, e.g. S3_PUBLIC_ENDPOINT. */
export async function createTestApp(overrides: Record<string, string> = {}): Promise<TestApp> {
  loadRootEnvFile();
  const env = parseServerEnv({
    ...process.env,
    APP_ENV: 'test',
    DATABASE_URL: inject('databaseUrl'),
    REDIS_URL: inject('redisUrl'),
    ...overrides,
  });
  const mailer = new MemoryMailer();
  const fileJobs = new MemoryFileJobs();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(env)] })
    .overrideProvider(MAILER)
    .useValue(mailer)
    .overrideProvider(FILE_JOBS_QUEUE)
    .useValue(fileJobs)
    .compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app, env);
  await app.init();
  const redis = app.get<Redis>(REDIS);
  return {
    app,
    http: request(app.getHttpServer()),
    env,
    prisma: app.get<PrismaClient>(PRISMA),
    redis,
    mailer,
    fileJobs,
    close: () => app.close(),
  };
}

let counter = 0;
/** Unique, valid email and username for this test run. */
export function uniqueUser(prefix = 'user') {
  counter += 1;
  const tag = `${prefix}${Date.now().toString(36)}${counter}`.toLowerCase().slice(0, 30);
  return { email: `${tag}@example.com`, username: tag, password: 'correct horse battery' };
}

/** Rate limits are tested on purpose in one place; elsewhere they are reset between calls. */
export async function resetRateLimits(redis: Redis): Promise<void> {
  const keys = await redis.keys('rl:*');
  if (keys.length > 0) await redis.del(...keys);
}

export interface Account {
  id: string;
  email: string;
  username: string;
  password: string;
  accessToken: string;
  refreshToken: string;
}

export function bearer(account: { accessToken: string }) {
  return { Authorization: `Bearer ${account.accessToken}` };
}

export async function login(t: TestApp, email: string, password: string): Promise<Account> {
  const res = await t.http
    .post('/api/v1/auth/login')
    .set(BEARER_MODE_HEADER, 'bearer')
    .send({ email, password });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await resetRateLimits(t.redis);
  return {
    id: res.body.user.id,
    email,
    username: res.body.user.username,
    password,
    accessToken: res.body.tokens.accessToken,
    refreshToken: res.body.tokens.refreshToken,
  };
}

/** Registers through the API; verifies the email through the emailed link unless told not to. */
export async function registerUser(
  t: TestApp,
  options: { verify?: boolean; prefix?: string } = {},
): Promise<Account> {
  const user = uniqueUser(options.prefix);
  const res = await t.http.post('/api/v1/auth/register').send(user);
  expect(res.status, JSON.stringify(res.body)).toBe(202);
  await resetRateLimits(t.redis);
  if (options.verify !== false) {
    const verified = await t.http
      .post('/api/v1/auth/verify-email')
      .send({ token: t.mailer.tokenFor(user.email) });
    expect(verified.status).toBe(200);
  }
  return login(t, user.email, user.password);
}

/** Turns on 2FA through the API; the session that enabled it counts as verified. */
export async function enableTwoFactor(t: TestApp, account: Account): Promise<void> {
  const setup = await t.http.post('/api/v1/auth/2fa/setup').set(bearer(account)).expect(200);
  await t.http
    .post('/api/v1/auth/2fa/enable')
    .set(bearer(account))
    .send({ code: totpCode(setup.body.secret, totpStep(Date.now())) })
    .expect(200);
}

/** Fills the profile and takes the Developer role through the API. */
export async function makeDeveloper(
  t: TestApp,
  account: Account,
  githubUrl: string | null = 'https://github.com/octo-dev',
): Promise<void> {
  await t.http
    .patch('/api/v1/me')
    .set(bearer(account))
    .send({ displayName: 'Бат', bio: 'Backend хөгжүүлэгч', skills: ['TypeScript'], githubUrl })
    .expect(200);
  await t.http.post('/api/v1/me/developer').set(bearer(account)).expect(200);
}
