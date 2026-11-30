import {
  IsString,
  IsOptional,
  IsNumber,
  IsArray,
  ValidateNested,
  IsNotEmpty,
  IsIn,
  IsBoolean,
  IsObject,
  IsUUID,
  ValidateIf,
  MaxLength,
} from 'class-validator';
import { Type } from 'class-transformer';

const LEAD_STAGE_KINDS = ['open', 'won', 'lost', 'future'] as const;

/**
 * AI orchestration redesign — exposes ai-orchestration-redesign/06-current-state-and-resume-guide.md
 * §3's Phase 3 exit_criteria for real configuration (see §10g: neither had a
 * DTO/service/MCP path before this, despite both being live-read by the turn loop already).
 */
export class ExitCriterionDto {
  @IsString()
  @IsNotEmpty()
  key!: string;

  @IsString()
  @IsNotEmpty()
  label!: string;
}

const PROGRESSION_TRIGGERS = [
  'first_customer_reply',
  'memory_qualified',
  'sales_intent',
  'nurture_intent',
  'keyword_any',
  'artifact_sent',
  'artifact_accepted',
  'artifact_rejected',
  'outcome',
] as const;

export class CreateLeadStageDto {
  @IsString()
  @IsNotEmpty()
  name!: string;

  @IsString()
  @IsOptional()
  slug?: string;

  @IsString()
  @IsOptional()
  color?: string;

  @IsNumber()
  @IsOptional()
  order?: number;

  @IsIn(LEAD_STAGE_KINDS)
  @IsOptional()
  kind?: (typeof LEAD_STAGE_KINDS)[number];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExitCriterionDto)
  @IsOptional()
  exitCriteria?: ExitCriterionDto[];

  @IsBoolean()
  @IsOptional()
  handoffToHuman?: boolean;

  /** §10bt: entering this stage counts as "qualified" in funnel reports. */
  @IsBoolean()
  @IsOptional()
  countsAsQualified?: boolean;

  /** §10bb: move here automatically once this stage's exit criteria are met. null clears it. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  autoAdvanceToStageId?: string | null;

  /** §10bc: what the AI should do while a lead is in this stage. null / '' clears it. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  aiInstructions?: string | null;
}

export class UpdateLeadStageDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  slug?: string;

  @IsString()
  @IsOptional()
  color?: string;

  @IsNumber()
  @IsOptional()
  order?: number;

  @IsIn(LEAD_STAGE_KINDS)
  @IsOptional()
  kind?: (typeof LEAD_STAGE_KINDS)[number];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ExitCriterionDto)
  @IsOptional()
  exitCriteria?: ExitCriterionDto[];

  @IsBoolean()
  @IsOptional()
  handoffToHuman?: boolean;

  /** §10bt: entering this stage counts as "qualified" in funnel reports. */
  @IsBoolean()
  @IsOptional()
  countsAsQualified?: boolean;

  /** §10bb: move here automatically once this stage's exit criteria are met. null clears it. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  autoAdvanceToStageId?: string | null;

  /** §10bc: what the AI should do while a lead is in this stage. null / '' clears it. */
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsString()
  @MaxLength(4000)
  aiInstructions?: string | null;
}

export class ReorderStageItemDto {
  @IsString()
  @IsNotEmpty()
  id!: string;

  @IsNumber()
  order!: number;
}

export class ReorderStagesDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ReorderStageItemDto)
  stages!: ReorderStageItemDto[];
}

export class CreateStageProgressionRuleDto {
  @IsString()
  @IsNotEmpty()
  toStageSlug!: string;

  @IsString()
  @IsOptional()
  fromStageSlug?: string | null;

  @IsIn(PROGRESSION_TRIGGERS)
  trigger!: (typeof PROGRESSION_TRIGGERS)[number];

  @IsObject()
  @IsOptional()
  config?: Record<string, unknown>;

  @IsString()
  @IsOptional()
  minConfidence?: string;

  @IsNumber()
  @IsOptional()
  priority?: number;

  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsBoolean()
  @IsOptional()
  forwardOnly?: boolean;
}

export class UpdateStageProgressionRuleDto {
  @IsString()
  @IsOptional()
  toStageSlug?: string;

  @IsString()
  @IsOptional()
  fromStageSlug?: string | null;

  @IsIn(PROGRESSION_TRIGGERS)
  @IsOptional()
  trigger?: (typeof PROGRESSION_TRIGGERS)[number];

  @IsObject()
  @IsOptional()
  config?: Record<string, unknown>;

  @IsString()
  @IsOptional()
  minConfidence?: string;

  @IsNumber()
  @IsOptional()
  priority?: number;

  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsBoolean()
  @IsOptional()
  forwardOnly?: boolean;
}

export class SeedStageProgressionRulesDto {
  @IsBoolean()
  @IsOptional()
  includeStoneTemplate?: boolean;

  @IsBoolean()
  @IsOptional()
  includeMarbleTemplate?: boolean;
}
