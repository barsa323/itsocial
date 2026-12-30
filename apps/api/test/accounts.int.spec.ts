/**
 * Profiles, the Developer role, follows, role management and the audit log, against real
 * PostgreSQL and Redis. Run with `pnpm test:integration` after `pnpm infra:up`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  type Account,
  bearer,
  createTestApp,
  enableTwoFactor as enableTwoFactorFor,
  makeDeveloper as makeDeveloperFor,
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
});

const enableTwoFactor = (account: Account) => enableTwoFactorFor(t, account);

/** What the admin:grant server command does for the first platform admin. */
async function makePlatformAdmin(account: Account): Promise<void> {
  await t.prisma.userRole.create({
    data: { userId: account.id, role: 'platform_admin', grantedById: null },
  });
}

const makeDeveloper = (account: Account, githubUrl?: string | null) =>
  makeDeveloperFor(t, account, githubUrl);

describe('profiles', () => {
  it('edits only the caller’s own profile: ids and other fields in the body are refused', async () => {
    const alice = await registerUser(t, { prefix: 'alice' });
    const bob = await registerUser(t, { prefix: 'bob' });

    const smuggled = await t.http
      .patch('/api/v1/me')
      .set(bearer(alice))
      .send({ id: bob.id, userId: bob.id, bio: 'hacked' });
    expect(smuggled.status).toBe(400);
    expect(smuggled.body.code).toBe('VALIDATION_FAILED');

    const roles = await t.http
      .patch('/api/v1/me')
      .set(bearer(alice))
      .send({ roles: ['platform_admin'] });
    expect(roles.status).toBe(400);

    await t.http
      .patch('/api/v1/me')
      .set(bearer(alice))
      .send({ bio: 'Alice-ийн тухай' })
      .expect(200);
    const bobProfile = await t.http.get(`/api/v1/users/${bob.username}`).expect(200);
    expect(bobProfile.body.bio).toBe('');

    // There is no route that writes someone else's profile.
    expect(
      (await t.http.patch(`/api/v1/users/${bob.username}`).set(bearer(alice)).send({ bio: 'x' }))
        .status,
    ).toBe(404);
  });

  it('validates the GitHub link and cleans up skills', async () => {
    const account = await registerUser(t);
    const bad = await t.http
      .patch('/api/v1/me')
      .set(bearer(account))
      .send({ githubUrl: 'https://evil.example/github.com/x' });
    expect(bad.status).toBe(400);
    const res = await t.http
      .patch('/api/v1/me')
      .set(bearer(account))
      .send({ skills: [' React ', 'react', 'Go'], githubUrl: 'https://github.com/octo-dev' })
      .expect(200);
    expect(res.body.profile.skills).toEqual(['React', 'Go']);
    expect(res.body.profile.githubUrl).toBe('https://github.com/octo-dev');
  });

  it('shows public profiles without private fields, and hides suspended accounts', async () => {
    const account = await registerUser(t);
    const res = await t.http.get(`/api/v1/users/${account.username.toUpperCase()}`).expect(200);
    expect(res.body.username).toBe(account.username);
    expect(res.body).not.toHaveProperty('email');
    expect(res.body).not.toHaveProperty('passwordHash');
    await t.prisma.user.update({ where: { id: account.id }, data: { status: 'suspended' } });
    const hidden = await t.http.get(`/api/v1/users/${account.username}`);
    expect(hidden.status).toBe(404);
    expect(hidden.body.code).toBe('USER_NOT_FOUND');
  });
});

describe('the Developer role', () => {
  it('requires a name, a bio and at least one skill', async () => {
    const account = await registerUser(t);
    const refused = await t.http.post('/api/v1/me/developer').set(bearer(account));
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('DEVELOPER_REQUIREMENTS_NOT_MET');
    expect(refused.body.details.missing).toEqual(expect.arrayContaining(['bio', 'skills']));

    await makeDeveloper(account);
    const me = await t.http.get('/api/v1/me').set(bearer(account)).expect(200);
    expect(me.body.roles).toContain('developer');
    const profile = await t.http.get(`/api/v1/users/${account.username}`).expect(200);
    expect(profile.body).toMatchObject({ developer: true, verifiedDeveloper: false });
  });
});

describe('follows', () => {
  it('follows and unfollows users, idempotently, but never yourself', async () => {
    const fan = await registerUser(t);
    const star = await registerUser(t);
    const path = `/api/v1/follows/user/${star.id}`;
    await t.http.put(path).set(bearer(fan)).expect(204);
    await t.http.put(path).set(bearer(fan)).expect(204);
    expect((await t.http.get(path).set(bearer(fan)).expect(200)).body).toEqual({ following: true });
    expect((await t.http.get(`/api/v1/users/${star.username}`)).body.followerCount).toBe(1);

    await t.http.delete(path).set(bearer(fan)).expect(204);
    expect((await t.http.get(path).set(bearer(fan))).body).toEqual({ following: false });

    const self = await t.http.put(`/api/v1/follows/user/${fan.id}`).set(bearer(fan));
    expect(self.status).toBe(400);
    expect(self.body.code).toBe('CANNOT_FOLLOW_SELF');
    expect((await t.http.put(`/api/v1/follows/tag/${star.id}`).set(bearer(fan))).status).toBe(404);
    expect((await t.http.put('/api/v1/follows/user/not-a-uuid').set(bearer(fan))).status).toBe(400);
  });
});

describe('role management', () => {
  it('refuses members, developers and admins without a two-factor session', async () => {
    const member = await registerUser(t);
    const target = await registerUser(t);
    const body = { role: 'verified_developer', reason: 'Шалгалт' };
    const asMember = await t.http
      .post(`/api/v1/admin/users/${target.id}/roles`)
      .set(bearer(member))
      .send(body);
    expect(asMember.status).toBe(403);
    expect(asMember.body.code).toBe('FORBIDDEN');

    const anonymous = await t.http.post(`/api/v1/admin/users/${target.id}/roles`).send(body);
    expect(anonymous.status).toBe(401);

    const admin = await registerUser(t, { prefix: 'adm' });
    await makePlatformAdmin(admin);
    const noMfa = await t.http
      .post(`/api/v1/admin/users/${target.id}/roles`)
      .set(bearer(admin))
      .send(body);
    expect(noMfa.status).toBe(403);
    expect(noMfa.body.code).toBe('TWO_FACTOR_SETUP_REQUIRED');
  });

  it('lets a platform admin appoint a moderator, who can then award the badge, with every change audited', async () => {
    const admin = await registerUser(t, { prefix: 'adm' });
    await makePlatformAdmin(admin);
    await enableTwoFactor(admin);

    const mod = await registerUser(t, { prefix: 'mod' });
    const granted = await t.http
      .post(`/api/v1/admin/users/${mod.id}/roles`)
      .set(bearer(admin))
      .send({ role: 'moderator', reason: 'Шинэ модератор' })
      .expect(200);
    expect(granted.body).toEqual({ changed: true });
    const repeat = await t.http
      .post(`/api/v1/admin/users/${mod.id}/roles`)
      .set(bearer(admin))
      .send({ role: 'moderator', reason: 'Давтан' })
      .expect(200);
    expect(repeat.body).toEqual({ changed: false });

    await enableTwoFactor(mod);
    const dev = await registerUser(t, { prefix: 'dev' });

    // Requirements first: Developer role and a GitHub link.
    const early = await t.http
      .post(`/api/v1/admin/users/${dev.id}/roles`)
      .set(bearer(mod))
      .send({ role: 'verified_developer', reason: 'GitHub шалгасан' });
    expect(early.status).toBe(422);
    expect(early.body.details.missing).toEqual(['developer', 'githubUrl']);

    await makeDeveloper(dev);
    await t.http
      .post(`/api/v1/admin/users/${dev.id}/roles`)
      .set(bearer(mod))
      .send({ role: 'verified_developer', reason: 'GitHub шалгасан' })
      .expect(200);
    expect((await t.http.get(`/api/v1/users/${dev.username}`)).body.verifiedDeveloper).toBe(true);

    // A moderator cannot hand out moderator or admin roles.
    const escalate = await t.http
      .post(`/api/v1/admin/users/${dev.id}/roles`)
      .set(bearer(mod))
      .send({ role: 'moderator', reason: 'Би өөрөө' });
    expect(escalate.status).toBe(403);
    expect(escalate.body.code).toBe('ROLE_NOT_GRANTABLE');

    await t.http
      .post(`/api/v1/admin/users/${dev.id}/roles/revoke`)
      .set(bearer(mod))
      .send({ role: 'verified_developer', reason: 'Буруу олгосон' })
      .expect(200);

    const logs = await t.prisma.auditLog.findMany({
      where: { targetId: { in: [mod.id, dev.id] } },
      orderBy: { createdAt: 'asc' },
    });
    expect(logs.map((l) => [l.action, l.actorId, l.reason])).toEqual([
      ['role.grant.moderator', admin.id, 'Шинэ модератор'],
      ['role.grant.verified_developer', mod.id, 'GitHub шалгасан'],
      ['role.revoke.verified_developer', mod.id, 'Буруу олгосон'],
    ]);
    const grant = await t.prisma.userRole.findUniqueOrThrow({
      where: { userId_role: { userId: mod.id, role: 'moderator' } },
    });
    expect(grant.grantedById).toBe(admin.id);
  });

  it('never removes the last platform admin', async () => {
    await t.prisma.userRole.deleteMany({ where: { role: 'platform_admin' } });
    const admin = await registerUser(t, { prefix: 'adm' });
    await makePlatformAdmin(admin);
    await enableTwoFactor(admin);
    const res = await t.http
      .post(`/api/v1/admin/users/${admin.id}/roles/revoke`)
      .set(bearer(admin))
      .send({ role: 'platform_admin', reason: 'Туршилт' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('LAST_PLATFORM_ADMIN');
  });
});

describe('audit_logs', () => {
  it('cannot be changed or deleted, even with direct database access', async () => {
    const account = await registerUser(t);
    await t.prisma.auditLog.create({
      data: { actorId: account.id, action: 'test.event', targetType: 'user', targetId: account.id },
    });
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE audit_logs SET reason = 'changed' WHERE action = 'test.event'`,
      ),
    ).rejects.toThrow(/append-only/);
    await expect(
      t.prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE action = 'test.event'`),
    ).rejects.toThrow(/append-only/);
    await expect(t.prisma.$executeRawUnsafe('TRUNCATE audit_logs')).rejects.toThrow(/append-only/);
    expect(await t.prisma.auditLog.count({ where: { action: 'test.event' } })).toBe(1);
  });
});

describe('health details', () => {
  it('are hidden outside the local environment unless a platform admin with 2FA asks', async () => {
    const member = await registerUser(t);
    expect((await t.http.get('/api/v1/health/details').set(bearer(member))).status).toBe(404);
    const admin = await registerUser(t, { prefix: 'adm' });
    await makePlatformAdmin(admin);
    expect((await t.http.get('/api/v1/health/details').set(bearer(admin))).status).toBe(404);
    await enableTwoFactor(admin);
    const res = await t.http.get('/api/v1/health/details').set(bearer(admin));
    expect([200, 503]).toContain(res.status);
    expect(res.body.checks).toHaveLength(4);
  });
});
