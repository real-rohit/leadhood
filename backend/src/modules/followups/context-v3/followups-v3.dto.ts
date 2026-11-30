import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { FOLLOWUPS_V3_LIMITS, LOST_REASONS } from './contracts.js';

const L = FOLLOWUPS_V3_LIMITS;

export class FollowupsV3SettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsBoolean() contextDrafts?: boolean;
  @IsOptional() @IsBoolean() truthfulTemplates?: boolean;
  @IsOptional() @IsBoolean() bestTime?: boolean;
  @IsOptional() @IsBoolean() promisedTimes?: boolean;
  @IsOptional() @IsBoolean() handoverContext?: boolean;
  @IsOptional() @IsBoolean() holdingLine?: boolean;
  @IsOptional() @IsBoolean() hotLeadAlert?: boolean;
  @IsOptional() @IsBoolean() lostReasons?: boolean;
  @IsOptional() @IsBoolean() winBack?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.winBackDailyCap[0])
  @Max(L.winBackDailyCap[1])
  winBackDailyCap?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.winBackMinPriceDropPercent[0])
  @Max(L.winBackMinPriceDropPercent[1])
  winBackMinPriceDropPercent?: number;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(L.winBackCooldownDays[0])
  @Max(L.winBackCooldownDays[1])
  winBackCooldownDays?: number;
}

export class LostReasonDto {
  @IsIn([...LOST_REASONS]) reason!: string;
  @IsOptional() @IsString() @MaxLength(300) detail?: string;
}

export class WinbackDecideDto {
  @IsArray() @ArrayMaxSize(200) @IsUUID('4', { each: true }) ids!: string[];
  @IsIn(['approve', 'reject']) action!: 'approve' | 'reject';
  /** Edited message text per proposal id (optional). */
  @IsOptional() @IsObject() messages?: Record<string, string>;
}

export class WinbackScanDto {
  @IsOptional() @IsBoolean() dryRun?: boolean;
}

export class MarketChangeDto {
  @IsString() @MaxLength(120) city!: string;
  @IsString() @MaxLength(500) note!: string;
}

export class DraftPreviewDto {
  @IsOptional() @IsString() @MaxLength(300) trueReason?: string;
}
