import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { DownloadLink, ReviewQueueItem } from '@itp/types';
import { type AuthContext, CurrentAuth, RequireMfa, RequireRoles } from '../auth/access.decorators';
import { VersionDecisionDto } from './apps.dto';
import { ReviewService } from './review.service';

const uuid = new ParseUUIDPipe();

/** Moderators and platform admins, after a two-factor check. Decisions are audit-logged. */
@ApiTags('admin')
@RequireRoles('moderator', 'platform_admin')
@RequireMfa()
@Controller('admin')
export class ReviewController {
  constructor(private readonly review: ReviewService) {}

  @Get('review-queue')
  queue(): Promise<ReviewQueueItem[]> {
    return this.review.queue();
  }

  @Post('versions/:id/decision')
  @HttpCode(HttpStatus.OK)
  decide(
    @Param('id', uuid) id: string,
    @CurrentAuth() auth: AuthContext,
    @Body() body: VersionDecisionDto,
  ): Promise<{ status: 'publishing' | 'rejected' }> {
    return this.review.decide(id, auth, body);
  }

  @Post('files/:id/download-url')
  @HttpCode(HttpStatus.OK)
  downloadUrl(@Param('id', uuid) id: string): Promise<DownloadLink> {
    return this.review.reviewDownloadUrl(id);
  }
}
