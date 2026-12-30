import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import { isUniqueViolation, type PrismaClient, type TokenPurpose } from '@itp/db';
import type { AuthTokens, CurrentUser, EmailTemplate } from '@itp/types';
import type { Redis } from 'ioredis';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA, REDIS, SERVER_ENV } from '../infra/infra.module';
import { MAILER, type Mailer } from '../mail/mail.module';
import { UsersService } from '../users/users.service';
import { randomToken, sha256Hex } from './crypto.util';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';
import { TokenService } from './token.service';
import { TwoFactorService } from './two-factor.service';

const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;
const TWO_FACTOR_CHALLENGE_TTL_S = 5 * 60;

/** Names that would clash with pages or look official. */
export const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'system',
  'support',
  'help',
  'moderator',
  'mod',
  'api',
  'auth',
  'me',
  'u',
  'settings',
  'login',
  'logout',
  'register',
  'signup',
  'signin',
  'apps',
  'questions',
  'publish',
  'search',
  'notifications',
  'about',
  'terms',
  'privacy',
  'security',
  'static',
  'www',
  'mail',
  'null',
  'undefined',
  'anonymous',
  'official',
]);

export interface Authenticated {
  user: CurrentUser;
  tokens: AuthTokens;
}

export type LoginResult =
  | ({ status: 'authenticated' } & Authenticated)
  | { status: 'two_factor_required'; challengeToken: string };

/** Hash of the caller's IP address, so rate-limit keys never hold the address itself. */
export function clientKey(ip: string | undefined): string {
  return sha256Hex(ip ?? 'unknown').slice(0, 24);
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS) private readonly redis: Redis,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
    @Inject(MAILER) private readonly mailer: Mailer,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly tokens: TokenService,
    private readonly twoFactor: TwoFactorService,
    private readonly users: UsersService,
    private readonly limiter: RateLimiter,
  ) {}

  // ------------------------------------------------------------------ registration

  /**
   * Creates the account and emails a verification link. An email that is already registered
   * gets the same answer (no account enumeration); its owner receives a notice instead.
   */
  async register(input: { email: string; username: string; password: string }, ip?: string) {
    await this.limiter.consume(`register:ip:${clientKey(ip)}`, 5, 60 * 60);
    const email = input.email.trim().toLowerCase();
    const username = input.username.trim().toLowerCase();
    this.refuseReserved(username);
    const passwordHash = await this.passwords.hash(input.password);

    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { username: true },
    });
    if (existing) {
      await this.sendEmail(email, 'already_registered', existing.username, '/forgot-password');
      return;
    }
    await this.refuseTaken(username);

    try {
      const user = await this.prisma.user.create({
        data: { email, username, passwordHash, profile: { create: { displayName: username } } },
      });
      const token = await this.issueToken(user.id, 'email_verification', EMAIL_VERIFICATION_TTL_MS);
      await this.sendEmail(email, 'verify_email', username, `/verify-email?token=${token}`);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Lost a race with a parallel registration: report the username, stay silent on email.
      const target = String((error as { meta?: { target?: unknown } }).meta?.target ?? '');
      if (target.includes('username'))
        throw new AppException(HttpStatus.CONFLICT, 'USERNAME_TAKEN');
    }
  }

  async verifyEmail(token: string): Promise<void> {
    const record = await this.consumeToken(token, 'email_verification');
    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where: { id: record.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      }),
      this.prisma.verificationToken.updateMany({
        where: { userId: record.userId, purpose: 'email_verification', usedAt: null },
        data: { usedAt: new Date() },
      }),
    ]);
  }

  async resendVerification(userId: string): Promise<void> {
    await this.limiter.consume(`resend:user:${userId}`, 3, 60 * 60);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) return;
    const token = await this.issueToken(userId, 'email_verification', EMAIL_VERIFICATION_TTL_MS);
    await this.sendEmail(user.email, 'verify_email', user.username, `/verify-email?token=${token}`);
  }

  // ------------------------------------------------------------------ login

  async login(input: { email: string; password: string }, ip?: string): Promise<LoginResult> {
    const email = input.email.trim().toLowerCase();
    await this.limiter.consume(`login:ip:${clientKey(ip)}`, 20, 15 * 60);
    await this.limiter.consume(`login:email:${sha256Hex(email)}`, 10, 15 * 60);

    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true },
    });
    // Verify even when the user is unknown, so the response time does not reveal accounts.
    const valid = await this.passwords.verify(user?.passwordHash ?? null, input.password);
    if (!user || !valid) throw new AppException(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS');
    return this.signIn(user.id);
  }

  /** After the first factor (password or Google): a session, or the two-factor step when it is on. */
  async signIn(userId: string): Promise<LoginResult> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { status: true, twoFactor: { select: { enabledAt: true } } },
    });
    if (user.status !== 'active') throw new AppException(HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED');
    if (user.twoFactor?.enabledAt) {
      const challengeToken = randomToken();
      await this.redis.set(
        `2fa:challenge:${sha256Hex(challengeToken)}`,
        userId,
        'EX',
        TWO_FACTOR_CHALLENGE_TTL_S,
      );
      return { status: 'two_factor_required', challengeToken };
    }
    return { status: 'authenticated', ...(await this.startSession(userId, false)) };
  }

  async completeTwoFactorLogin(challengeToken: string, code: string): Promise<Authenticated> {
    const key = `2fa:challenge:${sha256Hex(challengeToken)}`;
    const userId = await this.redis.get(key);
    if (!userId) throw new AppException(HttpStatus.UNAUTHORIZED, 'TOKEN_INVALID');
    await this.limiter.consume(
      `2fa:attempt:${sha256Hex(challengeToken)}`,
      5,
      TWO_FACTOR_CHALLENGE_TTL_S,
    );
    if (!(await this.twoFactor.verify(userId, code))) {
      throw new AppException(HttpStatus.UNAUTHORIZED, 'TWO_FACTOR_INVALID');
    }
    // Only the first request that deletes the challenge may continue.
    if ((await this.redis.del(key)) !== 1) {
      throw new AppException(HttpStatus.UNAUTHORIZED, 'TOKEN_INVALID');
    }
    return this.startSession(userId, true);
  }

  async refresh(refreshToken: string): Promise<Authenticated> {
    const rotated = await this.sessions.rotate(refreshToken);
    if (!rotated) throw new AppException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED');
    const status = await this.prisma.user.findUnique({
      where: { id: rotated.session.userId },
      select: { status: true },
    });
    if (status?.status !== 'active') {
      await this.sessions.revoke(rotated.session.id);
      throw new AppException(HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED');
    }
    return this.issue(
      rotated.session.userId,
      rotated.session.id,
      rotated.session.mfaVerifiedAt !== null,
      rotated.refreshToken,
    );
  }

  async logout(sessionId: string | undefined, refreshToken: string | undefined): Promise<void> {
    if (sessionId) await this.sessions.revoke(sessionId);
    if (refreshToken) await this.sessions.revokeByRefreshToken(refreshToken);
  }

  // ------------------------------------------------------------------ password reset

  async forgotPassword(emailInput: string, ip?: string): Promise<void> {
    const email = emailInput.trim().toLowerCase();
    await this.limiter.consume(`forgot:ip:${clientKey(ip)}`, 5, 60 * 60);
    await this.limiter.consume(`forgot:email:${sha256Hex(email)}`, 3, 60 * 60);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.status !== 'active') return;
    const token = await this.issueToken(user.id, 'password_reset', PASSWORD_RESET_TTL_MS);
    await this.sendEmail(email, 'reset_password', user.username, `/reset-password?token=${token}`);
  }

  /** Sets the new password and signs out every session. The link also proves the email. */
  async resetPassword(token: string, password: string): Promise<void> {
    const record = await this.consumeToken(token, 'password_reset');
    const passwordHash = await this.passwords.hash(password);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
      this.prisma.user.updateMany({
        where: { id: record.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: new Date() },
      }),
      this.prisma.verificationToken.updateMany({
        where: { userId: record.userId, purpose: 'password_reset', usedAt: null },
        data: { usedAt: new Date() },
      }),
    ]);
    await this.sessions.revokeAllForUser(record.userId);
  }

  // ------------------------------------------------------------------ helpers

  refuseReserved(username: string): void {
    if (RESERVED_USERNAMES.has(username)) {
      throw new AppException(HttpStatus.CONFLICT, 'USERNAME_RESERVED');
    }
  }

  async refuseTaken(username: string): Promise<void> {
    if (await this.prisma.user.findUnique({ where: { username }, select: { id: true } })) {
      throw new AppException(HttpStatus.CONFLICT, 'USERNAME_TAKEN');
    }
  }

  private async startSession(userId: string, mfa: boolean): Promise<Authenticated> {
    const { session, refreshToken } = await this.sessions.create(userId, { mfa });
    return this.issue(userId, session.id, mfa, refreshToken);
  }

  private async issue(
    userId: string,
    sessionId: string,
    mfa: boolean,
    refreshToken: string,
  ): Promise<Authenticated> {
    const access = await this.tokens.signAccess({ userId, sessionId });
    return {
      user: await this.users.getCurrentUser(userId, mfa),
      tokens: {
        accessToken: access.token,
        refreshToken,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
      },
    };
  }

  private async issueToken(userId: string, purpose: TokenPurpose, ttlMs: number): Promise<string> {
    const token = randomToken();
    await this.prisma.verificationToken.create({
      data: {
        userId,
        purpose,
        tokenHash: sha256Hex(token),
        expiresAt: new Date(Date.now() + ttlMs),
      },
    });
    return token;
  }

  /** Marks a token used, once. Unknown, used, expired or wrong-purpose tokens all fail the same way. */
  private async consumeToken(token: string, purpose: TokenPurpose) {
    const tokenHash = sha256Hex(token);
    const consumed = await this.prisma.verificationToken.updateMany({
      where: { tokenHash, purpose, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (consumed.count !== 1) throw new AppException(HttpStatus.BAD_REQUEST, 'TOKEN_INVALID');
    return this.prisma.verificationToken.findUniqueOrThrow({ where: { tokenHash } });
  }

  private sendEmail(to: string, template: EmailTemplate, username: string, path: string) {
    return this.mailer.send({
      to,
      template,
      params: { username, link: `${this.env.WEB_ORIGIN}${path}` },
    });
  }
}
