import type { GrantableRole, Role } from '@itp/types';

/**
 * Who may grant or revoke which role:
 *  - verified_developer: a moderator or a platform admin
 *  - moderator, platform_admin: a platform admin only
 */
export function canManageRole(actorRoles: readonly Role[], role: GrantableRole): boolean {
  if (actorRoles.includes('platform_admin')) return true;
  return role === 'verified_developer' && actorRoles.includes('moderator');
}

/**
 * Requirements for the "Баталгаажсан хөгжүүлэгч" badge in stage 1: a verified email, the
 * Developer role and a GitHub link the moderator checked by hand. No identity documents.
 */
export function missingVerifiedDeveloperRequirements(target: {
  emailVerified: boolean;
  roles: readonly Role[];
  githubUrl: string | null;
}): string[] {
  const missing: string[] = [];
  if (!target.emailVerified) missing.push('emailVerified');
  if (!target.roles.includes('developer')) missing.push('developer');
  if (!target.githubUrl) missing.push('githubUrl');
  return missing;
}
