import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import type {
  FollowupAudience,
  FollowupCampaignFilterSpec,
  FollowupCampaignLeadQuery,
  FollowupProductSource,
} from '../../../core/database/schema/leads.js';

export class CreateFollowupCampaignDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  priority?: number;

  @IsOptional()
  @IsObject()
  leadQuery?: FollowupCampaignLeadQuery;

  @IsOptional()
  @IsObject()
  filterSpec?: FollowupCampaignFilterSpec | null;

  @IsIn(['products', 'category'])
  productSource!: FollowupProductSource;

  @ValidateIf((o) => o.productSource === 'products')
  @IsArray()
  @IsUUID('4', { each: true })
  productIds?: string[];

  @ValidateIf((o) => o.productSource === 'category')
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  maxFollowupsPerLead?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(80640)
  gapMinutes?: number;

  /** 'email' sends emailTemplateId to the lead's email instead of a WhatsApp follow-up. */
  @IsOptional()
  @IsIn(['whatsapp', 'email'])
  channel?: 'whatsapp' | 'email';

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID('4')
  emailTemplateId?: string | null;
}

export class UpdateFollowupCampaignDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  priority?: number;

  @IsOptional()
  @IsObject()
  leadQuery?: FollowupCampaignLeadQuery;

  @IsOptional()
  @IsObject()
  filterSpec?: FollowupCampaignFilterSpec | null;

  @IsOptional()
  @IsIn(['products', 'category'])
  productSource?: FollowupProductSource;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  productIds?: string[];

  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  maxFollowupsPerLead?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(80640)
  gapMinutes?: number;

  /** 'email' sends emailTemplateId to the lead's email instead of a WhatsApp follow-up. */
  @IsOptional()
  @IsIn(['whatsapp', 'email'])
  channel?: 'whatsapp' | 'email';

  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID('4')
  emailTemplateId?: string | null;
}

export class FollowupCampaignSettingsDto {
  @IsIn(['campaign_only', 'all_leads'])
  followupAudience!: FollowupAudience;
}
