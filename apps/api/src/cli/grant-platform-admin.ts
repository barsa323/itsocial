/**
 * Appoints a platform admin from the server's shell. Needed once, for the first admin, because
 * the admin API itself requires an existing admin. The account must have a verified email.
 *
 *   pnpm --filter @itp/api admin:grant <email> "<reason>"
 *
 * The change is written to audit_logs with actor_id NULL (a server command, not a person).
 * The new admin must turn on two-factor authentication before using admin endpoints.
 */
import { loadServerEnv } from '@itp/config';
import { createPrismaClient } from '@itp/db';

async function main(): Promise<void> {
  const [email, reason] = process.argv.slice(2);
  if (!email || !reason || reason.trim().length < 3) {
    console.error('Usage: admin:grant <email> "<reason, at least 3 characters>"');
    process.exit(2);
  }
  const env = loadServerEnv();
  const prisma = createPrismaClient(env.DATABASE_URL);
  try {
    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { id: true, emailVerifiedAt: true, roles: { select: { role: true } } },
    });
    if (!user) throw new Error('No account with this email');
    if (!user.emailVerifiedAt) throw new Error('The account has not verified its email yet');
    if (user.roles.some((r) => r.role === 'platform_admin')) {
      console.log('Already a platform admin. Nothing changed.');
      return;
    }
    await prisma.$transaction([
      prisma.userRole.create({
        data: { userId: user.id, role: 'platform_admin', grantedById: null },
      }),
      prisma.auditLog.create({
        data: {
          actorId: null,
          action: 'role.grant.platform_admin',
          targetType: 'user',
          targetId: user.id,
          reason: reason.trim(),
        },
      }),
    ]);
    console.log('Granted platform_admin. The user must enable two-factor authentication next.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
