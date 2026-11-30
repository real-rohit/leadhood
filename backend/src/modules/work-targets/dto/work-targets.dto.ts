import {
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export const WORK_TARGET_METRICS = [
  'calls',
  'leads_contacted',
  'tasks_completed',
  'messages_sent',
] as const;

/** Metrics used for agent comparison (daily commit + manager work given). */
export const WORK_TARGET_COMPARISON_METRICS = [
  'calls',
  'tasks_completed',
] as const;

export type WorkTargetMetric = (typeof WORK_TARGET_METRICS)[number];

export const WORK_TARGET_PERIODS = ['day', 'week'] as const;
export type WorkTargetPeriodType = (typeof WORK_TARGET_PERIODS)[number];

export class WorkTargetQueryDto {
  @IsOptional()
  @IsIn(WORK_TARGET_PERIODS)
  periodType?: WorkTargetPeriodType = 'day';

  /** ISO date or datetime — anchors the period in IST */
  @IsOptional()
  @IsString()
  from?: string;

  @IsOptional()
  @IsString()
  userId?: string;
}

export class WorkTargetItemDto {
  @IsIn(WORK_TARGET_COMPARISON_METRICS)
  metric!: (typeof WORK_TARGET_COMPARISON_METRICS)[number];

  @Type(() => Number)
  @IsInt()
  @Min(0)
  targetValue!: number;
}

export class UpsertWorkTargetsDto {
  @IsIn(WORK_TARGET_PERIODS)
  periodType!: WorkTargetPeriodType;

  @IsOptional()
  @IsString()
  from?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkTargetItemDto)
  targets!: WorkTargetItemDto[];
}
