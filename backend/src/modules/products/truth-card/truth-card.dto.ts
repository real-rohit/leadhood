import { Type } from 'class-transformer';
import {
  Allow,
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
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** A person sets one value (owner / admin: confirmed; others: a suggestion). */
export class SetTruthValueDto {
  @IsString()
  @MaxLength(60)
  key!: string;

  /** string | number | boolean | string[] | null (null clears). */
  @Allow()
  value!: unknown;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class ConfirmItemDto {
  @IsUUID()
  productId!: string;

  @IsString()
  @MaxLength(60)
  key!: string;

  @IsOptional()
  @IsBoolean()
  useSuggestion?: boolean;
}

export class ConfirmTruthDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ConfirmItemDto)
  items!: ConfirmItemDto[];
}

export class DismissReviewDto {
  @IsUUID()
  productId!: string;

  @IsString()
  @MaxLength(60)
  key!: string;
}

export class BulkConfirmDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  productIds?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(60)
  @IsString({ each: true })
  keys?: string[];

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  minConfidence?: number;
}

/** Start or estimate an extraction run. */
export class StartTruthRunDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2000)
  @IsUUID('all', { each: true })
  productIds?: string[];

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsBoolean()
  onlyMissing?: boolean;

  @IsOptional()
  @IsBoolean()
  feedOnly?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2000)
  limit?: number;

  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(15)
  budgetUsd?: number;
}

export class UpdateTruthSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  extractionModel?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  maxPhotosPerLot?: number;

  @IsOptional()
  @IsNumber()
  @Min(0.3)
  @Max(0.95)
  reviewBelow?: number;

  @IsOptional()
  @IsBoolean()
  useInSearchText?: boolean;

  @IsOptional()
  @IsNumber()
  @Min(0.5)
  @Max(15)
  defaultBudgetUsd?: number;
}

export class InstallPresetDto {
  @IsString()
  @IsIn(['natural_stone', 'general'])
  preset!: string;
}

export class UpdateAttributeDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(80)
  @IsString({ each: true })
  allowedValues?: string[];

  @IsOptional()
  @IsObject()
  synonyms?: Record<string, string>;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  unit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  visionHint?: string;

  @IsOptional()
  @IsBoolean()
  useAsFilter?: boolean;

  @IsOptional()
  @IsBoolean()
  useInSearchText?: boolean;

  @IsOptional()
  @IsBoolean()
  useInIndex?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  sortOrder?: number;
}

/** Hard filters (SQL) over truth cards. */
export class TruthFilterDto {
  @IsOptional()
  @IsObject()
  facets?: Record<string, string | string[] | boolean>;

  @IsOptional()
  @IsNumber()
  priceMax?: number;

  @IsOptional()
  @IsNumber()
  priceMin?: number;

  @IsOptional()
  @IsBoolean()
  includePriceOnRequest?: boolean;

  @IsOptional()
  @IsBoolean()
  inStock?: boolean;

  @IsOptional()
  @IsObject()
  measures?: Record<string, { min?: number; max?: number }>;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  limit?: number;
}
