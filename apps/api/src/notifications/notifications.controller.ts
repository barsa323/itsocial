import { Body, Controller, Get, Patch, Query } from '@nestjs/common';
import { ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import type { NotificationPage } from '@itp/types';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsUUID } from 'class-validator';
import { type AuthContext, CurrentAuth, MemberOnly } from '../auth/access.decorators';
import { PageQueryDto } from '../content/content.dto';
import { NotificationsService } from './notifications.service';

export class NotificationsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ description: 'Зөвхөн уншаагүй мэдэгдэл' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  unread?: boolean;
}

export class MarkReadDto {
  @ApiPropertyOptional({ type: [String], description: 'Уншсан болгох мэдэгдлүүд (100 хүртэл)' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids?: string[];

  @ApiPropertyOptional({ description: 'Бүгдийг уншсан болгох' })
  @IsOptional()
  @IsBoolean()
  all?: boolean;
}

/** The caller's own notifications only: the user id always comes from the session. */
@ApiTags('notifications')
@MemberOnly()
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  list(
    @CurrentAuth() auth: AuthContext,
    @Query() query: NotificationsQueryDto,
  ): Promise<NotificationPage> {
    return this.notifications.list(auth.userId, query);
  }

  @Patch()
  markRead(
    @CurrentAuth() auth: AuthContext,
    @Body() body: MarkReadDto,
  ): Promise<{ unreadCount: number }> {
    return this.notifications.markRead(auth.userId, body);
  }
}
