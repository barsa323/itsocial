import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ServerEnv } from '@itp/config';
import type { PrismaClient } from '@itp/db';
import { AUTH_COOKIES, type Role } from '@itp/types';
import { AppException } from '../common/api-exception.filter';
import { PRISMA, SERVER_ENV } from '../infra/infra.module';
import {
  ACCESS_KEY,
  type AccessLevel,
  type AuthContext,
  type AuthedRequest,
  MFA_KEY,
  ROLES_KEY,
} from './access.decorators';
import { SessionService } from './session.service';
import { TokenService } from './token.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function readToken(req: AuthedRequest): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice('Bearer '.length).trim() || undefined;
  const cookies = (req as { cookies?: Record<string, string> }).cookies;
  return cookies?.[AUTH_COOKIES.access];
}

/**
 * Global guard: every permission check happens here, on the server.
 * Order: origin → token → session → account status → access level → roles → two-factor.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly sessions: SessionService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthedRequest>();
    const targets = [context.getHandler(), context.getClass()];
    const access = this.reflector.getAllAndOverride<AccessLevel>(ACCESS_KEY, targets) ?? 'member';
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, targets);
    const needsMfa = this.reflector.getAllAndOverride<boolean>(MFA_KEY, targets) ?? false;

    // Browsers send Origin on cross-site requests. A state change from any page other than our
    // web app is refused, which blocks cross-site request forgery against cookie sessions.
    // Mobile apps send no Origin and authenticate with a Bearer token instead.
    const origin = req.headers.origin;
    if (!SAFE_METHODS.has(req.method) && origin && origin !== this.env.WEB_ORIGIN) {
      throw new AppException(HttpStatus.FORBIDDEN, 'ORIGIN_NOT_ALLOWED');
    }

    const auth = await this.authenticate(req);
    if (auth === 'suspended' && access !== 'public') {
      throw new AppException(HttpStatus.FORBIDDEN, 'ACCOUNT_SUSPENDED');
    }
    if (auth && auth !== 'suspended') req.auth = auth;
    if (access === 'public' && !roles) return true;

    if (!req.auth) throw new AppException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED');
    const needsMember = access === 'member' || roles !== undefined;
    if (needsMember && !req.auth.emailVerified) {
      throw new AppException(HttpStatus.FORBIDDEN, 'EMAIL_NOT_VERIFIED');
    }
    if (roles && !roles.some((role) => req.auth!.roles.includes(role))) {
      throw new AppException(HttpStatus.FORBIDDEN, 'FORBIDDEN');
    }
    if (needsMfa && !req.auth.mfa) {
      throw new AppException(
        HttpStatus.FORBIDDEN,
        req.auth.twoFactorEnabled ? 'TWO_FACTOR_REQUIRED' : 'TWO_FACTOR_SETUP_REQUIRED',
      );
    }
    return true;
  }

  /** null: no valid credentials. "suspended": valid credentials of a suspended account. */
  private async authenticate(req: AuthedRequest): Promise<AuthContext | 'suspended' | null> {
    const token = readToken(req);
    if (!token) return null;
    const claims = await this.tokens.verifyAccess(token);
    if (!claims) return null;
    const session = await this.sessions.findActive(claims.sessionId);
    if (!session || session.userId !== claims.userId) return null;
    const user = await this.prisma.user.findUnique({
      where: { id: claims.userId },
      select: {
        status: true,
        emailVerifiedAt: true,
        roles: { select: { role: true } },
        twoFactor: { select: { enabledAt: true } },
      },
    });
    if (!user) return null;
    if (user.status !== 'active') return 'suspended';
    return {
      userId: claims.userId,
      sessionId: session.id,
      mfa: session.mfaVerifiedAt !== null,
      emailVerified: user.emailVerifiedAt !== null,
      twoFactorEnabled: user.twoFactor?.enabledAt != null,
      roles: user.roles.map((r) => r.role),
    };
  }
}
