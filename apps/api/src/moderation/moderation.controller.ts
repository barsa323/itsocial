import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AdminUserView, AuditLogView, Page, ReportGroup } from '@itp/types';
import {
  type AuthContext,
  CurrentAuth,
  MemberOnly,
  RequireMfa,
  RequireRoles,
} from '../auth/access.decorators';
import { AdminListsService } from './admin-lists.service';
import {
  AdminUsersQueryDto,
  AuditLogsQueryDto,
  CloseReportDto,
  CreateReportDto,
  ListReportsQueryDto,
  ModerationActionDto,
} from './moderation.dto';
import { ModerationService } from './moderation.service';
import { ReportsService } from './reports.service';

/** POST /reports: any member. */
@ApiTags('reports')
@MemberOnly()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  create(
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateReportDto,
  ): Promise<{ id: string; status: 'open' }> {
    return this.reports.create(auth, body);
  }
}

/**
 * The moderator panel API. Moderators and platform admins after a two-factor check; the roles
 * and the check are enforced here on every request, never only in the web app.
 */
@ApiTags('admin')
@RequireRoles('moderator', 'platform_admin')
@RequireMfa()
@Controller('admin')
export class ModerationController {
  constructor(
    private readonly reports: ReportsService,
    private readonly moderation: ModerationService,
    private readonly lists: AdminListsService,
  ) {}

  @Get('reports')
  listReports(@Query() query: ListReportsQueryDto): Promise<Page<ReportGroup>> {
    return this.reports.list(query);
  }

  @Patch('reports/:id')
  closeReport(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: CloseReportDto,
  ): Promise<{ closed: number }> {
    return this.reports.close(auth, id, body);
  }

  @Post('moderation')
  @HttpCode(HttpStatus.OK)
  act(
    @CurrentAuth() auth: AuthContext,
    @Body() body: ModerationActionDto,
  ): Promise<{ changed: true }> {
    return this.moderation.act(auth.userId, body);
  }

  @Get('users')
  users(@Query() query: AdminUsersQueryDto): Promise<AdminUserView[]> {
    return this.lists.users(query.q);
  }

  @Get('audit-logs')
  auditLogs(@Query() query: AuditLogsQueryDto): Promise<Page<AuditLogView>> {
    return this.lists.auditLogs(query);
  }
}
