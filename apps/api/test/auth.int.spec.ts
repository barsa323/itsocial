/**
 * Accounts, sessions and two-factor authentication against real PostgreSQL and Redis.
 * Run with `pnpm test:integration` after `pnpm infra:up`.
 */
import { AUTH_COOKIES, BEARER_MODE_HEADER } from '@itp/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { totpCode, totpStep } from '../src/auth/totp';
import {
  bearer,
  createTestApp,
  login,
  registerUser,
  resetRateLimits,
  type TestApp,
  uniqueUser,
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
});

describe('registration and email verification', () => {
  it('stores only an Argon2id hash and a hashed verification token', async () => {
    const user = uniqueUser();
    await t.http.post('/api/v1/auth/register').send(user).expect(202);
    const row = await t.prisma.user.findUniqueOrThrow({
      where: { email: user.email },
      include: { verificationTokens: true },
    });
    expect(row.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row.passwordHash).not.toContain(user.password);
    const token = t.mailer.tokenFor(user.email);
    expect(row.verificationTokens).toHaveLength(1);
    expect(row.verificationTokens[0]?.tokenHash).not.toBe(token);
    expect(row.verificationTokens[0]?.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('answers the same for an email that is already registered and warns its owner', async () => {
    const account = await registerUser(t);
    const before = t.mailer.sent.length;
    const res = await t.http.post('/api/v1/auth/register').send({
      email: account.email,
      username: `${account.username}x`.slice(0, 30),
      password: 'another password 1',
    });
    expect(res.status).toBe(202);
    expect(t.mailer.sent.length).toBe(before + 1);
    expect(t.mailer.lastTo(account.email).template).toBe('already_registered');
  });

  it('refuses a taken or reserved username and unknown fields', async () => {
    const account = await registerUser(t);
    const taken = await t.http
      .post('/api/v1/auth/register')
      .send({ ...uniqueUser(), username: account.username });
    expect(taken.status).toBe(409);
    expect(taken.body.code).toBe('USERNAME_TAKEN');

    const reserved = await t.http
      .post('/api/v1/auth/register')
      .send({ ...uniqueUser(), username: 'admin' });
    expect(reserved.body.code).toBe('USERNAME_RESERVED');

    const extra = await t.http
      .post('/api/v1/auth/register')
      .send({ ...uniqueUser(), role: 'platform_admin' });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('uses a verification link once only', async () => {
    const user = uniqueUser();
    await t.http.post('/api/v1/auth/register').send(user).expect(202);
    const token = t.mailer.tokenFor(user.email);
    await t.http.post('/api/v1/auth/verify-email').send({ token }).expect(200);
    const again = await t.http.post('/api/v1/auth/verify-email').send({ token });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('TOKEN_INVALID');
  });
});

describe('an unverified user', () => {
  it('can sign in and read their account but cannot publish anything', async () => {
    const account = await registerUser(t, { verify: false });
    const me = await t.http.get('/api/v1/me').set(bearer(account)).expect(200);
    expect(me.body).toMatchObject({ emailVerified: false, isMember: false });

    for (const [method, path] of [
      ['patch', '/api/v1/me'],
      ['post', '/api/v1/me/developer'],
    ] as const) {
      const res = await t.http[method](path).set(bearer(account)).send({ bio: 'Сайн уу' });
      expect(res.status, path).toBe(403);
      expect(res.body.code, path).toBe('EMAIL_NOT_VERIFIED');
    }
    const other = await registerUser(t);
    const follow = await t.http.put(`/api/v1/follows/user/${other.id}`).set(bearer(account));
    expect(follow.body.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('becomes a member after following the emailed link', async () => {
    const account = await registerUser(t, { verify: false });
    await t.http.post('/api/v1/auth/resend-verification').set(bearer(account)).expect(202);
    await t.http
      .post('/api/v1/auth/verify-email')
      .send({ token: t.mailer.tokenFor(account.email) })
      .expect(200);
    const res = await t.http.patch('/api/v1/me').set(bearer(account)).send({ bio: 'Сайн уу' });
    expect(res.status).toBe(200);
    expect(res.body.isMember).toBe(true);
  });
});

describe('login and sessions', () => {
  it('gives the same error for a wrong password and an unknown email', async () => {
    const account = await registerUser(t);
    const wrong = await t.http
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: 'wrong password!' });
    const unknown = await t.http
      .post('/api/v1/auth/login')
      .send({ email: 'nobody-here@example.com', password: 'wrong password!' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('sets httpOnly cookies for browsers, with the refresh cookie limited to /api/v1/auth', async () => {
    const account = await registerUser(t);
    const res = await t.http
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: account.password })
      .expect(200);
    expect(res.body.tokens).toBeUndefined();
    const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
    const access = cookies.find((c) => c.startsWith(`${AUTH_COOKIES.access}=`));
    const refresh = cookies.find((c) => c.startsWith(`${AUTH_COOKIES.refresh}=`));
    expect(access).toMatch(/HttpOnly/);
    expect(access).toMatch(/SameSite=Lax/);
    expect(access).toMatch(/Path=\/;/);
    expect(refresh).toMatch(/Path=\/api\/v1\/auth/);
    expect(refresh).toMatch(/HttpOnly/);

    const me = await t.http.get('/api/v1/me').set('Cookie', access!.split(';')[0]!);
    expect(me.status).toBe(200);
    expect(me.body.username).toBe(account.username);
  });

  it('refuses state changes from another site (Origin check)', async () => {
    const account = await registerUser(t);
    const res = await t.http
      .patch('/api/v1/me')
      .set(bearer(account))
      .set('Origin', 'https://evil.example')
      .send({ bio: 'x' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ORIGIN_NOT_ALLOWED');
    const ok = await t.http
      .patch('/api/v1/me')
      .set(bearer(account))
      .set('Origin', t.env.WEB_ORIGIN)
      .send({ bio: 'x' });
    expect(ok.status).toBe(200);
  });

  it('rotates the refresh token: the old one stops working', async () => {
    const account = await registerUser(t);
    const first = await t.http
      .post('/api/v1/auth/refresh')
      .set(BEARER_MODE_HEADER, 'bearer')
      .send({ refreshToken: account.refreshToken })
      .expect(200);
    expect(first.body.tokens.refreshToken).not.toBe(account.refreshToken);
    const replay = await t.http
      .post('/api/v1/auth/refresh')
      .set(BEARER_MODE_HEADER, 'bearer')
      .send({ refreshToken: account.refreshToken });
    expect(replay.status).toBe(401);
  });

  it('logout ends the session for both tokens', async () => {
    const account = await registerUser(t);
    await t.http
      .post('/api/v1/auth/logout')
      .set(bearer(account))
      .send({ refreshToken: account.refreshToken })
      .expect(204);
    expect((await t.http.get('/api/v1/me').set(bearer(account))).status).toBe(401);
    const refresh = await t.http
      .post('/api/v1/auth/refresh')
      .set(BEARER_MODE_HEADER, 'bearer')
      .send({ refreshToken: account.refreshToken });
    expect(refresh.status).toBe(401);
  });

  it('blocks a suspended account immediately, even with a valid token', async () => {
    const account = await registerUser(t);
    await t.prisma.user.update({ where: { id: account.id }, data: { status: 'suspended' } });
    const me = await t.http.get('/api/v1/me').set(bearer(account));
    expect(me.status).toBe(403);
    expect(me.body.code).toBe('ACCOUNT_SUSPENDED');
    const again = await t.http
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: account.password });
    expect(again.body.code).toBe('ACCOUNT_SUSPENDED');
  });
});

describe('password reset', () => {
  it('changes the password, signs out every session and answers the same for unknown emails', async () => {
    const account = await registerUser(t);
    await t.http
      .post('/api/v1/auth/forgot-password')
      .send({ email: 'nobody-here@example.com' })
      .expect(202);
    await t.http.post('/api/v1/auth/forgot-password').send({ email: account.email }).expect(202);
    const token = t.mailer.tokenFor(account.email);
    expect(t.mailer.lastTo(account.email).template).toBe('reset_password');

    await t.http
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'brand new password 2' })
      .expect(204);
    expect((await t.http.get('/api/v1/me').set(bearer(account))).status).toBe(401);
    const old = await t.http
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: account.password });
    expect(old.status).toBe(401);
    await login(t, account.email, 'brand new password 2');
    const reuse = await t.http
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'third password 333' });
    expect(reuse.body.code).toBe('TOKEN_INVALID');
  });
});

describe('rate limits', () => {
  it('stops the sixth registration from one address within an hour', async () => {
    for (let i = 0; i < 5; i += 1) {
      await t.http.post('/api/v1/auth/register').send(uniqueUser('rl')).expect(202);
    }
    const res = await t.http.post('/api/v1/auth/register').send(uniqueUser('rl'));
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('RATE_LIMITED');
    expect(res.body.details.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('stops repeated password guesses against one email', async () => {
    const account = await registerUser(t);
    const statuses: number[] = [];
    for (let i = 0; i < 11; i += 1) {
      const res = await t.http
        .post('/api/v1/auth/login')
        .send({ email: account.email, password: 'wrong password!' });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe('two-factor authentication', () => {
  it('asks for a code at login after setup, and accepts each recovery code once', async () => {
    const account = await registerUser(t);
    const setup = await t.http.post('/api/v1/auth/2fa/setup').set(bearer(account)).expect(200);
    const secret: string = setup.body.secret;
    const stored = await t.prisma.twoFactorSecret.findUniqueOrThrow({
      where: { userId: account.id },
    });
    expect(stored.secretEncrypted).not.toContain(secret);

    const wrong = await t.http
      .post('/api/v1/auth/2fa/enable')
      .set(bearer(account))
      .send({ code: '000000' });
    expect(wrong.body.code).toBe('TWO_FACTOR_INVALID');
    const now = totpStep(Date.now());
    const enabled = await t.http
      .post('/api/v1/auth/2fa/enable')
      .set(bearer(account))
      .send({ code: totpCode(secret, now) })
      .expect(200);
    const recoveryCodes: string[] = enabled.body.recoveryCodes;
    expect(recoveryCodes).toHaveLength(10);
    expect(enabled.body.user.sessionMfa).toBe(true);
    const storedCodes = await t.prisma.recoveryCode.findMany({ where: { userId: account.id } });
    expect(storedCodes.map((c) => c.codeHash)).not.toContain(recoveryCodes[0]);

    const first = await t.http
      .post('/api/v1/auth/login')
      .set(BEARER_MODE_HEADER, 'bearer')
      .send({ email: account.email, password: account.password })
      .expect(200);
    expect(first.body).toEqual({
      status: 'two_factor_required',
      challengeToken: expect.any(String),
    });

    // The code already used to enable 2FA cannot be replayed.
    const replay = await t.http
      .post('/api/v1/auth/2fa/login')
      .send({ challengeToken: first.body.challengeToken, code: totpCode(secret, now) });
    expect(replay.body.code).toBe('TWO_FACTOR_INVALID');

    const done = await t.http
      .post('/api/v1/auth/2fa/login')
      .set(BEARER_MODE_HEADER, 'bearer')
      .send({ challengeToken: first.body.challengeToken, code: totpCode(secret, now + 1) })
      .expect(200);
    expect(done.body.user.sessionMfa).toBe(true);
    const challengeAgain = await t.http
      .post('/api/v1/auth/2fa/login')
      .send({ challengeToken: first.body.challengeToken, code: recoveryCodes[0] });
    expect(challengeAgain.body.code).toBe('TOKEN_INVALID');

    await resetRateLimits(t.redis);
    const second = await t.http
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: account.password });
    await t.http
      .post('/api/v1/auth/2fa/login')
      .send({ challengeToken: second.body.challengeToken, code: recoveryCodes[0] })
      .expect(200);
    const third = await t.http
      .post('/api/v1/auth/login')
      .send({ email: account.email, password: account.password });
    const reused = await t.http
      .post('/api/v1/auth/2fa/login')
      .send({ challengeToken: third.body.challengeToken, code: recoveryCodes[0] });
    expect(reused.body.code).toBe('TWO_FACTOR_INVALID');
  });
});
