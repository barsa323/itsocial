import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@itp/db';
import type { GrantableRole, Role } from '@itp/types';
import { AuditService } from '../audit/audit.module';
import { AppException } from '../common/api-exception.filter';
import { PRISMA } from '../infra/infra.module';
import { canManageRole, missingVerifiedDeveloperRequirements } from './role-policy';

export interface RoleChange {
  /** null only for the server command that appoints the first platform admin. */
  actorId: string | null;
  actorRoles: readonly Role[];
  targetId: string;
  role: GrantableRole;
  reason: string;
}

@Injectable()
export class AdminRolesService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditService,
  ) {}

  private async loadTarget(targetId: string) {
    const target = await this.prisma.user.findUnique({
      where: { id: targetId },
      select: {
        emailVerifiedAt: true,
        profile: { select: { githubUrl: true } },
        roles: { select: { role: true } },
      },
    });
    if (!target) throw new AppException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND');
    return { ...target, roleList: target.roles.map((r) => r.role as Role) };
  }

  private assertAllowed(change: RoleChange): void {
    if (change.actorId !== null && !canManageRole(change.actorRoles, change.role)) {
      throw new AppException(HttpStatus.FORBIDDEN, 'ROLE_NOT_GRANTABLE');
    }
  }

  /** Grants a role and records who, when and why. Granting a role already held changes nothing. */
  async grant(change: RoleChange): Promise<{ changed: boolean }> {
    this.assertAllowed(change);
    const target = await this.loadTarget(change.targetId);
    if (target.roleList.includes(change.role)) return { changed: false };

    if (change.role === 'verified_developer') {
      const missing = missingVerifiedDeveloperRequirements({
        emailVerified: target.emailVerifiedAt !== null,
        roles: target.roleList,
        githubUrl: target.profile?.githubUrl ?? null,
      });
      if (missing.length > 0) {
        throw new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'ROLE_REQUIREMENTS_NOT_MET', {
          missing,
        });
      }
    } else if (target.emailVerifiedAt === null) {
      throw new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'ROLE_REQUIREMENTS_NOT_MET', {
        missing: ['emailVerified'],
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.userRole.create({
        data: { userId: change.targetId, role: change.role, grantedById: change.actorId },
      });
      await this.audit.record(
        {
          actorId: change.actorId,
          action: `role.grant.${change.role}`,
          targetType: 'user',
          targetId: change.targetId,
          reason: change.reason,
        },
        tx,
      );
    });
    return { changed: true };
  }

  async revoke(change: RoleChange): Promise<{ changed: boolean }> {
    this.assertAllowed(change);
    const target = await this.loadTarget(change.targetId);
    if (!target.roleList.includes(change.role)) return { changed: false };

    await this.prisma.$transaction(async (tx) => {
      if (change.role === 'platform_admin') {
        const admins = await tx.userRole.count({ where: { role: 'platform_admin' } });
        if (admins <= 1) throw new AppException(HttpStatus.CONFLICT, 'LAST_PLATFORM_ADMIN');
      }
      await tx.userRole.delete({
        where: { userId_role: { userId: change.targetId, role: change.role } },
      });
      await this.audit.record(
        {
          actorId: change.actorId,
          action: `role.revoke.${change.role}`,
          targetType: 'user',
          targetId: change.targetId,
          reason: change.reason,
        },
        tx,
      );
    });
    return { changed: true };
  }
}
