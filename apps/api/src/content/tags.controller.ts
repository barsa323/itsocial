import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { TagView } from '@itp/types';
import { Public } from '../auth/access.decorators';
import { TagSearchQueryDto } from './content.dto';
import { TagsService } from './tags.service';

@ApiTags('content')
@Public()
@Controller('tags')
export class TagsController {
  constructor(private readonly tags: TagsService) {}

  @Get()
  search(@Query() query: TagSearchQueryDto): Promise<TagView[]> {
    return this.tags.search(query.q);
  }

  @Get(':name')
  get(@Param('name') name: string): Promise<TagView> {
    return this.tags.get(name);
  }
}
