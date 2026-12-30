import { Module } from '@nestjs/common';
import { AppsModule } from '../apps/apps.module';
import { RateLimiter } from '../common/rate-limiter.service';
import { ContentModule } from '../content/content.module';
import { AdminListsService } from './admin-lists.service';
import { ModerationController, ReportsController } from './moderation.controller';
import { ModerationService } from './moderation.service';
import { ReportTargetsService } from './report-targets.service';
import { ReportsService } from './reports.service';

/** Reports, moderator actions and the moderator panel lists (B: `trust` module). */
@Module({
  imports: [ContentModule, AppsModule],
  controllers: [ReportsController, ModerationController],
  providers: [
    ReportsService,
    ReportTargetsService,
    ModerationService,
    AdminListsService,
    RateLimiter,
  ],
})
export class ModerationModule {}
