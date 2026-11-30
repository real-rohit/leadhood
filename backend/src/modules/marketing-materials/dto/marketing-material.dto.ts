import {
  IsString,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  IsArray,
  MaxLength,
  IsUUID,
} from 'class-validator';

export class CreateMarketingMaterialDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;

  @IsString()
  @IsNotEmpty()
  fileName!: string;

  @IsString()
  @IsNotEmpty()
  mimeType!: string;

  /** Base64 (data-URL prefix allowed). */
  @IsString()
  @IsNotEmpty()
  fileData!: string;
}

export class SendMarketingMaterialDto {
  @IsUUID()
  conversationId!: string;

  /** Optional text sent before the file; the caption is the material name. */
  @IsString()
  @IsOptional()
  @MaxLength(4000)
  message?: string;

  @IsString()
  @IsOptional()
  providerInstanceId?: string;
}

export class UpdateMarketingMaterialDto {
  @IsString()
  @IsOptional()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  description?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  tags?: string[];

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
