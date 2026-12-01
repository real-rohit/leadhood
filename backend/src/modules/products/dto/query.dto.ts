import { IsOptional, IsString, IsBoolean, IsEnum } from 'class-validator';
import { Transform } from 'class-transformer';

export class ProductQueryDto {
  @IsString()
  @IsOptional()
  search?: string;

  @IsString()
  @IsOptional()
  categoryId?: string;

  @IsString()
  @IsOptional()
  categoryName?: string;

  @IsString()
  @IsOptional()
  color?: string;

  @IsBoolean()
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  isActive?: boolean;

  /** Admin catalog: include inactive when true (overrides default active-only). */
  @IsBoolean()
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  includeInactive?: boolean;

  @IsEnum(['product', 'service'])
  @IsOptional()
  type?: 'product' | 'service';

  @IsOptional()
  @Transform(({ value }) => parseInt(value as string, 10))
  page?: number;

  @IsOptional()
  @Transform(({ value }) => parseInt(value as string, 10))
  limit?: number;

  /** Skip heavy fields (metadata/videos) for mobile catalog browsing. */
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  lite?: boolean;

  /** "What is missing" filters, comma separated: no_photo, no_video, missing_kind:<type>, no_category, no_price, missing_details, inactive. */
  @IsOptional()
  @IsString()
  needs?: string;

  /** Deleted products (to restore). */
  @IsOptional()
  @IsBoolean()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  trash?: boolean;
}
