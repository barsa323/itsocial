import { describe, expect, it } from 'vitest';
import { canManageRole, missingVerifiedDeveloperRequirements } from './role-policy';

describe('canManageRole', () => {
  it('lets a moderator manage only the verified developer badge', () => {
    expect(canManageRole(['moderator'], 'verified_developer')).toBe(true);
    expect(canManageRole(['moderator'], 'moderator')).toBe(false);
    expect(canManageRole(['moderator'], 'platform_admin')).toBe(false);
  });

  it('lets a platform admin manage every grantable role', () => {
    for (const role of ['verified_developer', 'moderator', 'platform_admin'] as const) {
      expect(canManageRole(['platform_admin'], role)).toBe(true);
    }
  });

  it('gives developers and plain members no power over roles', () => {
    expect(canManageRole([], 'verified_developer')).toBe(false);
    expect(canManageRole(['developer', 'verified_developer'], 'verified_developer')).toBe(false);
  });
});

describe('missingVerifiedDeveloperRequirements', () => {
  it('needs a verified email, the developer role and a GitHub link', () => {
    expect(
      missingVerifiedDeveloperRequirements({ emailVerified: false, roles: [], githubUrl: null }),
    ).toEqual(['emailVerified', 'developer', 'githubUrl']);
    expect(
      missingVerifiedDeveloperRequirements({
        emailVerified: true,
        roles: ['developer'],
        githubUrl: 'https://github.com/bat',
      }),
    ).toEqual([]);
  });
});
