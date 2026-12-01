import {
  IsOptional,
  IsString,
  IsUUID,
  IsNumber,
  IsArray,
  ValidateNested,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

class EnquiryPhotoDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  url?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  storageKey?: string;
}

export class CreateEnquiryDto {
  @IsString()
  @MaxLength(500)
  requestedName!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  quantity?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  unit?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  timeline?: string | null;

  @IsOptional()
  @IsUUID()
  productId?: string | null;

  /** Customer reference photos (from inbox message or upload). */
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EnquiryPhotoDto)
  referencePhotos?: EnquiryPhotoDto[];
}
