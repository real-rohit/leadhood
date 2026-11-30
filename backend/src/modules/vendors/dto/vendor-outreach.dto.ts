/** Vendor outreach campaign DTOs (docs/vendors/contracts.md §3.3). Owner: be-flows. */
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { VENDOR_OUTREACH_OUTCOMES, type VendorOutreachOutcome } from '../vendor-suite.types.js';

const toFlag = ({ value }: { value: unknown }) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : undefined;

/** Pick vendors by filter (same meaning as GET /vendors filters). */
export class VendorOutreachFilterDto {
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsString() @MaxLength(200) product?: string;
  @IsOptional() @IsString() @MaxLength(120) category?: string;
  @IsOptional() @IsString() @MaxLength(200) city?: string;
  @IsOptional() @IsIn(['goods', 'service', 'other']) kind?: 'goods' | 'service' | 'other';
  @IsOptional() @Transform(toFlag) @IsBoolean() hasCatalogue?: boolean;
  @IsOptional() @Transform(toFlag) @IsBoolean() hasPhotos?: boolean;
  @IsOptional() @Transform(toFlag) @IsBoolean() noChat?: boolean;
  @IsOptional() @IsIn(['capture', 'import', 'chat', 'label', 'customer_type', 'group', 'manual']) source?: string;
}

/** POST /vendor-outreach/preview — counts before creating. */
export class PreviewVendorOutreachDto {
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('4', { each: true }) vendorIds?: string[];
  @IsOptional() @ValidateNested() @Type(() => VendorOutreachFilterDto) filter?: VendorOutreachFilterDto;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsUUID('4', { each: true }) assigneeIds!: string[];
}

/** POST /vendor-outreach/campaigns — MCP: create_vendor_outreach. vendorIds OR filter (≤ 500 vendors). */
export class CreateVendorOutreachDto extends PreviewVendorOutreachDto {
  @IsString() @MaxLength(200) name!: string;
  @IsOptional() @IsIn(['catalogue', 'rates', 'custom']) goal?: 'catalogue' | 'rates' | 'custom';
  /** {name} and {company} are filled per vendor. English default by goal when unset. */
  @IsOptional() @IsString() @MaxLength(2000) messageTemplate?: string;
  @IsDateString() dueAt!: string;
  /** Refresh every N days (30–365); unset = once. */
  @IsOptional() @Type(() => Number) @IsInt() @Min(30) @Max(365) repeatDays?: number;
  @IsOptional() @IsIn(['low', 'medium', 'high', 'urgent']) priority?: 'low' | 'medium' | 'high' | 'urgent';
}

/** PATCH /vendor-outreach/campaigns/:id — definedOnly; null clears repeatDays / messageTemplate. */
export class UpdateVendorOutreachDto {
  @IsOptional() @IsString() @MaxLength(200) name?: string;
  @IsOptional() @IsString() @MaxLength(2000) messageTemplate?: string | null;
  @IsOptional() @IsDateString() dueAt?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(30) @Max(365) repeatDays?: number | null;
  /** done = close it (open tasks stay); cancelled = also cancels the open tasks. */
  @IsOptional() @IsIn(['active', 'done', 'cancelled']) status?: 'active' | 'done' | 'cancelled';
}

export class VendorOutreachListQueryDto {
  @IsOptional() @IsIn(['active', 'done', 'cancelled', 'all']) status?: 'active' | 'done' | 'cancelled' | 'all';
}

/** POST /vendor-outreach/tasks/:taskId/outcome — MCP: set_vendor_outreach_outcome. */
export class VendorOutreachOutcomeDto {
  @IsIn([...VENDOR_OUTREACH_OUTCOMES]) outcome!: VendorOutreachOutcome;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

/** POST /vendor-outreach/tasks/:taskId/send-request — sends the campaign message in the vendor chat. */
export class VendorOutreachSendDto {
  /** Edited text; unset = the campaign template filled for this vendor. */
  @IsOptional() @IsString() @MaxLength(2000) text?: string;
}
