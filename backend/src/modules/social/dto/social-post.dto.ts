import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import type { SocialChannel } from '../../../core/database/schema/social.js';

export class SocialPostMediaDto {
  @IsUUID()
  marketingMaterialId!: string;
}

/** A product from the Instagram shop catalog shown as a tag on the post. */
export class SocialProductTagDto {
  /** Meta catalog product id (from the shop product search). */
  @IsString()
  @MaxLength(64)
  productId!: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  /** Where the tag sits on a photo, 0–1 from the left / top. Ignored on reels. */
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  @IsOptional()
  x?: number;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(1)
  @IsOptional()
  y?: number;
}

export class SocialPostTargetDto {
  @IsIn(['facebook', 'instagram', 'linkedin', 'youtube'])
  channel!: SocialChannel;

  @IsUUID()
  instanceId!: string;

  @IsString()
  @IsOptional()
  @MaxLength(63206)
  captionOverride?: string | null;
}

export class CreateSocialPostDto {
  @IsString()
  @IsOptional()
  @MaxLength(63206)
  caption?: string;

  /** Media comes from the marketing library, in display order. */
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => SocialPostMediaDto)
  @IsOptional()
  media?: SocialPostMediaDto[];

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SocialPostTargetDto)
  @IsOptional()
  targets?: SocialPostTargetDto[];

  @IsDateString()
  @IsOptional()
  scheduledAt?: string | null;

  /** False = publish without the tracked "chat on WhatsApp" line. */
  @IsBoolean()
  @IsOptional()
  trackedLink?: boolean;

  /** feed (default), story or reel. A story / reel takes exactly one photo or video. */
  @IsIn(['feed', 'story', 'reel'])
  @IsOptional()
  placement?: 'feed' | 'story' | 'reel';

  /** Posted as the first comment right after publishing (Facebook + Instagram, not stories). Empty = none. */
  @IsString()
  @IsOptional()
  @MaxLength(2200)
  firstComment?: string | null;

  /** Instagram shop products tagged on the post (needs an Instagram shop). Empty list = none. */
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => SocialProductTagDto)
  @IsOptional()
  productTags?: SocialProductTagDto[];
}

export class UpdateSocialPostDto extends CreateSocialPostDto {}

export class SubmitSocialPostDto {
  /** Omit (or pass a past time) to publish as soon as it is approved. */
  @IsDateString()
  @IsOptional()
  scheduledAt?: string | null;
}

export class RejectSocialPostDto {
  @IsString()
  @IsOptional()
  @MaxLength(2000)
  reason?: string;
}

export class ListSocialPostsQueryDto {
  @IsDateString()
  @IsOptional()
  from?: string;

  @IsDateString()
  @IsOptional()
  to?: string;

  @IsString()
  @IsOptional()
  status?: string;

  /** Page size (newest first); the calendar passes a date range instead. */
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  @IsOptional()
  limit?: number;
}

export class ReviewRequestSettingsDto {
  @IsBoolean()
  @IsOptional()
  enabled?: boolean;

  @IsInt()
  @Min(1)
  @Max(30)
  @IsOptional()
  delayDays?: number;

  @IsString()
  @MaxLength(1000)
  @IsOptional()
  message?: string;

  @IsUUID()
  @IsOptional()
  templateId?: string | null;
}

export class UpdateSocialSettingsDto {
  @IsBoolean()
  @IsOptional()
  requireApproval?: boolean;

  @IsBoolean()
  @IsOptional()
  weeklyReport?: boolean;

  @IsBoolean()
  @IsOptional()
  trackedLinks?: boolean;

  @IsString()
  @IsOptional()
  @MaxLength(30)
  whatsappNumber?: string | null;

  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  @IsOptional()
  opsDraftForms?: string[];

  @ValidateNested()
  @Type(() => ReviewRequestSettingsDto)
  @IsOptional()
  reviewRequests?: ReviewRequestSettingsDto;
}
