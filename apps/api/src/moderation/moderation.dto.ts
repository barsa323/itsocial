import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  MODERATION_ACTIONS,
  MODERATION_REASON_MAX,
  MODERATION_REASON_MIN,
  MODERATION_TARGET_TYPES,
  type ModerationAction,
  type ModerationTargetType,
  REPORT_CLOSE_STATUSES,
  REPORT_DETAILS_MAX,
  REPORT_LIST_STATUSES,
  REPORT_REASONS,
  REPORT_TARGET_TYPES,
  type ReportCloseStatus,
  type ReportListStatus,
  type ReportReason,
  type ReportTargetType,
} from '@itp/types';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';
import { PageQueryDto } from '../content/content.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
const NOT_BLANK = /\S/;

export class CreateReportDto {
  @ApiProperty({ enum: REPORT_TARGET_TYPES })
  @IsIn(REPORT_TARGET_TYPES)
  targetType!: ReportTargetType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  targetId!: string;

  @ApiProperty({ enum: REPORT_REASONS })
  @IsIn(REPORT_REASONS)
  reason!: ReportReason;

  @ApiPropertyOptional({ maxLength: REPORT_DETAILS_MAX, description: 'Нэмэлт тайлбар' })
  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(REPORT_DETAILS_MAX)
  details?: string;
}

/** A reason is required for every moderator action and every closed report. */
class ReasonDto {
  @ApiProperty({
    minLength: MODERATION_REASON_MIN,
    maxLength: MODERATION_REASON_MAX,
    description: 'Шалтгаан. audit_logs-д хадгалагдана',
  })
  @IsString()
  @Transform(trim)
  @Length(MODERATION_REASON_MIN, MODERATION_REASON_MAX)
  @Matches(NOT_BLANK)
  reason!: string;
}

export class ModerationActionDto extends ReasonDto {
  @ApiProperty({ enum: MODERATION_ACTIONS })
  @IsIn(MODERATION_ACTIONS)
  action!: ModerationAction;

  @ApiProperty({ enum: MODERATION_TARGET_TYPES })
  @IsIn(MODERATION_TARGET_TYPES)
  targetType!: ModerationTargetType;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  targetId!: string;
}

export class CloseReportDto extends ReasonDto {
  @ApiProperty({ enum: REPORT_CLOSE_STATUSES })
  @IsIn(REPORT_CLOSE_STATUSES)
  status!: ReportCloseStatus;
}

export class ListReportsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ enum: REPORT_LIST_STATUSES, default: 'open' })
  @IsOptional()
  @IsIn(REPORT_LIST_STATUSES)
  status?: ReportListStatus;
}

export class AdminUsersQueryDto {
  @ApiPropertyOptional({ description: 'Хэрэглэгчийн нэр эсвэл харагдах нэрийн хэсэг' })
  @IsOptional()
  @IsString()
  @Transform(trim)
  @MaxLength(80)
  q?: string;
}

export class AuditLogsQueryDto extends PageQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Зөвхөн энэ зүйлийн түүх' })
  @IsOptional()
  @IsUUID()
  targetId?: string;
}
