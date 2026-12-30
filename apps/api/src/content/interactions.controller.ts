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
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  COMMENTABLE_SEGMENTS,
  type CommentView,
  type Page,
  REACTABLE_SEGMENTS,
  REACTION_KINDS,
  type ReactionKind,
  type ReactionState,
} from '@itp/types';
import {
  type AuthContext,
  CurrentAuth,
  MemberOnly,
  OptionalAuth,
  Public,
} from '../auth/access.decorators';
import { AppException } from '../common/api-exception.filter';
import { CommentsService } from './comments.service';
import { CommentBodyDto, PageQueryDto } from './content.dto';
import { ReactionsService } from './reactions.service';
import { TargetsService } from './targets.service';

const uuid = new ParseUUIDPipe();

function parseKind(kind: string): ReactionKind {
  if (!(REACTION_KINDS as readonly string[]).includes(kind)) {
    throw new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND');
  }
  return kind as ReactionKind;
}

/** /{type}/{id}/comments and /{type}/{id}/reactions/{kind} (A7). */
@ApiTags('content')
@Controller()
export class InteractionsController {
  constructor(
    private readonly targets: TargetsService,
    private readonly comments: CommentsService,
    private readonly reactions: ReactionsService,
  ) {}

  @Public()
  @Get(':type/:id/comments')
  async listComments(
    @Param('type') type: string,
    @Param('id', uuid) id: string,
    @Query() query: PageQueryDto,
    @OptionalAuth() auth?: AuthContext,
  ): Promise<Page<CommentView>> {
    const target = await this.targets.resolve(
      this.targets.parseSegment(type, COMMENTABLE_SEGMENTS),
      id,
    );
    return this.comments.list(target, query, auth?.userId);
  }

  @MemberOnly()
  @Post(':type/:id/comments')
  async comment(
    @CurrentAuth() auth: AuthContext,
    @Param('type') type: string,
    @Param('id', uuid) id: string,
    @Body() body: CommentBodyDto,
  ): Promise<CommentView> {
    const target = await this.targets.resolve(
      this.targets.parseSegment(type, COMMENTABLE_SEGMENTS),
      id,
    );
    return this.comments.create(target, auth.userId, body.body);
  }

  @MemberOnly()
  @Delete('comments/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeComment(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string): Promise<void> {
    return this.comments.remove(id, auth.userId);
  }

  @MemberOnly()
  @Put(':type/:id/reactions/:kind')
  async react(
    @CurrentAuth() auth: AuthContext,
    @Param('type') type: string,
    @Param('id', uuid) id: string,
    @Param('kind') kind: string,
  ): Promise<ReactionState> {
    const reaction = parseKind(kind);
    const target = await this.targets.resolve(
      this.targets.parseSegment(type, REACTABLE_SEGMENTS),
      id,
    );
    return this.reactions.add(auth.userId, target, reaction);
  }

  @MemberOnly()
  @Delete(':type/:id/reactions/:kind')
  async unreact(
    @CurrentAuth() auth: AuthContext,
    @Param('type') type: string,
    @Param('id', uuid) id: string,
    @Param('kind') kind: string,
  ): Promise<ReactionState> {
    const reaction = parseKind(kind);
    const target = await this.targets.resolve(
      this.targets.parseSegment(type, REACTABLE_SEGMENTS),
      id,
    );
    return this.reactions.remove(auth.userId, target, reaction);
  }
}
