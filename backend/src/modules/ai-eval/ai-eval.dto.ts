import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { GOLDEN_PATTERNS } from './core/eval.types.js';

/** Start (or estimate) a golden-set run. Every field is optional; defaults: recorded path, all scenarios, 3 repeats, 10 USD. */
export class StartEvalDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  replyPath?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(GOLDEN_PATTERNS.length)
  @IsIn([...GOLDEN_PATTERNS], { each: true })
  patterns?: string[];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  repeats?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(25)
  budgetUsd?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
