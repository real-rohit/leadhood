import {
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

/** Super admin: publish an APK as the in-app update for every phone. */
export class UploadMobileAppReleaseDto {
  /** Base64 of the signed release APK. */
  @IsString()
  fileData!: string;

  /** Android versionCode inside the APK (the "+32" in 1.0.0+32). */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  buildNumber!: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  versionName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}

/** Super admin: ask for a one-time link that takes the APK as raw bytes (no base64 body limit). */
export class CreateMobileAppReleaseUploadDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  buildNumber!: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  versionName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
