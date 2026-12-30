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
import type { AnswerView, Page, PostDetail, PostSummary } from '@itp/types';
import {
  type AuthContext,
  CurrentAuth,
  MemberOnly,
  OptionalAuth,
  Public,
} from '../auth/access.decorators';
import { AppException } from '../common/api-exception.filter';
import { AnswersService } from './answers.service';
import {
  AnswerBodyDto,
  CreatePostDto,
  FeedQueryDto,
  ListPostsQueryDto,
  PageQueryDto,
  UpdatePostDto,
} from './content.dto';
import { PostsService } from './posts.service';

const uuid = new ParseUUIDPipe();

@ApiTags('content')
@Controller()
export class PostsController {
  constructor(
    private readonly posts: PostsService,
    private readonly answers: AnswersService,
  ) {}

  /** latest: everything, newest first. following: the viewer's own circle (sign-in needed). */
  @Public()
  @Get('feed')
  feed(
    @Query() query: FeedQueryDto,
    @OptionalAuth() auth?: AuthContext,
  ): Promise<Page<PostSummary>> {
    if (query.tab === 'following') {
      if (!auth) throw new AppException(HttpStatus.UNAUTHORIZED, 'UNAUTHORIZED');
      return this.posts.list({ followedBy: auth.userId }, query, auth.userId);
    }
    return this.posts.list({}, query, auth?.userId);
  }

  @Public()
  @Get('posts')
  list(
    @Query() query: ListPostsQueryDto,
    @OptionalAuth() auth?: AuthContext,
  ): Promise<Page<PostSummary>> {
    return this.posts.list(
      {
        type: query.type,
        tagName: query.tag,
        authorUsername: query.author,
        unanswered: query.unanswered,
      },
      query,
      auth?.userId,
    );
  }

  @MemberOnly()
  @Post('posts')
  create(@CurrentAuth() auth: AuthContext, @Body() body: CreatePostDto): Promise<PostDetail> {
    return this.posts.create(auth.userId, body);
  }

  @Public()
  @Get('posts/:id')
  get(@Param('id', uuid) id: string, @OptionalAuth() auth?: AuthContext): Promise<PostDetail> {
    return this.posts.get(id, auth?.userId);
  }

  @MemberOnly()
  @Patch('posts/:id')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() body: UpdatePostDto,
  ): Promise<PostDetail> {
    return this.posts.update(id, auth.userId, body);
  }

  @MemberOnly()
  @Delete('posts/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string): Promise<void> {
    return this.posts.remove(id, auth.userId);
  }

  @Public()
  @Get('posts/:id/answers')
  listAnswers(
    @Param('id', uuid) id: string,
    @Query() query: PageQueryDto,
    @OptionalAuth() auth?: AuthContext,
  ): Promise<Page<AnswerView>> {
    return this.answers.list(id, query, auth?.userId);
  }

  @MemberOnly()
  @Post('posts/:id/answers')
  answer(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() body: AnswerBodyDto,
  ): Promise<AnswerView> {
    return this.answers.create(id, auth.userId, body.body);
  }
}
