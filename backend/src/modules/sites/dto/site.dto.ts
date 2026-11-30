import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SiteBrandDto {
  @IsString() @IsOptional() @MaxLength(7) primaryColor?: string;
  @IsString() @IsOptional() @MaxLength(7) accentColor?: string;
  @IsString() @IsOptional() @MaxLength(1000) logoUrl?: string;
}

export class SiteContactDto {
  @IsString() @IsOptional() @MaxLength(30) whatsapp?: string;
  @IsString() @IsOptional() @MaxLength(30) phone?: string;
  @IsString() @IsOptional() @MaxLength(200) email?: string;
  @IsString() @IsOptional() @MaxLength(400) address?: string;
  @IsString() @IsOptional() @MaxLength(500) mapUrl?: string;
  @IsString() @IsOptional() @MaxLength(300) hours?: string;
}

export class SiteSeoDto {
  @IsString() @IsOptional() @MaxLength(120) title?: string;
  @IsString() @IsOptional() @MaxLength(300) description?: string;
  @IsString() @IsOptional() @MaxLength(1000) ogImage?: string;
  /** G12.1: may AI companies train models on the site (AI search bots are always let in). */
  @IsIn(['allow', 'block']) @IsOptional() aiTraining?: 'allow' | 'block';
}

export class GenerateSiteDto {
  @IsString() @IsOptional() theme?: string;
  /** false = templated copy only (no AI spend). */
  @IsBoolean() @IsOptional() useAi?: boolean;
}

export class UpdateSiteDto {
  @IsString() @IsOptional() @MaxLength(63) subdomain?: string;
  @IsString() @IsOptional() theme?: string;
  @ValidateNested()
  @Type(() => SiteBrandDto)
  @IsOptional()
  brand?: SiteBrandDto;
  @ValidateNested()
  @Type(() => SiteContactDto)
  @IsOptional()
  contact?: SiteContactDto;
  @ValidateNested() @Type(() => SiteSeoDto) @IsOptional() seo?: SiteSeoDto;
}

export class CreatePageDto {
  @IsString() @MaxLength(200) title!: string;
  @IsString() @IsOptional() @MaxLength(120) slug?: string;
  /** Free-form; normalised server-side (unknown block types are dropped). */
  @IsArray() @IsOptional() blocks?: unknown[];
}

export class UpdatePageDto {
  @IsString() @IsOptional() @MaxLength(200) title?: string;
  @IsString() @IsOptional() @MaxLength(120) slug?: string;
  @IsArray() @IsOptional() blocks?: unknown[];
  @ValidateNested() @Type(() => SiteSeoDto) @IsOptional() seo?: SiteSeoDto;
  @IsBoolean() @IsOptional() showInNav?: boolean;
  @IsBoolean() @IsOptional() hidden?: boolean;
  @IsInt() @Min(0) @IsOptional() sortOrder?: number;
}

export class SiteEventDto {
  @IsString() @MaxLength(200) path!: string;
  @IsIn(['view', 'whatsapp_click', 'call_click', 'form_submit', 'download_click']) kind!:
    'view' | 'whatsapp_click' | 'call_click' | 'form_submit' | 'download_click';
  /** G12.3: the page the visitor came from (the first page of the visit). */
  @IsString() @IsOptional() @MaxLength(500) ref?: string;
  /** G12.3: utm_source of the first page of the visit. */
  @IsString() @IsOptional() @MaxLength(100) utm?: string;
}

export class SiteLeadDto {
  @IsString() @MaxLength(120) name!: string;
  @IsString() @MaxLength(30) phone!: string;
  @IsEmail() @IsOptional() @MaxLength(200) email?: string;
  @IsString() @IsOptional() @MaxLength(2000) message?: string;
  @IsString() @IsOptional() @MaxLength(200) path?: string;
  /** Honeypot — hidden in the form; bots fill it. */
  @IsString() @IsOptional() @MaxLength(200) website?: string;
  /**
   * Ad click data read by the page: fbclid, fbc, fbp, utm_source / medium / campaign / content /
   * term, url. Cleaned on the server (cleanMetaWebClick); used for Meta Ads attribution.
   */
  @IsObject() @IsOptional() click?: Record<string, unknown>;
  /** G12.3: where the visit started (page that linked here, utm_source). */
  @IsString() @IsOptional() @MaxLength(500) ref?: string;
  @IsString() @IsOptional() @MaxLength(100) utm?: string;
}

// ---------------------------------------------------------------- forms, landing pages, domains

export class SiteFormDto {
  @IsString() @IsOptional() @MaxLength(120) name?: string;
  /** Field list; cleaned server-side (site-forms.util.ts). */
  @IsArray() @IsOptional() fields?: unknown[];
  @IsObject() @IsOptional() settings?: Record<string, unknown>;
  @IsObject() @IsOptional() routing?: Record<string, unknown>;
  @IsIn(['active', 'archived']) @IsOptional() status?: 'active' | 'archived';
}

export class SiteFormSubmitDto {
  @IsObject() @IsOptional() answers?: Record<string, unknown>;
  @IsString() @IsOptional() @MaxLength(200) path?: string;
  /** Honeypot — hidden in the form; bots fill it. */
  @IsString() @IsOptional() @MaxLength(200) website?: string;
  @IsObject() @IsOptional() utm?: Record<string, unknown>;
  @IsObject() @IsOptional() click?: Record<string, unknown>;
}

export class LandingSeoDto {
  @IsString() @IsOptional() @MaxLength(120) title?: string;
  @IsString() @IsOptional() @MaxLength(300) description?: string;
  @IsBoolean() @IsOptional() noindex?: boolean;
}

export class LandingPageDto {
  @IsString() @IsOptional() @MaxLength(200) title?: string;
  @IsString() @IsOptional() @MaxLength(120) slug?: string;
  @IsArray() @IsOptional() blocks?: unknown[];
  @IsObject() @IsOptional() campaign?: Record<string, unknown>;
  @ValidateNested() @Type(() => LandingSeoDto) @IsOptional() seo?: LandingSeoDto;
}

export class GenerateLandingDto {
  @IsString() @MaxLength(300) goal!: string;
  @IsString() @IsOptional() @MaxLength(200) title?: string;
  @IsString() @IsOptional() @MaxLength(40) formId?: string;
  @IsString() @IsOptional() @MaxLength(80) utmSource?: string;
  @IsString() @IsOptional() @MaxLength(80) utmMedium?: string;
  @IsString() @IsOptional() @MaxLength(80) utmCampaign?: string;
  /** false = the template only (no AI spend). */
  @IsBoolean() @IsOptional() useAi?: boolean;
}

export class AddSiteDomainDto {
  @IsString() @MaxLength(300) domain!: string;
  @IsString() @IsOptional() @MaxLength(40) pageId?: string;
}

export class SiteDomainPageDto {
  /** null / empty: the domain opens the home page. */
  @IsString() @IsOptional() @MaxLength(40) pageId?: string | null;
}
