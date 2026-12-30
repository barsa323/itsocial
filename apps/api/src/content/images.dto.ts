import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IMAGE_ALT_MAX, IMAGE_MAX_BYTES, IMAGE_TYPES, type ImageContentType } from '@itp/types';
import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';

const CONTENT_TYPES = Object.keys(IMAGE_TYPES) as ImageContentType[];

export class ImageUploadUrlDto {
  @ApiProperty({ enum: CONTENT_TYPES })
  @IsString()
  contentType!: string;

  @ApiProperty({
    description: 'Байтаар. Хуулах хүсэлт яг энэ хэмжээтэй байх ёстой',
    maximum: IMAGE_MAX_BYTES,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  size!: number;
}

/** One image of a post, in the order the post shows them. */
export class PostImageInputDto {
  @ApiProperty({ description: 'POST /images/upload-url-ийн буцаасан id' })
  @IsUUID()
  id!: string;

  @ApiPropertyOptional({ description: 'Зургийн тайлбар (alt)', maxLength: IMAGE_ALT_MAX })
  @IsOptional()
  @IsString()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @MaxLength(IMAGE_ALT_MAX)
  alt?: string;
}

/** The type is checked in the service, so a wrong one answers IMAGE_TYPE_NOT_ALLOWED. */
export const isImageContentType = (value: string): value is ImageContentType =>
  (CONTENT_TYPES as string[]).includes(value);
