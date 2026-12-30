import { Global, Inject, Injectable, Module } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@itp/db';
import { PRISMA } from '../infra/infra.module';

export interface AuditEntry {
  /** null: done by a server command, not a person. */
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
}

/**
 * Append-only log of moderator and admin actions. There is deliberately no method to change
 * or remove an entry, and a database trigger refuses UPDATE, DELETE and TRUNCATE.
 */
@Injectable()
export class AuditService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Pass a transaction client so the entry is written together with the change it records. */
  async record(entry: AuditEntry, tx: Prisma.TransactionClient = this.prisma): Promise<void> {
    await tx.auditLog.create({
      data: {
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        reason: entry.reason ?? null,
      },
    });
  }
}

@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}
