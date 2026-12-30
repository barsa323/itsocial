import { Controller, Get, HttpStatus, Inject, NotFoundException, Res } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { ServerEnv } from '@itp/config';
import type { DetailedHealth, PublicHealth } from '@itp/types';
import type { Response } from 'express';
import { type AuthContext, OptionalAuth, Public } from '../auth/access.decorators';
import { SERVER_ENV } from '../infra/infra.module';
import { HealthService } from './health.service';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthService,
    @Inject(SERVER_ENV) private readonly env: ServerEnv,
  ) {}

  /** Public: only "ok" or "error", so nothing about the internals leaks. */
  @Get()
  @ApiOkResponse({
    description: 'Бүх үйлчилгээ ажиллаж байна',
    schema: { example: { status: 'ok' } },
  })
  @ApiServiceUnavailableResponse({
    description: 'Ядаж нэг үйлчилгээ ажиллахгүй',
    schema: { example: { status: 'error' } },
  })
  async getPublic(@Res({ passthrough: true }) res: Response): Promise<PublicHealth> {
    const result = await this.health.check();
    res.status(result.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: result.status };
  }

  /**
   * Per-dependency status: in the local environment, or for a platform admin who passed a
   * two-factor check. Everyone else gets 404, as if it did not exist.
   */
  @Get('details')
  @ApiOkResponse({ description: 'Үйлчилгээ тус бүрийн төлөв (локал орчинд эсвэл 2FA-тай админд)' })
  @ApiNotFoundResponse({ description: 'Локал биш орчинд' })
  async getDetails(
    @OptionalAuth() auth: AuthContext | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DetailedHealth> {
    const admin = auth?.roles.includes('platform_admin') === true && auth.mfa;
    if (this.env.APP_ENV !== 'local' && !admin) throw new NotFoundException();
    const result = await this.health.check();
    res.status(result.status === 'ok' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return result;
  }
}
