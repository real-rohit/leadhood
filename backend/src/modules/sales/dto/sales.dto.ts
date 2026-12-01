import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { SALE_STATUSES } from '../../../core/database/schema/sales.js';
import {
  REPEAT_GAP_MAX,
  REPEAT_GAP_MIN,
  WON_NOTICE_CHANNELS,
  WON_NOTICE_TO,
  type WonNoticeChannel,
  type WonNoticeTo,
} from '../contracts.js';

export class SaleItemDto {
  @IsOptional() @IsUUID() productId?: string | null;
  @IsOptional() @IsString() @MaxLength(255) name?: string | null;
  @IsOptional() @IsString() @MaxLength(120) lotRef?: string | null;
  @IsOptional() @IsString() @MaxLength(160) family?: string | null;
  @IsOptional() @Type(() => Number) @IsNumber() quantity?: number | null;
  @IsOptional() @IsString() @MaxLength(24) unit?: string | null;
  @IsOptional() @Type(() => Number) @IsNumber() rate?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() amount?: number | null;
}

export class SaleInputDto {
  @IsOptional() @IsUUID() leadId?: string | null;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) saleDate?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) value?: number | null;
  @IsOptional() @IsBoolean() valueEstimated?: boolean;
  @IsOptional() @Matches(/^[A-Z]{3}$/) currency?: string;
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SaleItemDto)
  items?: SaleItemDto[];
  @IsOptional() @IsUUID() salespersonId?: string | null;
  @IsOptional()
  @IsIn([...SALE_STATUSES])
  status?: (typeof SALE_STATUSES)[number];
  @IsOptional() @IsString() @MaxLength(255) customerName?: string | null;
  @IsOptional() @IsString() @MaxLength(50) customerPhone?: string | null;
  @IsOptional() @IsString() @MaxLength(120) city?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}

export class CancelSaleDto {
  @IsOptional() @IsString() @MaxLength(2000) reason?: string;
}

export class LinkSaleDto {
  @IsUUID() leadId!: string;
}

export class SalesSettingsDto {
  @IsOptional() @IsBoolean() moduleOn?: boolean;
  @IsOptional() @IsBoolean() autoMarkWon?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(REPEAT_GAP_MIN)
  @Max(REPEAT_GAP_MAX)
  repeatSaleGapDays?: number;
  @IsOptional() @Matches(/^[A-Z]{3}$/) defaultCurrency?: string;
  @IsOptional() @IsBoolean() wonNoticeOn?: boolean;
  @IsOptional() @IsIn([...WON_NOTICE_TO]) wonNoticeTo?: WonNoticeTo;
  @IsOptional() @IsIn([...WON_NOTICE_CHANNELS]) wonNoticeChannel?: WonNoticeChannel;
}

export class SaleFormMappingDto {
  @IsOptional() @IsBoolean() recordsSale?: boolean;
  @IsOptional() @IsObject() mapping?: Record<string, unknown>;
}
