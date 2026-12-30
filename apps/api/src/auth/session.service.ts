import { Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import type { PrismaClient, Session } from '@itp/db';
import { PRISMA, SERVER_ENV } from '../infra/infra.module';
import { randomToken, sha256Hex } from './crypto.util';

export interface IssuedSession {
  session: Session;
  /** Shown to the client once; only its hash is stored. */
  refreshToken: string;
}

@Injectable()
export class SessionService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  private expiry(): Date {
    return new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  }

  async create(userId: string, options: { mfa: boolean }): Promise<IssuedSession> {
    const refreshToken = randomToken();
    const session = await this.prisma.session.create({
      data: {
        userId,
        refreshTokenHash: sha256Hex(refreshToken),
        mfaVerifiedAt: options.mfa ? new Date() : null,
        expiresAt: this.expiry(),
      },
    });
    return { session, refreshToken };
  }

  /** A session that exists, is not revoked and has not expired. */
  findActive(sessionId: string): Promise<Session | null> {
    return this.prisma.session.findFirst({
      where: { id: sessionId, revokedAt: null, expiresAt: { gt: new Date() } },
    });
  }

  /**
   * Exchanges a refresh token for a new one (rotation). The old token stops working at once.
   * The update is conditional on the old hash, so two parallel refreshes cannot both succeed.
   */
  async rotate(refreshToken: string): Promise<IssuedSession | null> {
    const oldHash = sha256Hex(refreshToken);
    const nextToken = randomToken();
    const updated = await this.prisma.session.updateMany({
      where: { refreshTokenHash: oldHash, revokedAt: null, expiresAt: { gt: new Date() } },
      data: {
        refreshTokenHash: sha256Hex(nextToken),
        lastUsedAt: new Date(),
        expiresAt: this.expiry(),
      },
    });
    if (updated.count !== 1) return null;
    const session = await this.prisma.session.findUnique({
      where: { refreshTokenHash: sha256Hex(nextToken) },
    });
    return session ? { session, refreshToken: nextToken } : null;
  }

  async markMfa(sessionId: string): Promise<void> {
    await this.prisma.session.update({
      where: { id: sessionId },
      data: { mfaVerifiedAt: new Date() },
    });
  }

  async revoke(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeByRefreshToken(refreshToken: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { refreshTokenHash: sha256Hex(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
