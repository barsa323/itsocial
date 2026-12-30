import { Module } from '@nestjs/common';
import { AppsModule } from '../apps/apps.module';
import { RateLimiter } from '../common/rate-limiter.service';
import { ContentModule } from '../content/content.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

/** Search across posts, questions, apps, people and tags (B: `search` module). */
@Module({
  imports: [ContentModule, AppsModule],
  controllers: [SearchController],
  providers: [SearchService, RateLimiter],
})
export class SearchModule {}
