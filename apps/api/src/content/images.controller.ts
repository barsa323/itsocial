import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { ImageUploadTarget, ImageView } from '@itp/types';
import { type AuthContext, CurrentAuth, MemberOnly } from '../auth/access.decorators';
import { ImageUploadUrlDto } from './images.dto';
import { ImagesService } from './images.service';

const uuid = new ParseUUIDPipe();

/** Images for posts (DECISIONS.md, Z1). Members only; each image is seen here only by its owner. */
@ApiTags('content')
@Controller('images')
export class ImagesController {
  constructor(private readonly images: ImagesService) {}

  @MemberOnly()
  @Post('upload-url')
  @HttpCode(HttpStatus.OK)
  uploadUrl(
    @CurrentAuth() auth: AuthContext,
    @Body() body: ImageUploadUrlDto,
  ): Promise<ImageUploadTarget> {
    return this.images.uploadUrl(auth, body);
  }

  @MemberOnly()
  @Post(':id/complete')
  @HttpCode(HttpStatus.OK)
  complete(@Param('id', uuid) id: string, @CurrentAuth() auth: AuthContext): Promise<ImageView> {
    return this.images.complete(id, auth);
  }

  @MemberOnly()
  @Get(':id')
  get(@Param('id', uuid) id: string, @CurrentAuth() auth: AuthContext): Promise<ImageView> {
    return this.images.get(id, auth);
  }

  @MemberOnly()
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', uuid) id: string, @CurrentAuth() auth: AuthContext): Promise<void> {
    return this.images.remove(id, auth);
  }
}
