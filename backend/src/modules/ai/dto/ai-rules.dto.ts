import {
  IsString,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  IsNumber,
  IsIn,
  IsArray,
} from 'class-validator';
import { RULE_AUDIENCES, type RuleAudience } from '../../../core/database/schema/ai_training.js';

export class CreateAiRuleDto {
  @IsString()
  @IsNotEmpty()
  category!: string;

  @IsString()
  @IsNotEmpty()
  ruleName!: string;

  @IsString()
  @IsNotEmpty()
  content!: string;

  @IsNumber()
  @IsOptional()
  priority?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsOptional()
  tags?: string[];

  @IsBoolean()
  @IsOptional()
  isGlobal?: boolean;

  /** all | domestic | international — who the rule is for (country gating reads only this). */
  @IsIn(RULE_AUDIENCES as unknown as string[])
  @IsOptional()
  audience?: RuleAudience;

  /** Customer type (segment) slugs the rule applies to; [] / omitted = every type. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  customerTypes?: string[];
}

export class UpdateAiRuleDto {
  @IsString()
  @IsOptional()
  category?: string;

  @IsString()
  @IsOptional()
  ruleName?: string;

  @IsString()
  @IsOptional()
  content?: string;

  @IsNumber()
  @IsOptional()
  priority?: number;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsOptional()
  tags?: string[];

  @IsBoolean()
  @IsOptional()
  isGlobal?: boolean;

  /** all | domestic | international — who the rule is for (country gating reads only this). */
  @IsIn(RULE_AUDIENCES as unknown as string[])
  @IsOptional()
  audience?: RuleAudience;

  /** Customer type (segment) slugs the rule applies to; [] / omitted = every type. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  customerTypes?: string[];
}

export class UpdateReviewDto {
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  proposedRule?: string;

  @IsString()
  @IsOptional()
  ruleName?: string;

  @IsString()
  @IsOptional()
  category?: string;

  @IsNumber()
  @IsOptional()
  priority?: number;

  @IsBoolean()
  @IsOptional()
  isCoreRule?: boolean;

  @IsIn(RULE_AUDIENCES as unknown as string[])
  @IsOptional()
  audience?: RuleAudience;
}

export class RefineRuleDto {
  @IsString()
  @IsOptional() // Might be empty if creating a new rule via AI
  ruleText?: string;

  @IsString()
  @IsNotEmpty()
  refinementInstruction!: string;
}
