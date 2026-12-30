import { Module } from '@nestjs/common';
import { RateLimiter } from '../common/rate-limiter.service';
import { AppsController } from './apps.controller';
import { AppsService } from './apps.service';
import { DownloadsService } from './downloads.service';
import { FILE_JOBS_QUEUE, QueueFileJobs } from './file-jobs';
import { ReviewController } from './review.controller';
import { ReviewService } from './review.service';
import { VersionsService } from './versions.service';

/** Apps, versions, uploads, downloads and the moderator review queue (step 4). */
@Module({
  controllers: [AppsController, ReviewController],
  providers: [
    AppsService,
    VersionsService,
    DownloadsService,
    ReviewService,
    RateLimiter,
    { provide: FILE_JOBS_QUEUE, useClass: QueueFileJobs },
  ],
  exports: [AppsService, FILE_JOBS_QUEUE],
})
export class AppsModule {}
