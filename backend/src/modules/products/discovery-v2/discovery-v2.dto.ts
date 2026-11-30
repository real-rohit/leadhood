import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { RERANKER_IDS } from './discovery-v2.types.js';

export class UpdateDiscoveryV2SettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsIn([...RERANKER_IDS]) reranker?: string;
  @IsOptional() @IsString() @MaxLength(64) claudeModel?: string;
  @IsOptional() @IsNumber() minConfidence?: number;
  @IsOptional() @IsNumber() rerankCandidates?: number;
  @IsOptional() @IsNumber() maxLots?: number;
  @IsOptional() @IsBoolean() priceOnRequestWithBudget?: boolean;
  @IsOptional()
  @IsIn(['show_as_unrecorded', 'exclude'])
  unrecordedAttributes?: string;
  @IsOptional() @IsBoolean() inStockOnly?: boolean;
  @IsOptional() @IsBoolean() catalogIndexEnabled?: boolean;
  @IsOptional() @IsNumber() catalogIndexMaxTokens?: number;
  @IsOptional() @IsBoolean() fallBackToOldEngine?: boolean;
}

export class ChatLineDto {
  @IsIn(['customer', 'business']) who!: 'customer' | 'business';
  @IsString() @MaxLength(1000) text!: string;
}

export class TestDiscoveryV2Dto {
  /** What the customer said (the current request). */
  @IsString() @MaxLength(600) request!: string;
  /** The search query the AI would pass; empty = the request. */
  @IsOptional() @IsString() @MaxLength(300) query?: string;
  @IsOptional() @IsString() @MaxLength(120) category?: string;
  @IsOptional() @IsString() @MaxLength(60) color?: string;
  @IsOptional() @IsNumber() maxPrice?: number;
  @IsOptional() @IsNumber() minPrice?: number;
  @IsOptional() @IsIn([...RERANKER_IDS]) reranker?: string;
  /** Earlier chat lines, oldest first. */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChatLineDto)
  earlier?: ChatLineDto[];
}
