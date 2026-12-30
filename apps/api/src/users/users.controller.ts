import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { CurrentUser, PublicProfile } from '@itp/types';
import {
  Authenticated,
  type AuthContext,
  CurrentAuth,
  MemberOnly,
  Public,
} from '../auth/access.decorators';
import { UpdateProfileDto } from './users.dto';
import { UsersService } from './users.service';

@ApiTags('users')
@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Authenticated()
  @Get('me')
  me(@CurrentAuth() auth: AuthContext): Promise<CurrentUser> {
    return this.users.getCurrentUser(auth.userId, auth.mfa);
  }

  /** Edits the caller's own profile. There is no route that edits someone else's profile. */
  @MemberOnly()
  @Patch('me')
  update(@CurrentAuth() auth: AuthContext, @Body() body: UpdateProfileDto): Promise<CurrentUser> {
    return this.users.updateProfile(auth.userId, body, auth.mfa);
  }

  @MemberOnly()
  @Post('me/developer')
  @HttpCode(HttpStatus.OK)
  becomeDeveloper(@CurrentAuth() auth: AuthContext): Promise<CurrentUser> {
    return this.users.becomeDeveloper(auth.userId, auth.mfa);
  }

  @Public()
  @Get('users/:username')
  profile(@Param('username') username: string): Promise<PublicProfile> {
    return this.users.getPublicProfile(username.toLowerCase());
  }
}
