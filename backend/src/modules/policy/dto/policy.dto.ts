import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { POLICY_KINDS } from '../../../core/database/schema/policies.js';

export class PolicyScopeDto {
  @IsOptional() @IsUUID() productId?: string | null;
  @IsOptional() @IsString() @MaxLength(255) productFamily?: string | null;
  @IsOptional() @IsString() @MaxLength(255) customerType?: string | null;
}

/** The owner-friendly save (Settings → AI → Negotiation → "Sales limits for the new chat brain"). */
export class NegotiationPolicyDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(90)
  discountLimitPercent?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) floorMinPrice?:
    number | null;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  floorMaxPercentBelowList?: number | null;
  @IsOptional() @IsString() @MaxLength(32) floorUnit?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  steps?: number[];
  @IsOptional() @IsBoolean() fullLimitNeedsTrade?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  pushesPastLimit?: number;
  @IsOptional() @IsBoolean() belowFloorAsk?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => PolicyScopeDto)
  scope?: PolicyScopeDto;
}

/** Any one kind for any scope. */
export class SetPolicyDto {
  @IsIn(POLICY_KINDS)
  kind!: (typeof POLICY_KINDS)[number];
  @IsObject() value!: Record<string, unknown>;
  @IsOptional()
  @ValidateNested()
  @Type(() => PolicyScopeDto)
  scope?: PolicyScopeDto;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

/** Preview with values that may not be saved yet. */
export class NegotiationPreviewDto {
  @Type(() => Number) @IsNumber() @Min(0.01) listPrice!: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(90)
  discountLimitPercent?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) floorMinPrice?:
    number | null;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(100)
  floorMaxPercentBelowList?: number | null;
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  steps?: number[];
  @IsOptional() @IsBoolean() fullLimitNeedsTrade?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  pushesPastLimit?: number;
  @IsOptional() @IsBoolean() belowFloorAsk?: boolean;
  /** The customer's asks in order, as % off list (default 5, 10, 10, 20). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @Type(() => Number)
  @IsNumber({}, { each: true })
  asksPercent?: number[];
  @IsOptional() @IsBoolean() tradeOffered?: boolean;
}
