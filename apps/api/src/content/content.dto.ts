import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ANSWER_BODY_MAX,
  COMMENT_BODY_MAX,
  FEED_TABS,
  type FeedTab,
  IMAGES_PER_POST_MAX,
  PAGE_SIZE_MAX,
  POST_BODY_MAX,
  POST_TITLE_MAX,
  POST_TITLE_MIN,
  POST_TYPES,
  type PostType,
  TAGS_PER_POST_MAX,
} from '@itp/types';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PostImageInputDto } from './images.dto';

/** Rejects text that is only spaces: a title or body must say something. */
const NOT_BLANK = /\S/;

export class CreatePostDto {
  @ApiProperty({ enum: POST_TYPES })
  @IsIn(POST_TYPES)
  type!: PostType;

  @ApiProperty({ minLength: POST_TITLE_MIN, maxLength: POST_TITLE_MAX })
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @Length(POST_TITLE_MIN, POST_TITLE_MAX)
  title!: string;

  @ApiProperty({ description: 'Markdown', maxLength: POST_BODY_MAX })
  @IsString()
  @Length(1, POST_BODY_MAX)
  @Matches(NOT_BLANK)
  body!: string;

  @ApiPropertyOptional({ type: [String], maxItems: TAGS_PER_POST_MAX })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TAGS_PER_POST_MAX * 2)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional({
    type: [PostImageInputDto],
    maxItems: IMAGES_PER_POST_MAX,
    description: 'Зургууд харагдах дарааллаар. Засахад өгвөл бүхэлд нь солино',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(IMAGES_PER_POST_MAX)
  @ValidateNested({ each: true })
  @Type(() => PostImageInputDto)
  images?: PostImageInputDto[];
}

export class UpdatePostDto {
  @ApiPropertyOptional({ minLength: POST_TITLE_MIN, maxLength: POST_TITLE_MAX })
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @Length(POST_TITLE_MIN, POST_TITLE_MAX)
  title?: string;

  @ApiPropertyOptional({ maxLength: POST_BODY_MAX })
  @IsOptional()
  @IsString()
  @Length(1, POST_BODY_MAX)
  @Matches(NOT_BLANK)
  body?: string;

  @ApiPropertyOptional({ type: [String], maxItems: TAGS_PER_POST_MAX })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TAGS_PER_POST_MAX * 2)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @ApiPropertyOptional({
    type: [PostImageInputDto],
    maxItems: IMAGES_PER_POST_MAX,
    description: 'Зургууд харагдах дарааллаар. Засахад өгвөл бүхэлд нь солино',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(IMAGES_PER_POST_MAX)
  @ValidateNested({ each: true })
  @Type(() => PostImageInputDto)
  images?: PostImageInputDto[];
}

export class PageQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ maximum: PAGE_SIZE_MAX })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(PAGE_SIZE_MAX)
  limit?: number;
}

export class ListPostsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: POST_TYPES })
  @IsOptional()
  @IsIn(POST_TYPES)
  type?: PostType;

  @ApiPropertyOptional({ description: 'Шошгоны нэр' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  tag?: string;

  @ApiPropertyOptional({ description: 'Зохиогчийн хэрэглэгчийн нэр' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  author?: string;

  @ApiPropertyOptional({ description: 'Зөвхөн хариултгүй асуултууд' })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === 'true' || value === true)
  @IsBoolean()
  unanswered?: boolean;
}

export class FeedQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: FEED_TABS, default: 'latest' })
  @IsOptional()
  @IsIn(FEED_TABS)
  tab?: FeedTab;
}

export class AnswerBodyDto {
  @ApiProperty({ description: 'Markdown', maxLength: ANSWER_BODY_MAX })
  @IsString()
  @Length(1, ANSWER_BODY_MAX)
  @Matches(NOT_BLANK)
  body!: string;
}

export class CommentBodyDto {
  @ApiProperty({ description: 'Энгийн текст', maxLength: COMMENT_BODY_MAX })
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @Length(1, COMMENT_BODY_MAX)
  body!: string;
}

export class TagSearchQueryDto {
  @ApiPropertyOptional({ description: 'Нэрний эхлэл' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  q?: string;
}
