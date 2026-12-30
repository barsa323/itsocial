import { Controller, Get, Query, Req } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { SEARCH_QUERY_MAX, SEARCH_TYPES, type SearchResults, type SearchType } from '@itp/types';
import { IsIn, IsOptional, IsString, Length } from 'class-validator';
import type { Request } from 'express';
import { type AuthContext, OptionalAuth, Public } from '../auth/access.decorators';
import { clientKey } from '../auth/auth.service';
import { RateLimiter } from '../common/rate-limiter.service';
import { PageQueryDto } from '../content/content.dto';
import { SearchService } from './search.service';

export class SearchQueryDto extends PageQueryDto {
  @ApiProperty({ minLength: 1, maxLength: SEARCH_QUERY_MAX })
  @IsString()
  @Length(1, SEARCH_QUERY_MAX)
  q!: string;

  @ApiPropertyOptional({ enum: SEARCH_TYPES, default: 'all' })
  @IsOptional()
  @IsIn(SEARCH_TYPES)
  type?: SearchType;
}

@ApiTags('search')
@Controller('search')
export class SearchController {
  constructor(
    private readonly search: SearchService,
    private readonly limiter: RateLimiter,
  ) {}

  /** Open to visitors, so it is limited per address (the address is hashed, never stored). */
  @Public()
  @Get()
  async find(
    @Query() query: SearchQueryDto,
    @Req() req: Request,
    @OptionalAuth() auth?: AuthContext,
  ): Promise<SearchResults> {
    await this.limiter.consume(`search:ip:${clientKey(req.ip)}`, 60, 60);
    return this.search.search(query, auth?.userId);
  }
}
