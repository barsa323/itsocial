import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminRolesService } from './admin-roles.service';

@Module({
  controllers: [AdminController],
  providers: [AdminRolesService],
  exports: [AdminRolesService],
})
export class AdminModule {}
