import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { BRAIN_V3_EFFORTS, BRAIN_V3_MODES } from '../contracts.js';
import { BRAIN_V3_MODELS } from '../brain-v3-flag.util.js';

export class BrainV3SettingsDto {
  @IsOptional()
  @IsString()
  @IsIn(BRAIN_V3_MODES)
  mode?: string;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  rolloutPercent?: number;
  @IsOptional()
  @IsString()
  @IsIn(BRAIN_V3_MODELS)
  model?: string;
  @IsOptional()
  @IsString()
  @IsIn(BRAIN_V3_EFFORTS)
  effort?: string;
  /** F4: rate on request raises a rate request instead of a hand-over. */
  @IsOptional()
  @IsBoolean()
  rateRequests?: boolean;
  @IsOptional()
  @IsBoolean()
  showRateRanges?: boolean;
  /** whatsapp_groups.id, '' = no group. */
  @IsOptional()
  @IsString()
  @MaxLength(36)
  rateRequestGroupId?: string;
  /** F7: the old AI answers a turn the new AI could not answer. */
  @IsOptional()
  @IsBoolean()
  oldAiFallback?: boolean;
}
