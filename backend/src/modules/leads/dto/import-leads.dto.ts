import {
  IsArray,
  IsBoolean,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
  ArrayMaxSize,
  ArrayMinSize,
  IsInt,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';

export const IMPORT_LEAD_PRIORITIES = [
  'low',
  'medium',
  'high',
  'urgent',
] as const;
export type ImportLeadPriority = (typeof IMPORT_LEAD_PRIORITIES)[number];
export function resolveImportPriority(
  rowPriority?: ImportLeadPriority,
  batchPriority?: ImportLeadPriority,
): ImportLeadPriority {
  return rowPriority ?? batchPriority ?? 'medium';
}

export class ImportLeadRowDto {
  /** Current stage/segment qualification keys, with native JSON value types. */
  @IsOptional()
  @IsObject()
  facts?: Record<string, unknown>;

  @IsOptional()
  @IsIn(IMPORT_LEAD_PRIORITIES)
  priority?: ImportLeadPriority;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  name?: string;

  @IsString()
  @MaxLength(50)
  phone!: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  email?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  company?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  city?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255)
  state?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  product?: string;

  /** Alias of `segment`. Inbox/mobile "Lead type" is the nurture segment. */
  @IsString()
  @IsOptional()
  @MaxLength(255)
  leadType?: string;

  @IsString()
  @IsOptional()
  @MaxLength(2000)
  businessType?: string;

  /** Per-row lead type (nurture segment label — matched or created). */
  @IsString()
  @IsOptional()
  @MaxLength(255)
  segment?: string;

  /** Leftover CSV columns stored on extractedData.unmapped. */
  @IsOptional()
  @IsObject()
  extraFields?: Record<string, string>;
}

export class ImportLeadsOptionsDto {
  /** Batch provenance, including a custom provider such as easystone. */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  source?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  tags?: string[];

  /** Every row already includes its full international calling code. */
  @IsOptional()
  @IsBoolean()
  phonesIncludeCountryCode?: boolean;

  /** Default priority; row priority overrides it. */
  @IsOptional()
  @IsIn(IMPORT_LEAD_PRIORITIES)
  priority?: ImportLeadPriority;

  /** Optional default lead type (nurture segment) when a row has no value. */
  @IsUUID()
  @IsOptional()
  segmentId?: string;

  @IsUUID()
  @IsOptional()
  stageId?: string;

  @IsUUID()
  @IsOptional()
  assignedUserId?: string;

  /**
   * unassigned = pool (do not inherit chat owner).
   * single = assignedUserId.
   * auto = distribute across assigneeUserIds.
   * Omitted: assignedUserId set → single, else unassigned.
   */
  @IsIn(['unassigned', 'single', 'auto'])
  @IsOptional()
  assignmentMode?: 'unassigned' | 'single' | 'auto';

  @IsArray()
  @IsUUID(undefined, { each: true })
  @IsOptional()
  assigneeUserIds?: string[];

  @IsIn(['round_robin', 'least_open'])
  @IsOptional()
  assignStrategy?: 'round_robin' | 'least_open';

  /** After import, also reassign existing duplicate phones to this mode's target. */
  @IsBoolean()
  @IsOptional()
  reassignDuplicates?: boolean;

  /**
   * Unassigned imports: if true, a reused conversation owner is copied onto the
   * new lead (legacy). Default false — lead stays unassigned.
   */
  @IsBoolean()
  @IsOptional()
  keepExistingChatOwner?: boolean;

  /** Digits only, e.g. "91". Applied when a row phone has no country code. */
  @IsString()
  @IsOptional()
  @MaxLength(5)
  defaultCountryCode?: string;

  @IsBoolean()
  @IsOptional()
  skipDuplicates?: boolean;

  /** When true, validate + check duplicates without inserting. */
  @IsBoolean()
  @IsOptional()
  dryRun?: boolean;

  /** When true, import rows as Won customers (no open pipeline). */
  @IsBoolean()
  @IsOptional()
  asCustomer?: boolean;
}

/** Legacy synchronous endpoint remains bounded. Large files use import jobs. */
export class ImportLeadsDto extends ImportLeadsOptionsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10000)
  @ValidateNested({ each: true })
  @Type(() => ImportLeadRowDto)
  rows!: ImportLeadRowDto[];
}

export class CreateLeadImportDto extends ImportLeadsOptionsDto {
  @IsInt()
  @Min(1)
  @Max(1000000)
  totalRows!: number;
}

export class UploadLeadImportChunkDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(1000)
  @ValidateNested({ each: true })
  @Type(() => ImportLeadRowDto)
  rows!: ImportLeadRowDto[];
}
