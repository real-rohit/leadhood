import {
  IsString,
  IsOptional,
  IsBoolean,
  IsObject,
  IsUUID,
  IsNumber,
  IsArray,
} from 'class-validator';

export class CreateCatalogDto {
  @IsString()
  name!: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsBoolean()
  @IsOptional()
  isPublic?: boolean;

  @IsObject()
  @IsOptional()
  settings?: Record<string, any>;

  /** Seed the catalog with every active product in this category. */
  @IsUUID()
  @IsOptional()
  categoryId?: string;

  /** Seed the catalog with specific products. */
  @IsArray()
  @IsUUID('4', { each: true })
  @IsOptional()
  productIds?: string[];
}

export class UpdateCatalogDto {
  @IsString()
  @IsOptional()
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsBoolean()
  @IsOptional()
  isPublic?: boolean;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsObject()
  @IsOptional()
  settings?: Record<string, any>;
}

export class AddCatalogProductDto {
  @IsUUID()
  productId!: string;

  @IsNumber()
  @IsOptional()
  position?: number;

  @IsBoolean()
  @IsOptional()
  isFeatured?: boolean;
}

export class AddFromCategoryDto {
  @IsUUID()
  categoryId!: string;
}
