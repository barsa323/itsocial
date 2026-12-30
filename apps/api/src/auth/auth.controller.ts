import { Body, Controller, HttpCode, HttpStatus, Inject, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { ServerEnv } from '@itp/config';
import type { CurrentUser, LoginResponse, TwoFactorSetup } from '@itp/types';
import type { Request, Response } from 'express';
import { SERVER_ENV } from '../infra/infra.module';
import {
  Authenticated,
  type AuthContext,
  type AuthedRequest,
  CurrentAuth,
  Public,
} from './access.decorators';
import { clearAuthCookies, readRefreshCookie, setAuthCookies, wantsBearer } from './auth-cookies';
import {
  EmailDto,
  LoginDto,
  RefreshDto,
  RegisterDto,
  ResetPasswordDto,
  TokenDto,
  TwoFactorCodeDto,
  TwoFactorLoginDto,
} from './auth.dto';
import { type Authenticated as AuthResult, AuthService } from './auth.service';
import { SessionService } from './session.service';
import { TwoFactorService } from './two-factor.service';
import { UsersService } from '../users/users.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly twoFactor: TwoFactorService,
    private readonly sessions: SessionService,
    private readonly users: UsersService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  /** Browsers get cookies; apps that ask for it get the tokens in the body. */
  private respond(req: Request, res: Response, result: AuthResult): LoginResponse {
    if (wantsBearer(req))
      return { status: 'authenticated', user: result.user, tokens: result.tokens };
    setAuthCookies(res, result.tokens, this.env);
    return { status: 'authenticated', user: result.user };
  }

  @Public()
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  async register(
    @Body() body: RegisterDto,
    @Req() req: Request,
  ): Promise<{ status: 'verification_sent' }> {
    await this.auth.register(body, req.ip);
    return { status: 'verification_sent' };
  }

  @Public()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  async verifyEmail(@Body() body: TokenDto): Promise<{ status: 'verified' }> {
    await this.auth.verifyEmail(body.token);
    return { status: 'verified' };
  }

  @Authenticated()
  @Post('resend-verification')
  @HttpCode(HttpStatus.ACCEPTED)
  async resend(@CurrentAuth() auth: AuthContext): Promise<{ status: 'verification_sent' }> {
    await this.auth.resendVerification(auth.userId);
    return { status: 'verification_sent' };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: LoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse> {
    const result = await this.auth.login(body, req.ip);
    if (result.status === 'two_factor_required') return result;
    return this.respond(req, res, result);
  }

  @Public()
  @Post('2fa/login')
  @HttpCode(HttpStatus.OK)
  async twoFactorLogin(
    @Body() body: TwoFactorLoginDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse> {
    return this.respond(
      req,
      res,
      await this.auth.completeTwoFactorLogin(body.challengeToken, body.code),
    );
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Body() body: RefreshDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponse> {
    const token = body.refreshToken ?? readRefreshCookie(req);
    try {
      return this.respond(req, res, await this.auth.refresh(token ?? ''));
    } catch (error) {
      clearAuthCookies(res, this.env);
      throw error;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Body() body: RefreshDto,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(req.auth?.sessionId, body.refreshToken ?? readRefreshCookie(req));
    clearAuthCookies(res, this.env);
  }

  @Public()
  @Post('forgot-password')
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(
    @Body() body: EmailDto,
    @Req() req: Request,
  ): Promise<{ status: 'sent_if_exists' }> {
    await this.auth.forgotPassword(body.email, req.ip);
    return { status: 'sent_if_exists' };
  }

  @Public()
  @Post('reset-password')
  @HttpCode(HttpStatus.NO_CONTENT)
  async resetPassword(
    @Body() body: ResetPasswordDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.resetPassword(body.token, body.password);
    clearAuthCookies(res, this.env);
  }

  @Authenticated()
  @Post('2fa/setup')
  @HttpCode(HttpStatus.OK)
  setup(@CurrentAuth() auth: AuthContext): Promise<TwoFactorSetup> {
    return this.twoFactor.setup(auth.userId);
  }

  /** Turns 2FA on. The code just proved possession, so this session counts as verified. */
  @Authenticated()
  @Post('2fa/enable')
  @HttpCode(HttpStatus.OK)
  async enable(
    @CurrentAuth() auth: AuthContext,
    @Body() body: TwoFactorCodeDto,
  ): Promise<{ recoveryCodes: string[]; user: CurrentUser }> {
    const recoveryCodes = await this.twoFactor.enable(auth.userId, body.code);
    await this.sessions.markMfa(auth.sessionId);
    return { recoveryCodes, user: await this.users.getCurrentUser(auth.userId, true) };
  }

  @Authenticated()
  @Post('2fa/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  async disable(@CurrentAuth() auth: AuthContext, @Body() body: TwoFactorCodeDto): Promise<void> {
    await this.twoFactor.disable(auth.userId, body.code);
  }
}
