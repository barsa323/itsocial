import { Module } from '@nestjs/common';
import { FollowsController, FollowsService } from './follows.controller';

@Module({
  controllers: [FollowsController],
  providers: [FollowsService],
})
export class FollowsModule {}
