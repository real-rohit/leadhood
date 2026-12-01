import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class SaveSocialOAuthAppDto {
  @IsString()
  @MaxLength(255)
  clientId!: string;

  /** Omit to keep the saved secret. */
  @IsString()
  @IsOptional()
  @MaxLength(512)
  clientSecret?: string;

  @IsBoolean()
  @IsOptional()
  linkedinPersonal?: boolean;

  @IsBoolean()
  @IsOptional()
  linkedinPages?: boolean;
}

export class MetaConnectDto {
  /** Code from the Facebook login popup (FB.login with response_type=code). */
  @IsString()
  @IsOptional()
  @MaxLength(2048)
  code?: string;

  /** Short-lived user token, when the popup returned a token instead of a code. */
  @IsString()
  @IsOptional()
  @MaxLength(4096)
  accessToken?: string;
}

export class MetaSelectionDto {
  @IsString()
  @MaxLength(64)
  pageId!: string;

  @IsBoolean()
  facebook!: boolean;

  @IsBoolean()
  instagram!: boolean;
}

export class MetaSaveDto {
  @IsString()
  @MaxLength(64)
  sessionId!: string;

  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => MetaSelectionDto)
  selections!: MetaSelectionDto[];
}

// ── Connect Meta business (one sign-in for ads, lead forms, Pages, WhatsApp, catalog) ──

export class MetaWhatsappSignupDto {
  @IsString()
  @MaxLength(32)
  wabaId!: string;

  @IsString()
  @MaxLength(32)
  phoneNumberId!: string;

  @IsString()
  @IsOptional()
  @MaxLength(32)
  businessId?: string;
}

export class MetaBusinessDiscoverDto {
  /** Code from the Facebook Login for Business popup. */
  @IsString()
  @IsOptional()
  @MaxLength(2048)
  code?: string;

  @IsString()
  @IsOptional()
  @MaxLength(4096)
  accessToken?: string;

  /** WhatsApp Embedded Signup session info, when the same popup created a number. */
  @IsOptional()
  @ValidateNested()
  @Type(() => MetaWhatsappSignupDto)
  whatsappSignup?: MetaWhatsappSignupDto;
}

export class MetaWhatsappNumberDto {
  @IsString()
  @MaxLength(32)
  wabaId!: string;

  @IsString()
  @MaxLength(32)
  phoneNumberId!: string;
}

export class MetaBusinessSaveDto {
  @IsString()
  @MaxLength(64)
  sessionId!: string;

  @IsString()
  @IsOptional()
  @MaxLength(32)
  businessId?: string;

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  pages?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  instagram?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  adAccounts?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => MetaWhatsappNumberDto)
  whatsappNumbers?: MetaWhatsappNumberDto[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  catalogs?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  datasets?: string[];
}

export class MetaBusinessAssetsDto {
  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  adAccounts?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  catalogs?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  datasets?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  removePages?: string[];

  @IsArray()
  @IsOptional()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  removeWhatsappAccounts?: string[];
}
