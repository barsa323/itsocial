import { Body, Controller, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { GRANTABLE_ROLES, type GrantableRole } from '@itp/types';
import { IsIn, IsString, Length } from 'class-validator';
import { type AuthContext, CurrentAuth, RequireMfa, RequireRoles } from '../auth/access.decorators';
import { AdminRolesService } from './admin-roles.service';

export class RoleChangeDto {
  @ApiProperty({ enum: GRANTABLE_ROLES })
  @IsIn(GRANTABLE_ROLES)
  role!: GrantableRole;

  @ApiProperty({ description: 'Шалтгаан. audit_logs-д хадгалагдана', minLength: 3 })
  @IsString()
  @Length(3, 1000)
  reason!: string;
}

/** Moderators and platform admins, after a two-factor check. Every change is audit-logged. */
@ApiTags('admin')
@RequireRoles('moderator', 'platform_admin')
@RequireMfa()
@Controller('admin/users/:id/roles')
export class AdminController {
  constructor(private readonly roles: AdminRolesService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  grant(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: RoleChangeDto,
  ): Promise<{ changed: boolean }> {
    return this.roles.grant({
      actorId: auth.userId,
      actorRoles: auth.roles,
      targetId: id,
      role: body.role,
      reason: body.reason,
    });
  }

  @Post('revoke')
  @HttpCode(HttpStatus.OK)
  revoke(
    @CurrentAuth() auth: AuthContext,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() body: RoleChangeDto,
  ): Promise<{ changed: boolean }> {
    return this.roles.revoke({
      actorId: auth.userId,
      actorRoles: auth.roles,
      targetId: id,
      role: body.role,
      reason: body.reason,
    });
  }
}
