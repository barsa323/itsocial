import {
  Body,
  Controller,
  Delete,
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
import type {
  AppDetail,
  AppSummary,
  AppVersionView,
  DownloadLink,
  Page,
  UploadTarget,
} from '@itp/types';
import {
  type AuthContext,
  CurrentAuth,
  MemberOnly,
  OptionalAuth,
  Public,
  RequireRoles,
} from '../auth/access.decorators';
import { AppsService } from './apps.service';
import {
  CreateAppDto,
  CreateVersionDto,
  GithubLinkDto,
  ListAppsQueryDto,
  UpdateAppDto,
  UploadUrlDto,
} from './apps.dto';
import { DownloadsService } from './downloads.service';
import { VersionsService } from './versions.service';

const uuid = new ParseUUIDPipe();

/** Apps, versions, files and downloads (B: `apps` module). */
@ApiTags('apps')
@Controller()
export class AppsController {
  constructor(
    private readonly apps: AppsService,
    private readonly versions: VersionsService,
    private readonly downloads: DownloadsService,
  ) {}

  @Public()
  @Get('apps')
  list(@Query() query: ListAppsQueryDto): Promise<Page<AppSummary>> {
    return this.apps.list(query);
  }

  /** Developer role: verified email, name, bio and at least one skill (approval item 9). */
  @RequireRoles('developer')
  @Post('apps')
  create(@CurrentAuth() auth: AuthContext, @Body() body: CreateAppDto): Promise<AppDetail> {
    return this.apps.create(auth.userId, body);
  }

  @MemberOnly()
  @Get('me/apps')
  mine(@CurrentAuth() auth: AuthContext): Promise<AppSummary[]> {
    return this.apps.mine(auth.userId);
  }

  @Public()
  @Get('apps/:slug')
  detail(@Param('slug') slug: string, @OptionalAuth() auth?: AuthContext): Promise<AppDetail> {
    return this.apps.detail(slug, auth);
  }

  @MemberOnly()
  @Patch('apps/:slug')
  update(
    @Param('slug') slug: string,
    @CurrentAuth() auth: AuthContext,
    @Body() body: UpdateAppDto,
  ): Promise<AppDetail> {
    return this.apps.update(slug, auth, body);
  }

  @MemberOnly()
  @Post('apps/:id/versions')
  createVersion(
    @Param('id', uuid) id: string,
    @CurrentAuth() auth: AuthContext,
    @Body() body: CreateVersionDto,
  ): Promise<AppVersionView> {
    return this.versions.create(id, auth, body);
  }

  @MemberOnly()
  @Post('versions/:id/upload-url')
  @HttpCode(HttpStatus.OK)
  uploadUrl(
    @Param('id', uuid) id: string,
    @CurrentAuth() auth: AuthContext,
    @Body() body: UploadUrlDto,
  ): Promise<UploadTarget> {
    return this.versions.uploadUrl(id, auth, body);
  }

  @MemberOnly()
  @Post('versions/:id/github-link')
  @HttpCode(HttpStatus.OK)
  githubLink(
    @Param('id', uuid) id: string,
    @CurrentAuth() auth: AuthContext,
    @Body() body: GithubLinkDto,
  ): Promise<AppVersionView> {
    return this.versions.githubLink(id, auth, body);
  }

  @MemberOnly()
  @Post('versions/:id/submit')
  @HttpCode(HttpStatus.OK)
  submit(@Param('id', uuid) id: string, @CurrentAuth() auth: AuthContext): Promise<AppVersionView> {
    return this.versions.submit(id, auth);
  }

  @MemberOnly()
  @Post('versions/:id/retry')
  @HttpCode(HttpStatus.OK)
  retry(@Param('id', uuid) id: string, @CurrentAuth() auth: AuthContext): Promise<AppVersionView> {
    return this.versions.retry(id, auth);
  }

  @MemberOnly()
  @Delete('files/:id')
  deleteFile(
    @Param('id', uuid) id: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<AppVersionView> {
    return this.versions.deleteFile(id, auth);
  }

  @MemberOnly()
  @Post('files/:id/download-url')
  @HttpCode(HttpStatus.OK)
  downloadUrl(
    @Param('id', uuid) id: string,
    @CurrentAuth() auth: AuthContext,
  ): Promise<DownloadLink> {
    return this.downloads.downloadUrl(id, auth);
  }
}
