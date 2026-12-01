import { Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { FEEDBACK_ROLES, WHO_MAY_GIVE } from './feedback-settings.util.js';

export class AttributeFixDto {
  @IsUUID() productId!: string;
  @IsString() @MaxLength(60) key!: string;
  @Allow() value?: unknown;
}

export class GiveFeedbackDto {
  @IsOptional() @IsUUID() searchId?: string;
  @IsOptional() @IsUUID() messageId?: string;
  @IsOptional() @IsUUID() conversationId?: string;
  @IsIn(['right', 'wrong', 'not_have', 'not_request']) verdict!: string;
  @IsOptional() @IsUUID() correctProductId?: string | null;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  wrongProductIds?: string[];
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => AttributeFixDto)
  attributeFix?: AttributeFixDto | null;
}

export class DecideEditDto {
  @IsOptional() @IsUUID() correctProductId?: string;
  @IsOptional() @IsString() @MaxLength(120) alias?: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @Allow() value?: unknown;
}

export class DecideDto {
  @IsIn(['approve', 'reject']) decision!: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
  @IsOptional()
  @ValidateNested()
  @Type(() => DecideEditDto)
  edit?: DecideEditDto | null;
}

export class DecideManyDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) ids!: string[];
  @IsIn(['approve', 'reject']) decision!: string;
}

export class TeachDto {
  @IsIn(['show', 'means']) mode!: string;
  @IsString() @MaxLength(200) request!: string;
  @IsArray()
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  productIds!: string[];
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}

export class UpdateFeedbackSettingsDto {
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsIn([...WHO_MAY_GIVE]) whoMayGive?: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @IsIn([...FEEDBACK_ROLES], { each: true })
  autoApplyRoles?: string[];
  @IsOptional() @IsBoolean() useCorrections?: boolean;
  @IsOptional() @IsBoolean() autoSignals?: boolean;
  @IsOptional() @IsInt() @Min(10) @Max(3600) undoSeconds?: number;
}
