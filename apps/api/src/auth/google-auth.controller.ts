import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Inject,
  Logger,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import type { ServerEnv } from '@itp/config';
import type { GooglePending, LoginResponse } from '@itp/types';
import type { CookieOptions, Request, Response } from 'express';
import { AppException } from '../common/api-exception.filter';
import { API_PREFIX } from '../common/paths';
import { SERVER_ENV } from '../infra/infra.module';
import { Public } from './access.decorators';
import { baseOptions, setAuthCookies } from './auth-cookies';
import { UsernameDto } from './auth.dto';
import { ATTEMPT_TTL_S, GoogleAuthService, SIGNUP_TTL_S } from './google-auth.service';

/** The secret of the sign-in attempt, while the browser is on Google's page. */
export const ATTEMPT_COOKIE = 'itp_ga';
/** What is left after Google: "signup.<token>" or "2fa.<token>". Never in an address. */
export const PENDING_COOKIE = 'itp_gp';

const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);

/**
 * "Continue with Google" for the web. `start` and `callback` are pages the browser visits, so they
 * always answer with a redirect, also when something went wrong (/login?error=<code>).
 */
@ApiTags('auth')
@Controller('auth/google')
export class GoogleAuthController {
  private readonly logger = new Logger(GoogleAuthController.name);

  constructor(
    private readonly google: GoogleAuthService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  private cookie(maxAgeSeconds?: number): CookieOptions {
    return {
      ...baseOptions(this.env),
      path: `/${API_PREFIX}/auth/google`,
      ...(maxAgeSeconds ? { maxAge: maxAgeSeconds * 1000 } : {}),
    };
  }

  private read(req: Request, name: string): string | undefined {
    return text((req as { cookies?: Record<string, unknown> }).cookies?.[name]);
  }

  private redirect(res: Response, path: string): void {
    res.setHeader('Cache-Control', 'no-store');
    res.redirect(HttpStatus.SEE_OTHER, `${new URL(this.env.WEB_ORIGIN).origin}${path}`);
  }

  private fail(res: Response, error: unknown): void {
    let code = 'GOOGLE_SIGN_IN_FAILED';
    if (error instanceof AppException) code = error.code;
    else this.logger.error(error instanceof Error ? error.stack : String(error));
    this.redirect(res, `/login?error=${code}`);
  }

  @Public()
  @Get('start')
  @ApiExcludeEndpoint()
  async start(
    @Query('next') next: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    try {
      const { url, secret } = await this.google.start(text(next), req.ip);
      res.cookie(ATTEMPT_COOKIE, secret, this.cookie(ATTEMPT_TTL_S));
      res.setHeader('Cache-Control', 'no-store');
      res.redirect(HttpStatus.SEE_OTHER, url);
    } catch (error) {
      this.fail(res, error);
    }
  }

  @Public()
  @Get('callback')
  @ApiExcludeEndpoint()
  async callback(
    @Query('state') state: unknown,
    @Query('code') code: unknown,
    @Query('error') refused: unknown,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const secret = this.read(req, ATTEMPT_COOKIE);
    res.clearCookie(ATTEMPT_COOKIE, this.cookie());
    res.clearCookie(PENDING_COOKIE, this.cookie());
    try {
      const next = await this.google.finishAttempt(text(state), secret);
      // Pressed "cancel" on Google's page: nothing went wrong.
      if (refused === 'access_denied') return this.redirect(res, '/login');
      if (!text(code)) throw new AppException(HttpStatus.BAD_REQUEST, 'GOOGLE_SIGN_IN_FAILED');
      const result = await this.google.signIn(text(code)!, secret!, req.ip);
      if (result.status === 'authenticated') {
        setAuthCookies(res, result.tokens, this.env);
        return this.redirect(res, next);
      }
      const pending =
        result.status === 'choose_username'
          ? `signup.${result.signupToken}`
          : `2fa.${result.challengeToken}`;
      res.cookie(PENDING_COOKIE, pending, this.cookie(SIGNUP_TTL_S));
      this.redirect(res, `/google?next=${encodeURIComponent(next)}`);
    } catch (error) {
      this.fail(res, error);
    }
  }

  private pendingToken(req: Request): { kind: 'signup' | '2fa'; token: string } {
    const match = /^(signup|2fa)\.([\w-]{20,100})$/.exec(this.read(req, PENDING_COOKIE) ?? '');
    if (!match) throw new AppException(HttpStatus.NOT_FOUND, 'GOOGLE_EXPIRED');
    return { kind: match[1] as 'signup' | '2fa', token: match[2]! };
  }

  /** What the /google page has to ask for: a username, or the two-factor code. */
  @Public()
  @Get('pending')
  @Header('Cache-Control', 'no-store')
  async pending(@Req() req: Request): Promise<GooglePending> {
    const { kind, token } = this.pendingToken(req);
    if (kind === '2fa') return { status: 'two_factor_required', challengeToken: token };
    return { status: 'choose_username', email: await this.google.pendingEmail(token) };
  }

  @Public()
  @Post('complete')
  @HttpCode(HttpStatus.OK)
  async complete(
    @Body() body: UsernameDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse> {
    const { kind, token } = this.pendingToken(req);
    if (kind !== 'signup') throw new AppException(HttpStatus.NOT_FOUND, 'GOOGLE_EXPIRED');
    const result = await this.google.signUp(token, body.username, req.ip);
    res.clearCookie(PENDING_COOKIE, this.cookie());
    setAuthCookies(res, result.tokens, this.env);
    return { status: 'authenticated', user: result.user };
  }
}
