import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  APP_CATEGORIES,
  APP_DESCRIPTION_MAX,
  APP_NAME_MAX,
  APP_NAME_MIN,
  APP_SLUG_PATTERN,
  APP_SORTS,
  APP_SUMMARY_MAX,
  APP_SUMMARY_MIN,
  type AppCategory,
  type AppSort,
  CHANGELOG_MAX,
  FILE_NAME_MAX,
  FILE_PLATFORMS,
  type FilePlatform,
  GITHUB_URL_MAX,
  REJECT_REASON_MAX,
  VERSION_DECISIONS,
  VERSION_PATTERN,
  type VersionDecision,
} from '@itp/types';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { PageQueryDto } from '../content/content.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateAppDto {
  @ApiProperty({ minLength: APP_NAME_MIN, maxLength: APP_NAME_MAX })
  @IsString()
  @Transform(trim)
  @Length(APP_NAME_MIN, APP_NAME_MAX)
  name!: string;

  @ApiProperty({ description: 'Хаяг: /apps/{slug}. Дараа нь өөрчлөгдөхгүй', example: 'my-tool' })
  @IsString()
  @Matches(APP_SLUG_PATTERN)
  slug!: string;

  @ApiProperty({ minLength: APP_SUMMARY_MIN, maxLength: APP_SUMMARY_MAX })
  @IsString()
  @Transform(trim)
  @Length(APP_SUMMARY_MIN, APP_SUMMARY_MAX)
  summary!: string;

  @ApiProperty({ enum: APP_CATEGORIES })
  @IsIn(APP_CATEGORIES)
  category!: AppCategory;

  @ApiPropertyOptional({ description: 'Markdown', maxLength: APP_DESCRIPTION_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(APP_DESCRIPTION_MAX)
  description?: string;
}

export class UpdateAppDto {
  @ApiPropertyOptional({ minLength: APP_NAME_MIN, maxLength: APP_NAME_MAX })
  @IsOptional()
  @IsString()
  @Transform(trim)
  @Length(APP_NAME_MIN, APP_NAME_MAX)
  name?: string;

  @ApiPropertyOptional({ minLength: APP_SUMMARY_MIN, maxLength: APP_SUMMARY_MAX })
  @IsOptional()
  @IsString()
  @Transform(trim)
  @Length(APP_SUMMARY_MIN, APP_SUMMARY_MAX)
  summary?: string;

  @ApiPropertyOptional({ enum: APP_CATEGORIES })
  @IsOptional()
  @IsIn(APP_CATEGORIES)
  category?: AppCategory;

  @ApiPropertyOptional({ description: 'Markdown', maxLength: APP_DESCRIPTION_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(APP_DESCRIPTION_MAX)
  description?: string;
}

export class ListAppsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: APP_CATEGORIES })
  @IsOptional()
  @IsIn(APP_CATEGORIES)
  category?: AppCategory;

  @ApiPropertyOptional({ description: 'Нэр эсвэл товч тайлбараас хайна' })
  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: APP_SORTS, default: 'new' })
  @IsOptional()
  @IsIn(APP_SORTS)
  sort?: AppSort;
}

export class CreateVersionDto {
  @ApiProperty({ example: '1.0.0' })
  @IsString()
  @Matches(VERSION_PATTERN)
  version!: string;

  @ApiPropertyOptional({ maxLength: CHANGELOG_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(CHANGELOG_MAX)
  changelog?: string;
}

export class UploadUrlDto {
  @ApiProperty({ enum: FILE_PLATFORMS })
  @IsIn(FILE_PLATFORMS)
  platform!: FilePlatform;

  @ApiProperty({ example: 'my-tool-setup.exe', maxLength: FILE_NAME_MAX })
  @IsString()
  @Length(1, FILE_NAME_MAX)
  fileName!: string;

  @ApiProperty({ description: 'Байтаар. Хуулах хүсэлт яг энэ хэмжээтэй байх ёстой' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  size!: number;
}

export class GithubLinkDto {
  @ApiProperty({ enum: FILE_PLATFORMS })
  @IsIn(FILE_PLATFORMS)
  platform!: FilePlatform;

  @ApiProperty({
    description: 'GitHub төсөл эсвэл Releases хуудас. Манай сайт үүнийг шалгахгүй',
    example: 'https://github.com/bat/my-tool',
    maxLength: GITHUB_URL_MAX,
  })
  @IsString()
  @Length(1, GITHUB_URL_MAX)
  url!: string;
}

export class VersionDecisionDto {
  @ApiProperty({ enum: VERSION_DECISIONS })
  @IsIn(VERSION_DECISIONS)
  decision!: VersionDecision;

  @ApiPropertyOptional({
    description: 'Татгалзахад заавал. Хөгжүүлэгчид очно, audit_logs-д хадгалагдана',
    maxLength: REJECT_REASON_MAX,
  })
  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(REJECT_REASON_MAX)
  reason?: string;
}
