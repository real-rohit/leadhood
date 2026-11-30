import { ArrayMaxSize, IsArray, IsNumber, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class CreateCategoryDto {
  @IsString()
  name!: string;

  @IsString()
  @IsOptional()
  description?: string;

  /** HSN/HS code (2–8 digits) for proforma invoices; '' or null = use the org HSN rate. */
  @IsOptional()
  @IsString()
  hsnCode?: string | null;

  /** GST % for proforma invoices; null = use the org HSN rate / the org HSN rate. */
  @IsOptional()
  @IsNumber()
  taxRatePct?: number | null;
}

export class UpdateCategoryDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  /** Other names for this category (product-discovery #7). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  aliases?: string[];

  /** HSN/HS code (2–8 digits) for proforma invoices; '' or null = use the org HSN rate. */
  @IsOptional()
  @IsString()
  hsnCode?: string | null;

  /** GST % for proforma invoices; null = use the org HSN rate / the org HSN rate. */
  @IsOptional()
  @IsNumber()
  taxRatePct?: number | null;
}

export class MergeCategoryDto {
  /** The category to keep; this one (the :id) is merged into it. */
  @IsUUID()
  targetId!: string;
}
