import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { AnswerView } from '@itp/types';
import { type AuthContext, CurrentAuth, MemberOnly } from '../auth/access.decorators';
import { AnswersService } from './answers.service';
import { AnswerBodyDto } from './content.dto';

const uuid = new ParseUUIDPipe();

@ApiTags('content')
@MemberOnly()
@Controller('answers/:id')
export class AnswersController {
  constructor(private readonly answers: AnswersService) {}

  @Patch()
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Body() body: AnswerBodyDto,
  ): Promise<AnswerView> {
    return this.answers.update(id, auth.userId, body.body);
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string): Promise<void> {
    return this.answers.remove(id, auth.userId);
  }

  /** Only the author of the question. Choosing another answer moves the mark. */
  @Post('accept')
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentAuth() auth: AuthContext,
    @Param('id', uuid) id: string,
  ): Promise<{ acceptedAnswerId: string }> {
    return this.answers.accept(id, auth.userId);
  }

  @Delete('accept')
  @HttpCode(HttpStatus.NO_CONTENT)
  unaccept(@CurrentAuth() auth: AuthContext, @Param('id', uuid) id: string): Promise<void> {
    return this.answers.unaccept(id, auth.userId);
  }
}
