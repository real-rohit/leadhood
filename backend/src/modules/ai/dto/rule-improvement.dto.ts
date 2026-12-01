import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { RULE_REVIEW_ACTIONS } from '../utils/rule-review.util.js';

export class RuleAutoApproveDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  categories?: string[];

  @IsOptional()
  @IsArray()
  @IsIn(RULE_REVIEW_ACTIONS as unknown as string[], { each: true })
  actions?: ('create' | 'update' | 'merge' | 'deactivate')[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  minFixRate?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  maxRegressions?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(50)
  dailyMax?: number;
}

/** PUT /ai/settings/rule-improvement — only the fields sent change. */
export class RuleImprovementSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(200)
  maxCoreRules?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  ruleReplayDailyCap?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => RuleAutoApproveDto)
  ruleAutoApprove?: RuleAutoApproveDto;
}

/** POST /ai/rules/check-conflicts — the checks a proposal would get, without creating one. */
export class CheckRuleConflictsDto {
  @IsString()
  @MaxLength(4000)
  ruleText!: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  ruleName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @IsOptional()
  @IsIn(RULE_REVIEW_ACTIONS as unknown as string[])
  action?: 'create' | 'update' | 'merge' | 'deactivate';

  @IsOptional()
  @IsString()
  targetRuleId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  mergeRuleIds?: string[];

  @IsOptional()
  @IsBoolean()
  isCoreRule?: boolean;
}
