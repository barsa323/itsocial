import { randomBytes } from 'node:crypto';
import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { ServerEnv } from '@itp/config';
import type { PrismaClient } from '@itp/db';
import type { TwoFactorSetup } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { PRISMA, SERVER_ENV } from '../infra/infra.module';
import { decryptSecret, encryptSecret, sha256Hex } from './crypto.util';
import { generateTotpSecret, otpauthUrl, verifyTotp } from './totp';

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

/** "xxxxx-xxxxx": 10 characters from a 31-letter alphabet without look-alikes (~49 bits). */
export function generateRecoveryCode(): string {
  const chars = Array.from(randomBytes(10), (b) => RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length]);
  return `${chars.slice(0, 5).join('')}-${chars.slice(5).join('')}`;
}

export function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9]/g, '');
}

@Injectable()
export class TwoFactorService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  /** Starts (or restarts) setup. The secret only takes effect after `enable` with a valid code. */
  async setup(userId: string): Promise<TwoFactorSetup> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, twoFactor: { select: { enabledAt: true } } },
    });
    if (user.twoFactor?.enabledAt) {
      throw new AppException(HttpStatus.CONFLICT, 'TWO_FACTOR_ALREADY_ENABLED');
    }
    const secret = generateTotpSecret();
    const secretEncrypted = encryptSecret(secret, this.env.TWO_FACTOR_ENCRYPTION_KEY);
    await this.prisma.twoFactorSecret.upsert({
      where: { userId },
      update: { secretEncrypted, enabledAt: null, lastUsedStep: null },
      create: { userId, secretEncrypted },
    });
    return { secret, otpauthUrl: otpauthUrl(this.env.APP_NAME, user.email, secret) };
  }

  /** Confirms the first code, turns 2FA on and returns fresh recovery codes (shown once). */
  async enable(userId: string, code: string): Promise<string[]> {
    const record = await this.prisma.twoFactorSecret.findUnique({ where: { userId } });
    if (!record) throw new AppException(HttpStatus.CONFLICT, 'TWO_FACTOR_NOT_ENABLED');
    if (record.enabledAt) throw new AppException(HttpStatus.CONFLICT, 'TWO_FACTOR_ALREADY_ENABLED');
    const secret = decryptSecret(record.secretEncrypted, this.env.TWO_FACTOR_ENCRYPTION_KEY);
    const step = verifyTotp(secret, code);
    if (step === null) throw new AppException(HttpStatus.BAD_REQUEST, 'TWO_FACTOR_INVALID');

    const codes = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode);
    await this.prisma.$transaction([
      this.prisma.twoFactorSecret.update({
        where: { userId },
        data: { enabledAt: new Date(), lastUsedStep: BigInt(step) },
      }),
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.recoveryCode.createMany({
        data: codes.map((c) => ({ userId, codeHash: sha256Hex(normalizeRecoveryCode(c)) })),
      }),
    ]);
    return codes;
  }

  async disable(userId: string, code: string): Promise<void> {
    if (!(await this.verify(userId, code))) {
      throw new AppException(HttpStatus.BAD_REQUEST, 'TWO_FACTOR_INVALID');
    }
    await this.prisma.$transaction([
      this.prisma.recoveryCode.deleteMany({ where: { userId } }),
      this.prisma.twoFactorSecret.delete({ where: { userId } }),
      // Sessions that passed a 2FA check lose that status with it.
      this.prisma.session.updateMany({ where: { userId }, data: { mfaVerifiedAt: null } }),
    ]);
  }

  isEnabled(userId: string): Promise<boolean> {
    return this.prisma.twoFactorSecret
      .findUnique({ where: { userId }, select: { enabledAt: true } })
      .then((r) => r?.enabledAt != null);
  }

  /**
   * Accepts a current TOTP code or an unused recovery code. Each is accepted once:
   * the TOTP step and the recovery code are consumed with conditional updates.
   */
  async verify(userId: string, code: string): Promise<boolean> {
    const record = await this.prisma.twoFactorSecret.findUnique({ where: { userId } });
    if (!record?.enabledAt) throw new AppException(HttpStatus.CONFLICT, 'TWO_FACTOR_NOT_ENABLED');

    const trimmed = code.replace(/\s/g, '');
    if (/^\d{6}$/.test(trimmed)) {
      const secret = decryptSecret(record.secretEncrypted, this.env.TWO_FACTOR_ENCRYPTION_KEY);
      const lastUsed = record.lastUsedStep === null ? null : Number(record.lastUsedStep);
      const step = verifyTotp(secret, trimmed, { lastUsedStep: lastUsed });
      if (step === null) return false;
      const consumed = await this.prisma.twoFactorSecret.updateMany({
        where: {
          userId,
          OR: [{ lastUsedStep: null }, { lastUsedStep: { lt: BigInt(step) } }],
        },
        data: { lastUsedStep: BigInt(step) },
      });
      return consumed.count === 1;
    }

    const consumed = await this.prisma.recoveryCode.updateMany({
      where: { userId, codeHash: sha256Hex(normalizeRecoveryCode(trimmed)), usedAt: null },
      data: { usedAt: new Date() },
    });
    return consumed.count === 1;
  }
}
