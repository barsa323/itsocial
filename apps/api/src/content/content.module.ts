import { Module } from '@nestjs/common';
import { AppsModule } from '../apps/apps.module';
import { RateLimiter } from '../common/rate-limiter.service';
import { AnswersController } from './answers.controller';
import { AnswersService } from './answers.service';
import { CommentsService } from './comments.service';
import { ImagesController } from './images.controller';
import { ImagesService } from './images.service';
import { InteractionsController } from './interactions.controller';
import { PostsController } from './posts.controller';
import { PostsService } from './posts.service';
import { ReactionsService } from './reactions.service';
import { TagsController } from './tags.controller';
import { TagsService } from './tags.service';
import { TargetsService } from './targets.service';

/**
 * Posts, questions and answers, comments, reactions, tags and post images (B: `content` module).
 * AppsModule supplies the files queue: the worker scans post images like app files.
 */
@Module({
  imports: [AppsModule],
  controllers: [
    PostsController,
    AnswersController,
    TagsController,
    InteractionsController,
    ImagesController,
  ],
  providers: [
    ImagesService,
    PostsService,
    AnswersService,
    CommentsService,
    ReactionsService,
    TagsService,
    TargetsService,
    RateLimiter,
  ],
  exports: [PostsService, TagsService, TargetsService],
})
export class ContentModule {}
