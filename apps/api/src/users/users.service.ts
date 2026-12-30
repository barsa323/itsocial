import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@itp/db';
import type { CurrentUser, ProfileFields, PublicProfile, Role } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { PRISMA } from '../infra/infra.module';

const accountSelect = {
  id: true,
  email: true,
  username: true,
  emailVerifiedAt: true,
  profile: { select: { displayName: true, bio: true, skills: true, githubUrl: true } },
  roles: { select: { role: true } },
  twoFactor: { select: { enabledAt: true } },
} as const;

export interface ProfileUpdate {
  displayName?: string;
  bio?: string;
  skills?: string[];
  githubUrl?: string | null;
}

/** Trims, drops empties and case-insensitive duplicates, keeps the first spelling. */
export function normalizeSkills(skills: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of skills) {
    const skill = raw.trim().replace(/\s+/g, ' ');
    const key = skill.toLocaleLowerCase('mn');
    if (skill && !seen.has(key)) {
      seen.add(key);
      result.push(skill);
    }
  }
  return result;
}

/** Which Developer requirements are missing (empty when the user qualifies). */
export function missingDeveloperRequirements(input: {
  emailVerified: boolean;
  profile: Pick<ProfileFields, 'displayName' | 'bio' | 'skills'> | null;
}): string[] {
  const missing: string[] = [];
  if (!input.emailVerified) missing.push('emailVerified');
  if (!input.profile?.displayName.trim()) missing.push('displayName');
  if (!input.profile?.bio.trim()) missing.push('bio');
  if (!input.profile || input.profile.skills.length === 0) missing.push('skills');
  return missing;
}

@Injectable()
export class UsersService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async getCurrentUser(userId: string, sessionMfa: boolean): Promise<CurrentUser> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: accountSelect,
    });
    return {
      id: user.id,
      email: user.email,
      username: user.username,
      emailVerified: user.emailVerifiedAt !== null,
      isMember: user.emailVerifiedAt !== null,
      roles: user.roles.map((r) => r.role as Role),
      twoFactorEnabled: user.twoFactor?.enabledAt != null,
      sessionMfa,
      profile: user.profile,
    };
  }

  /** Changes only the caller's own profile: the user id comes from the session, never the body. */
  async updateProfile(
    userId: string,
    update: ProfileUpdate,
    sessionMfa: boolean,
  ): Promise<CurrentUser> {
    const data = {
      ...(update.displayName !== undefined && { displayName: update.displayName.trim() }),
      ...(update.bio !== undefined && { bio: update.bio.trim() }),
      ...(update.skills !== undefined && { skills: normalizeSkills(update.skills) }),
      ...(update.githubUrl !== undefined && { githubUrl: update.githubUrl }),
    };
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { username: true },
    });
    await this.prisma.profile.upsert({
      where: { userId },
      update: data,
      create: { userId, displayName: user.username, ...data },
    });
    return this.getCurrentUser(userId, sessionMfa);
  }

  async becomeDeveloper(userId: string, sessionMfa: boolean): Promise<CurrentUser> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { emailVerifiedAt: true, profile: true },
    });
    const missing = missingDeveloperRequirements({
      emailVerified: user.emailVerifiedAt !== null,
      profile: user.profile,
    });
    if (missing.length > 0) {
      throw new AppException(HttpStatus.UNPROCESSABLE_ENTITY, 'DEVELOPER_REQUIREMENTS_NOT_MET', {
        missing,
      });
    }
    await this.prisma.userRole.upsert({
      where: { userId_role: { userId, role: 'developer' } },
      update: {},
      create: { userId, role: 'developer', grantedById: null },
    });
    return this.getCurrentUser(userId, sessionMfa);
  }

  async getPublicProfile(username: string): Promise<PublicProfile> {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        status: true,
        createdAt: true,
        profile: true,
        roles: { select: { role: true } },
        _count: { select: { follows: { where: { targetType: 'user' } } } },
      },
    });
    if (!user || user.status !== 'active') {
      throw new AppException(HttpStatus.NOT_FOUND, 'USER_NOT_FOUND');
    }
    const followerCount = await this.prisma.follow.count({
      where: { targetType: 'user', targetId: user.id },
    });
    const roles = user.roles.map((r) => r.role);
    return {
      id: user.id,
      username: user.username,
      displayName: user.profile?.displayName ?? user.username,
      bio: user.profile?.bio ?? '',
      skills: user.profile?.skills ?? [],
      githubUrl: user.profile?.githubUrl ?? null,
      developer: roles.includes('developer'),
      verifiedDeveloper: roles.includes('verified_developer'),
      followerCount,
      followingCount: user._count.follows,
      joinedAt: user.createdAt.toISOString(),
    };
  }
}
