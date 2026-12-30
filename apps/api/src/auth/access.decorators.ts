import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role } from '@itp/types';
import type { Request } from 'express';

/**
 * Access levels. A route without a decorator is "member": secure by default, so a forgotten
 * decorator can only make a route stricter, never open it.
 *  - public:        anyone; a valid token is still read (e.g. to know who is looking)
 *  - authenticated: logged in, email may be unverified (resend link, read own account, 2FA)
 *  - member:        logged in with a verified email (publish, follow, edit profile)
 */
export type AccessLevel = 'public' | 'authenticated' | 'member';

export const ACCESS_KEY = 'itp:access';
export const ROLES_KEY = 'itp:roles';
export const MFA_KEY = 'itp:mfa';

export const Public = () => SetMetadata(ACCESS_KEY, 'public' satisfies AccessLevel);
export const Authenticated = () => SetMetadata(ACCESS_KEY, 'authenticated' satisfies AccessLevel);
export const MemberOnly = () => SetMetadata(ACCESS_KEY, 'member' satisfies AccessLevel);

/** The user must hold at least one of these roles. Implies member access. */
export const RequireRoles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);

/** The session must have passed a two-factor check. */
export const RequireMfa = () => SetMetadata(MFA_KEY, true);

export interface AuthContext {
  userId: string;
  sessionId: string;
  /** This session passed a two-factor check. */
  mfa: boolean;
  emailVerified: boolean;
  twoFactorEnabled: boolean;
  roles: Role[];
}

export type AuthedRequest = Request & { auth?: AuthContext };

/** The authenticated caller. Use only on routes that require authentication. */
export const CurrentAuth = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const auth = ctx.switchToHttp().getRequest<AuthedRequest>().auth;
  if (!auth) throw new Error('CurrentAuth used on a route without authentication');
  return auth;
});

/** The caller if logged in, otherwise undefined. For public routes. */
export const OptionalAuth = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AuthedRequest>().auth,
);
