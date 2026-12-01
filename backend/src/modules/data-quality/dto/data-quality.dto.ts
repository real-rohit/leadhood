import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class DqSourcesDto {
  @IsOptional() @IsBoolean() leadNotes?: boolean;
  @IsOptional() @IsBoolean() callSummaries?: boolean;
  @IsOptional() @IsBoolean() groupMessages?: boolean;
  @IsOptional() @IsBoolean() voiceNotes?: boolean;
  @IsOptional() @IsBoolean() photos?: boolean;
}

export class DqSettingsDto {
  @IsOptional() @IsBoolean() structuringJob?: boolean;
  @IsOptional() @IsInt() structuringLookbackDays?: number;
  @IsOptional() @IsInt() structuringMaxItems?: number;
  @IsOptional()
  @ValidateNested()
  @Type(() => DqSourcesDto)
  structuringSources?: DqSourcesDto;
  @IsOptional() @IsBoolean() resolverUseModel?: boolean;
  @IsOptional() @IsBoolean() resolverNightly?: boolean;
}

export class DqItemDto {
  @IsOptional() @IsString() @MaxLength(120) key?: string;
  @IsString() @MaxLength(200) label!: string;
  @IsOptional() @IsArray() @IsString({ each: true }) aliases?: string[];
  @IsOptional() @IsString() @MaxLength(120) region?: string | null;
  @IsOptional() @IsString() @MaxLength(2) country?: string | null;
}

export class DqItemStatusDto {
  @IsString() status!: 'active' | 'retired';
}

export class DqResolveDto {
  @IsOptional() @IsBoolean() apply?: boolean;
  @IsOptional() @IsBoolean() useModel?: boolean;
  @IsOptional() @IsArray() @IsUUID('all', { each: true }) leadIds?: string[];
}

export class DqProposeDto {
  @IsOptional() @IsBoolean() apply?: boolean;
  @IsOptional() @IsInt() minCount?: number;
}

export class DqLeadValueDto {
  @IsOptional() @IsString() @MaxLength(120) itemKey?: string | null;
  @IsOptional() @IsString() @MaxLength(200) otherText?: string | null;
}

export class DqMergeDto {
  @IsUUID() keepLeadId!: string;
  @IsArray() @IsUUID('all', { each: true }) mergeLeadIds!: string[];
}

export class DqRelinkDto {
  @IsOptional() @IsUUID() leadId?: string;
}

export class DqRunStructuringDto {
  @IsOptional() @IsBoolean() apply?: boolean;
  @IsOptional() @IsBoolean() callModel?: boolean;
}

export class DqConfirmDto {
  @IsOptional() @IsUUID() leadId?: string | null;
  @IsOptional() @IsNumber() amount?: number | null;
  @IsOptional() @IsString() @MaxLength(255) customerName?: string | null;
  @IsOptional() @IsUUID() saleId?: string | null;
  @IsOptional() @IsString() @MaxLength(500) note?: string | null;
}
