import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

/** Platform-wide: which mobile app builds may open (all organizations). */
export class UpdateMobileAppPolicyDto {
  /** Empty list = any build at or above [minBuildNumber]. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  allowedVersionCodes?: number[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  minBuildNumber?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @IsUrl({ require_protocol: true })
  playStoreUrl?: string;
}
