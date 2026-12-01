import {
  IsArray,
  IsUrl,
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
  ValidateNested,
  ArrayMinSize,
  ArrayMaxSize,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import type {
  FollowupCampaignFilterSpec,
  FollowupCampaignLeadQuery,
} from '../../../core/database/schema/leads.js';

export class BroadcastChannelInputDto {
  @IsUUID()
  whatsappInstanceId!: string;

  @IsOptional()
  @IsString()
  startTime?: string | null;

  @IsOptional()
  @IsString()
  endTime?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(300)
  gapMinSeconds?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(300)
  gapMaxSeconds?: number;

  /** Daily send cap for this number in this broadcast. Null/omit = window+gap room or unlimited. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50000)
  maxPerDay?: number | null;
}

export class BroadcastVariantInputDto {
  @IsString()
  body!: string;

  @IsOptional()
  @Transform(({ value }) => (value === '' || value == null ? null : value))
  @ValidateIf((_, value) => value != null)
  @IsUUID('4')
  productId?: string | null;
}

export class PreviewBroadcastDto {
  @IsOptional()
  @IsIn(['evolution', 'doubletick_template'])
  broadcastType?: 'evolution' | 'doubletick_template';

  @IsOptional()
  @IsObject()
  leadQuery?: FollowupCampaignLeadQuery;

  @IsOptional()
  @IsObject()
  filterSpec?: FollowupCampaignFilterSpec | null;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BroadcastChannelInputDto)
  @ArrayMinSize(1)
  channels!: BroadcastChannelInputDto[];

  @IsOptional()
  @IsIn(['strict', 'customer_phone'])
  timezoneMode?: 'strict' | 'customer_phone';

  @IsOptional()
  @IsString()
  strictTimezone?: string;

  @IsOptional()
  @IsBoolean()
  allowOverflow?: boolean;
}

export class BroadcastTemplateHeaderDto {
  @IsIn(['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT'])
  type!: 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT';

  @IsOptional()
  @IsString()
  placeholder?: string;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  mediaUrl?: string;

  @IsOptional()
  @IsString()
  filename?: string;
}

export class CreateBroadcastDto {
  @IsString()
  name!: string;

  @IsOptional()
  @IsIn(['evolution', 'doubletick_template'])
  broadcastType?: 'evolution' | 'doubletick_template';

  @IsOptional()
  @IsString()
  templateName?: string;

  @IsOptional()
  @IsString()
  templateLanguage?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => BroadcastTemplateHeaderDto)
  templateHeader?: BroadcastTemplateHeaderDto;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  templatePlaceholders?: string[];

  @IsOptional()
  @IsObject()
  leadQuery?: FollowupCampaignLeadQuery;

  @IsOptional()
  @IsObject()
  filterSpec?: FollowupCampaignFilterSpec | null;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  productIds?: string[];

  @IsOptional()
  @IsString()
  messageBody?: string;

  @IsOptional()
  @IsIn(['same', 'variants'])
  messageMode?: 'same' | 'variants';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => BroadcastVariantInputDto)
  @Transform(({ value }) => {
    if (!Array.isArray(value)) return value;
    return value.map((item) =>
      typeof item === 'string' ? { body: item } : item,
    );
  })
  variants?: BroadcastVariantInputDto[];

  @IsOptional()
  @IsIn(['strict', 'customer_phone'])
  timezoneMode?: 'strict' | 'customer_phone';

  @IsOptional()
  @IsString()
  strictTimezone?: string;

  @IsOptional()
  @IsBoolean()
  allowOverflow?: boolean;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BroadcastChannelInputDto)
  @ArrayMinSize(1)
  channels!: BroadcastChannelInputDto[];
}

export class GenerateBroadcastVariantsDto {
  @IsOptional()
  @IsString()
  messageBody?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2)
  @Max(20)
  count?: number;
}
