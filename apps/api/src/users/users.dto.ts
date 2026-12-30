import { ApiPropertyOptional } from '@nestjs/swagger';
import { SKILLS_MAX } from '@itp/types';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

/** Only a GitHub profile address, so moderators can check it when verifying a developer. */
export const GITHUB_PROFILE_URL = /^https:\/\/github\.com\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/?$/;

/**
 * Fields a user may change on their own profile. Anything else in the body (an id, a username,
 * roles) is rejected with 400 by the global validation pipe.
 */
export class UpdateProfileDto {
  @ApiPropertyOptional({ maxLength: 80 })
  @IsOptional()
  @IsString()
  @Length(1, 80)
  displayName?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  bio?: string;

  @ApiPropertyOptional({ type: [String], maxItems: SKILLS_MAX })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SKILLS_MAX)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  skills?: string[];

  @ApiPropertyOptional({ nullable: true, example: 'https://github.com/bat' })
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @Matches(GITHUB_PROFILE_URL)
  githubUrl?: string | null;
}
