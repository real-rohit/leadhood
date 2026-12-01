import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import type { SocialChannel } from '../../../core/database/schema/social.js';

export class PostingTimeDto {
  @IsInt()
  @Min(0)
  @Max(6)
  @IsOptional()
  weekday?: number;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  time!: string;
}

export class TargetRefDto {
  @IsIn(['facebook', 'instagram', 'linkedin', 'youtube'])
  channel!: SocialChannel;

  @IsUUID()
  instanceId!: string;
}

export class ContentStrategyDto {
  @IsInt()
  @Min(0)
  @Max(14)
  @IsOptional()
  postsPerWeek?: number;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  formats?: string[];

  @IsObject()
  @IsOptional()
  formatWeights?: Record<string, number>;

  @IsArray()
  @ArrayMaxSize(21)
  @ValidateNested({ each: true })
  @Type(() => PostingTimeDto)
  @IsOptional()
  postingTimes?: PostingTimeDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TargetRefDto)
  @IsOptional()
  defaultTargets?: TargetRefDto[] | null;

  @IsString()
  @MaxLength(120)
  @IsOptional()
  language?: string;

  @IsString()
  @MaxLength(2000)
  @IsOptional()
  voiceNotes?: string;

  @IsString()
  @MaxLength(2000)
  @IsOptional()
  currentOffers?: string;

  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @IsOptional()
  hashtags?: string[];

  @IsInt()
  @Min(0)
  @Max(30)
  @IsOptional()
  maxHashtags?: number;

  @IsInt()
  @Min(0)
  @Max(10)
  @IsOptional()
  maxEmoji?: number;
}

export class UpdateContentProfileDto {
  @ValidateNested()
  @Type(() => ContentStrategyDto)
  @IsOptional()
  strategy?: ContentStrategyDto;

  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @IsOptional()
  bannedPhrases?: string[];

  @IsNumber()
  @Min(0)
  @Max(10000)
  @IsOptional()
  monthlyBudgetUsd?: number;

  @IsBoolean()
  @IsOptional()
  autoPlan?: boolean;
}

export class AddVoiceExampleDto {
  @IsString()
  @MaxLength(2200)
  text!: string;
}

export class PlanRunDto {
  @IsInt()
  @Min(1)
  @Max(28)
  @IsOptional()
  days?: number;

  @IsInt()
  @Min(1)
  @Max(14)
  @IsOptional()
  count?: number;
}

export class DraftOneDto {
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  brief?: string;

  @IsString()
  @IsOptional()
  format?: string;
}

export class RewriteDto {
  @IsString()
  @MaxLength(5000)
  caption!: string;

  @IsString()
  @MaxLength(300)
  instruction!: string;
}
