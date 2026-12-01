import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class LinkToLeadDto {
  @IsUUID() leadId!: string;
}

export class CreateLeadForSaleDto {
  @IsOptional() @IsString() @MaxLength(255) name?: string;
  @IsOptional() @IsString() @MaxLength(50) phone?: string;
  @IsOptional() @IsString() @MaxLength(120) city?: string;
}

export class NotSaleDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class RematchDto {
  @IsOptional() @IsBoolean() useAi?: boolean;
}

export class ApproveProposalsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids?: string[];
  @IsOptional() @IsIn(['high', 'medium', 'low']) band?:
    'high' | 'medium' | 'low';
  @IsOptional() @IsIn(['live', 'backfill', 'group']) origin?: string;
  /** Proposal id → the lead to link instead of the best candidate. */
  @IsOptional() @IsObject() leadOverrides?: Record<string, string>;
}

export class BackfillDto {
  @IsOptional() @IsBoolean() dryRun?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  formIds?: string[];
}

export class MergeLeadsDto {
  @IsUUID() survivorLeadId!: string;
  @IsUUID() mergedLeadId!: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class LinkingSettingsDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.6)
  @Max(0.99)
  autoLinkAt?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0.2)
  @Max(0.95)
  suggestAt?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  @Max(0.5)
  autoLinkMargin?: number;
  @IsOptional() @IsBoolean() aiTieBreak?: boolean;
  @IsOptional() @IsBoolean() askInGroup?: boolean;
  @IsOptional() @IsBoolean() senderIsSalesperson?: boolean;
}
