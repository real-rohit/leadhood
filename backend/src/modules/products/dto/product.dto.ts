import {
  IsString,
  IsEnum,
  IsOptional,
  IsNumber,
  IsUUID,
  IsBoolean,
  IsArray,
  IsObject,
} from 'class-validator';

export class CreateProductDto {
  @IsEnum(['product', 'service'], {
    message: 'Type must be product or service',
  })
  type!: 'product' | 'service';

  @IsString()
  name!: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsUUID(undefined, { message: 'Category ID must be a valid UUID' })
  @IsOptional()
  categoryId?: string;

  @IsNumber()
  basePrice!: number;

  @IsEnum(['fixed', 'recurring', 'unit'], {
    message: 'Pricing type must be fixed, recurring, or unit',
  })
  pricingType!: 'fixed' | 'recurring' | 'unit';

  @IsString()
  @IsOptional()
  unit?: string;

  @IsString()
  @IsOptional()
  currency?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  images?: string[];

  @IsObject()
  @IsOptional()
  metadata?: Record<string, any>;

  /** HSN/HS code (2–8 digits) for proforma invoices; '' or null = use the category's. */
  @IsOptional()
  @IsString()
  hsnCode?: string | null;

  /** GST % for proforma invoices; null = use the category's / the org HSN rate. */
  @IsOptional()
  @IsNumber()
  taxRatePct?: number | null;
}

export class UpdateProductDto {
  @IsEnum(['product', 'service'])
  @IsOptional()
  type?: 'product' | 'service';

  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsUUID()
  @IsOptional()
  categoryId?: string;

  @IsNumber()
  @IsOptional()
  basePrice?: number;

  @IsEnum(['fixed', 'recurring', 'unit'])
  @IsOptional()
  pricingType?: 'fixed' | 'recurring' | 'unit';

  @IsString()
  @IsOptional()
  unit?: string;

  @IsString()
  @IsOptional()
  currency?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  images?: string[];

  @IsObject()
  @IsOptional()
  metadata?: Record<string, any>;

  /** Change only these detail keys (null removes one); the rest of metadata is kept. */
  @IsObject()
  @IsOptional()
  metadataPatch?: Record<string, any>;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  /** HSN/HS code (2–8 digits) for proforma invoices; '' or null = use the category's. */
  @IsOptional()
  @IsString()
  hsnCode?: string | null;

  /** GST % for proforma invoices; null = use the category's / the org HSN rate. */
  @IsOptional()
  @IsNumber()
  taxRatePct?: number | null;
}
