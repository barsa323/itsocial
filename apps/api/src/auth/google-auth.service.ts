import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { isUniqueViolation, type PrismaClient } from '@itp/db';
import { safeNextPath } from '@itp/types';
import type { Redis } from 'ioredis';
import { AppException } from '../common/api-exception.filter';
import { RateLimiter } from '../common/rate-limiter.service';
import { PRISMA, REDIS } from '../infra/infra.module';
import { type Authenticated, AuthService, clientKey, type LoginResult } from './auth.service';
import { randomToken, safeEqual, sha256Hex } from './crypto.util';
import { attemptValues, type GoogleAccount, GoogleClient } from './google.client';

/** Time to choose an account on Google's page. */
export const ATTEMPT_TTL_S = 10 * 60;
/** Time to choose a username afterwards. */
export const SIGNUP_TTL_S = 15 * 60;

const attemptKey = (state: string) => `google:attempt:${sha256Hex(state)}`;
const signupKey = (token: string) => `google:signup:${sha256Hex(token)}`;

export type GoogleResult = LoginResult | { status: 'choose_username'; signupToken: string };

/**
 * "Continue with Google" (DECISIONS.md, G1–G8). An account is recognised by Google's account
 * number. Before the first sign-in it is matched by email, which is safe only because Google runs
 * the mailbox (GoogleAccount.ownsMailbox).
 */
@Injectable()
export class GoogleAuthService {
  private readonly logger = new Logger(GoogleAuthService.name);

  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(REDIS) private readonly redis: Redis,
    private readonly google: GoogleClient,
    private readonly auth: AuthService,
    private readonly limiter: RateLimiter,
  ) {}

  /** The address on Google to send the browser to, and the secret its cookie keeps meanwhile. */
  async start(next: string | undefined, ip?: string): Promise<{ url: string; secret: string }> {
    if (!this.google.enabled) {
      throw new AppException(HttpStatus.NOT_FOUND, 'GOOGLE_NOT_AVAILABLE');
    }
    await this.limiter.consume(`google-start:ip:${clientKey(ip)}`, 30, 15 * 60);
    const secret = randomToken();
    const key = attemptKey(attemptValues(secret).state);
    await this.redis.set(key, safeNextPath(next?.slice(0, 500)), 'EX', ATTEMPT_TTL_S);
    return { url: this.google.authorizationUrl(secret), secret };
  }

  /**
   * Ends the attempt, once, and returns where it should lead. The state must belong to the secret
   * in this browser's cookie: nobody can finish their own sign-in in someone else's browser.
   */
  async finishAttempt(state: string | undefined, secret: string | undefined): Promise<string> {
    if (state && secret && safeEqual(state, attemptValues(secret).state)) {
      const next = await this.redis.getdel(attemptKey(state));
      if (next !== null) return next;
    }
    throw new AppException(HttpStatus.BAD_REQUEST, 'GOOGLE_EXPIRED');
  }

  async signIn(code: string, secret: string, ip?: string): Promise<GoogleResult> {
    await this.limiter.consume(`google-callback:ip:${clientKey(ip)}`, 30, 15 * 60);
    let account: GoogleAccount;
    try {
      account = await this.google.exchange(code, secret);
    } catch (error) {
      this.logger.warn(`Google sign-in failed: ${(error as Error).message}`);
      throw new AppException(HttpStatus.BAD_GATEWAY, 'GOOGLE_SIGN_IN_FAILED');
    }

    const known = await this.prisma.externalIdentity.findUnique({
      where: { provider_subject: { provider: 'google', subject: account.subject } },
      select: { userId: true },
    });
    if (known) return this.auth.signIn(known.userId);
    if (!account.ownsMailbox) {
      throw new AppException(HttpStatus.FORBIDDEN, 'GOOGLE_EMAIL_NOT_SUPPORTED');
    }
    const userId = await this.linkByEmail(account);
    if (userId) return this.auth.signIn(userId);

    const signupToken = randomToken();
    const pending = JSON.stringify({ subject: account.subject, email: account.email });
    await this.redis.set(signupKey(signupToken), pending, 'EX', SIGNUP_TTL_S);
    return { status: 'choose_username', signupToken };
  }

  /** The email a new account is waiting for a username with. */
  async pendingEmail(signupToken: string): Promise<string> {
    return (await this.pending(signupToken)).email;
  }

  /** Creates the account: no password, and no verification email since Google runs the mailbox. */
  async signUp(signupToken: string, usernameInput: string, ip?: string): Promise<Authenticated> {
    await this.limiter.consume(`google-signup:ip:${clientKey(ip)}`, 20, 60 * 60);
    const { subject, email } = await this.pending(signupToken);
    const username = usernameInput.trim().toLowerCase();
    this.auth.refuseReserved(username);
    await this.auth.refuseTaken(username);
    let userId: string;
    try {
      const user = await this.prisma.user.create({
        data: {
          email,
          username,
          emailVerifiedAt: new Date(),
          profile: { create: { displayName: username } },
          identities: { create: { provider: 'google', subject } },
        },
        select: { id: true },
      });
      userId = user.id;
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      await this.auth.refuseTaken(username);
      // The email or the Google account was registered meanwhile: signing in again finds it.
      await this.redis.del(signupKey(signupToken));
      throw new AppException(HttpStatus.CONFLICT, 'GOOGLE_SIGN_IN_FAILED');
    }
    await this.redis.del(signupKey(signupToken));
    const result = await this.auth.signIn(userId);
    if (result.status !== 'authenticated') throw new Error('A new account cannot have 2FA');
    return result;
  }

  private async pending(signupToken: string): Promise<{ subject: string; email: string }> {
    const value = await this.redis.get(signupKey(signupToken));
    if (!value) throw new AppException(HttpStatus.NOT_FOUND, 'GOOGLE_EXPIRED');
    return JSON.parse(value) as { subject: string; email: string };
  }

  /**
   * Connects Google to the account with this email, if there is one. When that email was never
   * verified, anyone could have registered it, so whatever they set up to get back in (password,
   * sessions, two-factor, open links) stops working: the mailbox owner takes the account over.
   */
  private async linkByEmail(account: GoogleAccount): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: account.email },
      select: { id: true, status: true, emailVerifiedAt: true },
    });
    if (!user) return null;
    if (user.status !== 'active') throw new AppException(HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED');
    const userId = user.id;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.externalIdentity.create({
          data: { userId, provider: 'google', subject: account.subject },
        });
        const now = new Date();
        const takenOver = await tx.user.updateMany({
          where: { id: userId, emailVerifiedAt: null },
          data: { emailVerifiedAt: now, passwordHash: null },
        });
        if (takenOver.count === 0) return;
        await tx.session.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: now },
        });
        await tx.verificationToken.updateMany({
          where: { userId, usedAt: null },
          data: { usedAt: now },
        });
        await tx.recoveryCode.deleteMany({ where: { userId } });
        await tx.twoFactorSecret.deleteMany({ where: { userId } });
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Either this same sign-in ran twice at once, or the account has another Google account.
      const link = await this.prisma.externalIdentity.findUnique({
        where: { userId_provider: { userId, provider: 'google' } },
        select: { subject: true },
      });
      if (link?.subject !== account.subject) {
        throw new AppException(HttpStatus.CONFLICT, 'GOOGLE_ALREADY_LINKED');
      }
    }
    return userId;
  }
}
