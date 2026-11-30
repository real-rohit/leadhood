import { PITCH_MAX_HTML } from '../pitch-analytics.js';
import { IsArray, IsIn, IsNotEmpty, IsObject, IsOptional, IsString, IsUUID, MaxLength, ValidateIf } from 'class-validator';

export const PITCH_STATUSES = ['draft', 'live', 'archived'] as const;

export class CreatePitchDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  clientName!: string;

  @IsString()
  @IsOptional()
  @MaxLength(160)
  title?: string;

  @IsString()
  @IsOptional()
  @MaxLength(120)
  businessType?: string;

  /** Blocks are checked against the block catalog by the service. */
  @IsArray()
  @IsOptional()
  blocks?: Record<string, unknown>[];

  @IsObject()
  @IsOptional()
  theme?: Record<string, unknown>;

  @IsUUID()
  @IsOptional()
  leadId?: string;

  /** A whole HTML page; shown instead of the blocks. */
  @IsString()
  @IsOptional()
  @MaxLength(PITCH_MAX_HTML)
  html?: string;
}

export class UpdatePitchDto {
  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @MaxLength(160)
  clientName?: string;

  @IsString()
  @IsNotEmpty()
  @IsOptional()
  @MaxLength(160)
  title?: string;

  @ValidateIf((_, v) => v !== null)
  @IsString()
  @IsOptional()
  @MaxLength(120)
  businessType?: string | null;

  @IsIn(PITCH_STATUSES)
  @IsOptional()
  status?: (typeof PITCH_STATUSES)[number];

  /** Replaces all blocks (the web editor sends the whole list). */
  @IsArray()
  @IsOptional()
  blocks?: Record<string, unknown>[];

  @IsObject()
  @IsOptional()
  theme?: Record<string, unknown>;

  /** null unlinks the lead. */
  @ValidateIf((_, v) => v !== null)
  @IsUUID()
  @IsOptional()
  leadId?: string | null;

  /** A whole HTML page; null or '' goes back to the blocks. */
  @ValidateIf((_, v) => v !== null)
  @IsString()
  @IsOptional()
  @MaxLength(PITCH_MAX_HTML)
  html?: string | null;
}

export class CreatePitchFromWebsiteDto {
  /** The client's website, e.g. "acme.com" (checked and cleaned by the service). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  url!: string;

  @IsString()
  @IsOptional()
  @MaxLength(160)
  clientName?: string;

  /** What to pitch; default is the organization's own product or service. */
  @IsString()
  @IsOptional()
  @MaxLength(1000)
  offer?: string;

  /** Seller contact lines for the page buttons. */
  @IsString()
  @IsOptional()
  @MaxLength(300)
  contact?: string;

  @IsUUID()
  @IsOptional()
  leadId?: string;
}
