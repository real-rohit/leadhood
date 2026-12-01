import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNumber,
  ValidateNested,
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
import {
  PLAYBOOK_CAP_MAX,
  PLAYBOOK_CAP_MIN,
  TEACH_INPUT_KINDS,
} from '../contracts.js';

export class LearningSettingsDto {
  @IsOptional() @IsIn(['owner', 'owner_admin']) tier2Approvers?:
    'owner' | 'owner_admin';
  @IsOptional() @IsBoolean() tier1AutoApply?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(PLAYBOOK_CAP_MIN)
  @Max(PLAYBOOK_CAP_MAX)
  playbookCap?: number;
  @IsOptional() @IsBoolean() crossBusinessLearning?: boolean;
}

export class TeachDto {
  @IsIn(TEACH_INPUT_KINDS) inputKind!: string;
  @IsString() @MaxLength(8000) text!: string;
  @IsOptional() @IsUUID() messageId?: string;
  @IsOptional() @IsString() @MaxLength(8000) correctedText?: string;
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @IsArray() evidence?: Array<{
    kind: string;
    id: string;
    note?: string;
  }>;
  /** What the preview showed (and the person confirmed or edited). */
  @IsOptional() @IsObject() understood?: Record<string, any>;
  @IsOptional() @IsBoolean() approveNow?: boolean;
}

export class ApproveDto {
  @IsOptional() @IsObject() edit?: Record<string, any>;
  @IsOptional() @IsUUID() retireItemId?: string;
  /** 'live', 'shadow' or a percent (1 – 100). */
  @IsOptional() rollout?: 'live' | 'shadow' | number;
  @IsOptional() @IsUUID() evaluationId?: string;
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}

export class ReasonDto {
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}

export class DeferDto extends ReasonDto {
  @IsOptional() @IsString() reviewAt?: string;
}

export class ResolveConflictDto {
  @IsIn(['keep_existing', 'use_new', 'both']) decision!:
    'keep_existing' | 'use_new' | 'both';
  @IsOptional() @IsUUID() retireItemId?: string;
}

export class RolloutDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(100) percent!: number;
}

export class MapLegacyDto {
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(2000) limit?: number;
}

// ───────────── F5: direct briefing / handbook editing ─────────────

export class BrainTopicDto {
  @IsString()
  @MaxLength(60)
  topic!: string;
  @IsString()
  @MaxLength(160)
  title!: string;
  @IsString()
  @MaxLength(4000)
  body!: string;
}

export class BrainFactDto {
  @IsString()
  @MaxLength(80)
  key!: string;
  @IsString()
  @MaxLength(300)
  value!: string;
}

export class BrainContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;
  @IsString()
  @MaxLength(30)
  phone!: string;
  @IsOptional()
  @IsString()
  @MaxLength(60)
  role?: string;
}

export class BrainTextDto {
  @IsOptional()
  @IsString()
  @MaxLength(14000)
  briefing?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => BrainTopicDto)
  handbook?: BrainTopicDto[];
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => BrainFactDto)
  businessFacts?: BrainFactDto[];
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  hardPolicySummary?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => BrainContactDto)
  teamContacts?: BrainContactDto[];
}

export class BrainSaveDto extends BrainTextDto {
  @IsString()
  @MaxLength(1000)
  changeSummary!: string;
  @IsString()
  @IsIn(['draft', 'shadow', 'live'])
  mode!: 'draft' | 'shadow' | 'live';
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  rolloutPercent?: number;
}

export class BrainTestDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(4)
  @Max(40)
  limit?: number;
  @Type(() => Number)
  @IsNumber()
  @Min(0.5)
  @Max(25)
  budgetUsd!: number;
  @IsOptional()
  @IsBoolean()
  estimateOnly?: boolean;
}

export class BriefingEditDto {
  @IsString()
  @IsIn(['briefing', 'handbook'])
  target!: 'briefing' | 'handbook';
  @IsOptional()
  @IsString()
  @MaxLength(60)
  topic?: string;
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;
  @IsString()
  @MaxLength(14000)
  before!: string;
  @IsString()
  @MaxLength(14000)
  after!: string;
  @IsString()
  @MaxLength(2000)
  reason!: string;
}
