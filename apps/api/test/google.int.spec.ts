/**
 * "Continue with Google" (DECISIONS.md, G1–G8) against real PostgreSQL and Redis and a stand-in for
 * Google that checks the client, PKCE and the redirect address, and signs its answers.
 */
import { AUTH_COOKIES } from '@itp/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptSecret } from '../src/auth/crypto.util';
import { totpCode, totpStep } from '../src/auth/totp';
import {
  bearer,
  createTestApp,
  enableTwoFactor,
  login,
  registerUser,
  resetRateLimits,
  type TestApp,
  uniqueUser,
} from './support/app';
import { type FakeAccount, type FakeGoogle, startFakeGoogle } from './support/fake-google';

const CLIENT = { clientId: 'test-client', clientSecret: 'test-secret' };
let google: FakeGoogle;
let t: TestApp;

beforeAll(async () => {
  google = await startFakeGoogle(CLIENT);
  t = await createTestApp({
    GOOGLE_CLIENT_ID: CLIENT.clientId,
    GOOGLE_CLIENT_SECRET: CLIENT.clientSecret,
    GOOGLE_TEST_SERVER_URL: google.url,
  });
});
afterAll(async () => {
  await t.close();
  await google.close();
});
beforeEach(async () => {
  await resetRateLimits(t.redis);
});

type Res = { headers: Record<string, unknown>; status: number };
/** Cookies a response leaves in the browser (cleared ones removed), as a Cookie header. */
function cookies(...responses: Res[]): string {
  const jar = new Map<string, string>();
  for (const res of responses) {
    for (const line of (res.headers['set-cookie'] as string[] | undefined) ?? []) {
      const [pair] = line.split(';');
      const [name, value] = [
        pair!.slice(0, pair!.indexOf('=')),
        pair!.slice(pair!.indexOf('=') + 1),
      ];
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
  }
  return [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
}
const location = (res: Res) => String(res.headers.location);
const errorOf = (res: Res) => new URL(location(res)).searchParams.get('error');

const start = (next?: string) =>
  t.http.get('/api/v1/auth/google/start').query(next === undefined ? {} : { next });

function follow(url: string, cookie: string) {
  const { pathname, search } = new URL(url);
  return t.http.get(pathname + search).set('Cookie', cookie);
}

/** The whole trip to Google and back. */
async function viaGoogle(account: FakeAccount, next?: string) {
  const begun = await start(next);
  expect(begun.status).toBe(303);
  const back = await follow(google.approve(location(begun), account), cookies(begun));
  expect(back.status).toBe(303);
  return back;
}

const complete = (back: Res, username: string) =>
  t.http.post('/api/v1/auth/google/complete').set('Cookie', cookies(back)).send({ username });

let n = 0;
const gmail = () => `person${Date.now().toString(36)}${(n += 1)}@gmail.com`;

async function signUp(email = gmail()) {
  const { username } = uniqueUser('goog');
  const res = await complete(await viaGoogle({ email }), username);
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  await resetRateLimits(t.redis);
  return { id: res.body.user.id as string, email, username, cookie: cookies(res) };
}

describe('a new member', () => {
  it('chooses only a username and is signed in as a verified member', async () => {
    const email = gmail();
    const back = await viaGoogle({ email }, '/questions?tag=go');
    expect(location(back)).toBe(
      `${t.env.WEB_ORIGIN}/google?next=${encodeURIComponent('/questions?tag=go')}`,
    );
    // Nothing is stored in the database before the person has decided.
    expect(await t.prisma.user.findUnique({ where: { email } })).toBeNull();

    const pending = await t.http.get('/api/v1/auth/google/pending').set('Cookie', cookies(back));
    expect(pending.body).toEqual({ status: 'choose_username', email });

    const { username } = uniqueUser('goog');
    const sent = t.mailer.sent.length;
    const done = await complete(back, username);
    expect(done.status).toBe(200);
    expect(done.body.user).toMatchObject({ email, username, emailVerified: true, isMember: true });
    expect(done.body.tokens).toBeUndefined();
    expect(t.mailer.sent.length).toBe(sent);
    const me = await t.http.get('/api/v1/me').set('Cookie', cookies(done));
    expect(me.body.username).toBe(username);

    const row = await t.prisma.user.findUniqueOrThrow({
      where: { email },
      include: { identities: true, profile: true },
    });
    expect(row.passwordHash).toBeNull();
    expect(row.profile?.displayName).toBe(username);
    expect(row.identities).toHaveLength(1);
    expect(Object.keys(row.identities[0]!).sort()).toEqual(
      ['createdAt', 'id', 'provider', 'subject', 'userId'].sort(),
    );
    // The sign-up token works once.
    expect((await complete(back, uniqueUser('goog').username)).body.code).toBe('GOOGLE_EXPIRED');
  });

  it('is told about a taken or reserved username and can try again', async () => {
    const other = await registerUser(t);
    const back = await viaGoogle({ email: gmail() });
    expect((await complete(back, other.username)).body.code).toBe('USERNAME_TAKEN');
    expect((await complete(back, 'admin')).body.code).toBe('USERNAME_RESERVED');
    expect((await complete(back, 'No Spaces')).status).toBe(400);
    expect((await complete(back, uniqueUser('goog').username)).status).toBe(200);
  });

  it('makes one account when the form is sent twice at once', async () => {
    const email = gmail();
    const back = await viaGoogle({ email });
    const results = await Promise.all([
      complete(back, uniqueUser('goog').username),
      complete(back, uniqueUser('goog').username),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await t.prisma.user.count({ where: { email } })).toBe(1);
  });

  it('has no password that works until they set one by email', async () => {
    const member = await signUp();
    for (const password of ['dummy-password-for-timing', 'correct horse battery']) {
      const res = await t.http.post('/api/v1/auth/login').send({ email: member.email, password });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    }
    await t.http.post('/api/v1/auth/forgot-password').send({ email: member.email }).expect(202);
    const token = t.mailer.tokenFor(member.email);
    await t.http
      .post('/api/v1/auth/reset-password')
      .send({ token, password: 'my own new password' })
      .expect(204);
    await login(t, member.email, 'my own new password');
    // Google still works as well.
    expect(cookies(await viaGoogle({ email: member.email }))).toContain(AUTH_COOKIES.access);
  });
});

describe('a member who comes back', () => {
  it('goes straight to the page they wanted, also after their Google email changed', async () => {
    const email = gmail();
    const sub = `sub-${email}`;
    const { username } = uniqueUser('goog');
    expect((await complete(await viaGoogle({ email, sub }), username)).status).toBe(200);
    const back = await viaGoogle({ email: 'renamed@elsewhere.example', sub }, '/settings');
    expect(location(back)).toBe(`${t.env.WEB_ORIGIN}/settings`);
    const me = await t.http.get('/api/v1/me').set('Cookie', cookies(back));
    expect(me.body).toMatchObject({ username, email });
  });

  it('is refused when suspended', async () => {
    const member = await signUp();
    await t.prisma.user.update({ where: { id: member.id }, data: { status: 'suspended' } });
    const back = await viaGoogle({ email: member.email });
    expect(errorOf(back)).toBe('ACCOUNT_SUSPENDED');
    expect(cookies(back)).not.toContain(AUTH_COOKIES.access);
  });

  it('still needs the two-factor code', async () => {
    const email = gmail();
    const user = { ...uniqueUser(), email };
    await t.http.post('/api/v1/auth/register').send(user).expect(202);
    await t.http
      .post('/api/v1/auth/verify-email')
      .send({ token: t.mailer.tokenFor(email) })
      .expect(200);
    const account = await login(t, email, user.password);
    await enableTwoFactor(t, account);

    const back = await viaGoogle({ email });
    expect(location(back)).toContain('/google?next=');
    expect(cookies(back)).not.toContain(AUTH_COOKIES.access);
    const pending = await t.http.get('/api/v1/auth/google/pending').set('Cookie', cookies(back));
    expect(pending.body.status).toBe('two_factor_required');
    // The two-factor step cannot be turned into a sign-up.
    expect((await complete(back, uniqueUser().username)).status).toBe(404);
    const { challengeToken } = pending.body as { challengeToken: string };
    const wrong = await t.http
      .post('/api/v1/auth/2fa/login')
      .send({ challengeToken, code: '000000' });
    expect(wrong.status).toBe(401);
    // The code that turned 2FA on is used up; the test clears that instead of waiting 30 seconds.
    await t.prisma.twoFactorSecret.update({
      where: { userId: account.id },
      data: { lastUsedStep: null },
    });
    const row = await t.prisma.twoFactorSecret.findUniqueOrThrow({ where: { userId: account.id } });
    const secret = decryptSecret(row.secretEncrypted, t.env.TWO_FACTOR_ENCRYPTION_KEY);
    const right = await t.http
      .post('/api/v1/auth/2fa/login')
      .send({ challengeToken, code: totpCode(secret, totpStep(Date.now())) });
    expect(right.status).toBe(200);
    expect(right.body.user).toMatchObject({ email, sessionMfa: true });
  });
});

describe('an account that already has the email', () => {
  it('is linked, and its password and sessions keep working', async () => {
    const user = { ...uniqueUser(), email: gmail() };
    await t.http.post('/api/v1/auth/register').send(user).expect(202);
    await t.http
      .post('/api/v1/auth/verify-email')
      .send({ token: t.mailer.tokenFor(user.email) })
      .expect(200);
    const account = await login(t, user.email, user.password);
    // Google writes the address as the person typed it.
    const back = await viaGoogle({ email: user.email.toUpperCase() });
    const me = await t.http.get('/api/v1/me').set('Cookie', cookies(back));
    expect(me.body.id).toBe(account.id);
    await t.http.get('/api/v1/me').set(bearer(account)).expect(200);
    await login(t, user.email, user.password);
  });

  it('is taken over by the mailbox owner when someone else had registered it unverified', async () => {
    const email = gmail();
    const squatter = { ...uniqueUser(), email };
    await t.http.post('/api/v1/auth/register').send(squatter).expect(202);
    const link = t.mailer.tokenFor(email);
    const theirs = await login(t, email, squatter.password);
    await enableTwoFactor(t, theirs);

    const back = await viaGoogle({ email });
    const me = await t.http.get('/api/v1/me').set('Cookie', cookies(back));
    expect(me.body).toMatchObject({ id: theirs.id, emailVerified: true, twoFactorEnabled: false });
    // Every way back in the squatter had is closed.
    await t.http.get('/api/v1/me').set(bearer(theirs)).expect(401);
    await t.http
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: theirs.refreshToken })
      .expect(401);
    await t.http
      .post('/api/v1/auth/login')
      .send({ email, password: squatter.password })
      .expect(401);
    await t.http.post('/api/v1/auth/verify-email').send({ token: link }).expect(400);
  });

  it('is not given to a second Google account', async () => {
    const member = await signUp();
    const back = await viaGoogle({ email: member.email, sub: 'someone-else' });
    expect(errorOf(back)).toBe('GOOGLE_ALREADY_LINKED');
  });

  it('is linked once when the browser comes back twice at the same moment', async () => {
    const account = await registerUser(t);
    const claims = { hd: 'example.com' };
    const both = await Promise.all([
      viaGoogle({ email: account.email, claims }),
      viaGoogle({ email: account.email, claims }),
    ]);
    for (const back of both) expect(cookies(back)).toContain(AUTH_COOKIES.access);
    expect(await t.prisma.externalIdentity.count({ where: { userId: account.id } })).toBe(1);
  });
});

describe('what is refused', () => {
  it('addresses whose mailbox Google does not run', async () => {
    const account = await registerUser(t);
    const outside = await viaGoogle({ email: account.email });
    expect(errorOf(outside)).toBe('GOOGLE_EMAIL_NOT_SUPPORTED');
    const unverified = await viaGoogle({ email: gmail(), claims: { email_verified: false } });
    expect(errorOf(unverified)).toBe('GOOGLE_EMAIL_NOT_SUPPORTED');
    const lookalike = await viaGoogle({ email: 'x@notgmail.com' });
    expect(errorOf(lookalike)).toBe('GOOGLE_EMAIL_NOT_SUPPORTED');
  });

  it('ID tokens for another attempt, client or issuer, and expired ones', async () => {
    const hourAgo = Math.floor(Date.now() / 1000) - 3600;
    for (const claims of [
      { nonce: 'other' },
      { aud: 'other-client' },
      { iss: 'https://accounts.google.com' },
      { exp: hourAgo },
    ]) {
      const back = await viaGoogle({ email: gmail(), claims });
      expect(errorOf(back), JSON.stringify(claims)).toBe('GOOGLE_SIGN_IN_FAILED');
      expect(cookies(back)).toBe('');
    }
  });

  it('an answer brought to another browser, or used twice', async () => {
    const begun = await start();
    const url = google.approve(location(begun), { email: gmail() });
    // Someone else's browser: no cookie, or the cookie of another attempt.
    expect(errorOf(await follow(url, ''))).toBe('GOOGLE_EXPIRED');
    expect(errorOf(await follow(url, cookies(await start())))).toBe('GOOGLE_EXPIRED');
    expect(location(await follow(url, cookies(begun)))).toContain('/google?next=');
    expect(errorOf(await follow(url, cookies(begun)))).toBe('GOOGLE_EXPIRED');
  });

  it('sending people to another site afterwards', async () => {
    const member = await signUp();
    for (const next of [
      'https://evil.example',
      '//evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      '/.//evil.example',
    ]) {
      const back = await viaGoogle({ email: member.email }, next);
      expect(location(back), next).toBe(`${t.env.WEB_ORIGIN}/`);
    }
  });

  it('cancelling quietly, and too many tries with a message', async () => {
    const begun = await start();
    const state = new URL(location(begun)).searchParams.get('state')!;
    const cancelled = await t.http
      .get('/api/v1/auth/google/callback')
      .query({ error: 'access_denied', state })
      .set('Cookie', cookies(begun));
    expect(location(cancelled)).toBe(`${t.env.WEB_ORIGIN}/login`);

    for (let i = 0; i < 29; i += 1) expect(errorOf(await start())).toBeNull();
    expect(errorOf(await start())).toBe('RATE_LIMITED');
  });

  it('the secret in the cookie is out of reach of scripts and of the address', async () => {
    const begun = await start();
    const line = (begun.headers['set-cookie'] as unknown as string[])[0]!;
    expect(line).toMatch(/HttpOnly/i);
    expect(line).toMatch(/SameSite=Lax/i);
    expect(line).toContain('Path=/api/v1/auth/google');
    const secret = line.slice(line.indexOf('=') + 1, line.indexOf(';'));
    expect(location(begun)).not.toContain(secret);
    expect(location(begun)).not.toContain(CLIENT.clientSecret);
  });
});

it('answers with a message when Google is not set up', async () => {
  const plain = await createTestApp({ GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' });
  try {
    const res = await plain.http.get('/api/v1/auth/google/start');
    expect(errorOf(res)).toBe('GOOGLE_NOT_AVAILABLE');
  } finally {
    await plain.close();
  }
});
