import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
} from 'class-validator';

export class CataloguePdfDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsString({ each: true })
  productIds!: string[];

  /** Include company name + logo header (default true). */
  @IsBoolean()
  @IsOptional()
  includeBranding?: boolean;
}
