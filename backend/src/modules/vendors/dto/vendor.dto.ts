import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDateString, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Transform, Type } from 'class-transformer';
import {
  VENDOR_LIST_SORTS,
  VENDOR_LIST_TABS,
  VENDOR_PROFILE_SOURCES,
  VENDOR_PROFILE_STATUSES,
  VENDOR_VERDICTS,
  type VendorListSort,
  type VendorListTab,
  type VendorProfileSource,
  type VendorProfileStatus,
  type VendorVerdict,
} from '../vendor-suite.types.js';

/** Query-string / MCP flag: 'true' | 'false' | true | false → boolean, anything else → undefined. */
const toFlag = ({ value }: { value: unknown }) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : undefined;

export class VendorQueryDto {
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  /** Matches offering names / normalized keys / matched category label. */
  @IsOptional() @IsString() @MaxLength(200) product?: string;
  @IsOptional() @IsString() @MaxLength(200) city?: string;
  @IsOptional() @IsIn(['goods', 'service', 'other']) kind?: 'goods' | 'service' | 'other';
  /**
   * Profile status (active | needs_check | suggested_remove | removed). LEGACY: the offering statuses
   * ai_draft | confirmed | rejected are still accepted here and mean offeringStatus (old apps send them).
   */
  @IsOptional() @IsIn([...VENDOR_PROFILE_STATUSES, 'ai_draft', 'confirmed', 'rejected'])
  status?: VendorProfileStatus | 'ai_draft' | 'confirmed' | 'rejected';
  /** Only vendors that have at least one offering with this status. */
  @IsOptional() @IsIn(['ai_draft', 'confirmed', 'rejected']) offeringStatus?: 'ai_draft' | 'confirmed' | 'rejected';
  /** true = at least one non-rejected offering; false = nothing usable recorded ("Nothing recorded yet"). */
  @IsOptional() @Transform(toFlag) @IsBoolean() hasOfferings?: boolean;
  /** true = marked verified by the team; false = not yet reviewed. */
  @IsOptional() @Transform(toFlag) @IsBoolean() verified?: boolean;
  /** Category chip: a product_categories id, or a category label / ai category (case-insensitive). */
  @IsOptional() @IsString() @MaxLength(120) category?: string;
  @IsOptional() @IsIn([...VENDOR_VERDICTS]) verdict?: VendorVerdict;
  @IsOptional() @IsIn([...VENDOR_PROFILE_SOURCES]) source?: VendorProfileSource;
  /** true = has at least one photo in vendor_media (not deleted). */
  @IsOptional() @Transform(toFlag) @IsBoolean() hasPhotos?: boolean;
  /** true = has a catalogue (vendor_catalogues done) or catalogue_status received. */
  @IsOptional() @Transform(toFlag) @IsBoolean() hasCatalogue?: boolean;
  /** true = no customer message in the chat (imported / captured vendors). */
  @IsOptional() @Transform(toFlag) @IsBoolean() noChat?: boolean;
  /** all (default, hides removed + merged) | review | suggested_remove. */
  @IsOptional() @IsIn([...VENDOR_LIST_TABS]) tab?: VendorListTab;
  /** last_contact (default) | products | rate_date | name | best_match (needs product). */
  @IsOptional() @IsIn([...VENDOR_LIST_SORTS]) sort?: VendorListSort;
  /** Opaque cursor from the previous page's nextCursor. */
  @IsOptional() @IsString() @MaxLength(500) cursor?: string;
  /** Also return the filtered total (costs a count; send on the first page only). */
  @IsOptional() @Transform(toFlag) @IsBoolean() withTotal?: boolean;
  /** LEGACY offset paging: when set the response is { items, total, page, limit } (old apps). */
  @IsOptional() @Type(() => Number) @IsNumber() page?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(100) limit?: number;
}

/** GET /vendors/export — same filters as the list; ids (comma list) exports just those. */
export class VendorExportQueryDto extends VendorQueryDto {
  @IsOptional() @IsString() @MaxLength(20000) ids?: string;
}

export type VendorBulkAction = 'verify' | 'unverify' | 'not_vendor' | 'keep' | 'recheck' | 'reprofile';

/** POST /vendors/bulk — MCP: bulk_vendor_action. */
export class VendorBulkActionDto {
  @IsIn(['verify', 'unverify', 'not_vendor', 'keep', 'recheck', 'reprofile']) action!: VendorBulkAction;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('4', { each: true }) vendorIds!: string[];
  /** not_vendor only: give the leads this (buyer) customer type. */
  @IsOptional() @IsUUID() leadCustomerTypeId?: string;
  /** not_vendor only: clear the leads' customer type (default true when leadCustomerTypeId is unset). */
  @IsOptional() @Transform(toFlag) @IsBoolean() clearLeadCustomerType?: boolean;
}

/** POST /vendors/:id/verdict — a person decides on the AI's suggestion. MCP: decide_vendor_verdict. */
export class VendorVerdictDecisionDto {
  /** not_vendor = status removed + vendor label / tag / type cleared; keep = status active, verified. */
  @IsIn(['not_vendor', 'keep']) decision!: 'not_vendor' | 'keep';
  @IsOptional() @IsUUID() leadCustomerTypeId?: string;
  @IsOptional() @Transform(toFlag) @IsBoolean() clearLeadCustomerType?: boolean;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** POST /vendors/:id/merge — merge these profiles INTO :id. MCP: merge_vendors. */
export class MergeVendorsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsUUID('4', { each: true }) sourceIds!: string[];
}

/** POST /vendors/:id/reprofile — MCP: reprofile_vendor. */
export class ReprofileVendorDto {
  /** Also re-run the AI vendor check (default false). */
  @IsOptional() @Transform(toFlag) @IsBoolean() withVerdict?: boolean;
}

/** PATCH /vendors/settings (owner / admin) — MCP: update_vendor_settings. Merged with definedOnly. */
export class UpdateVendorSuiteSettingsDto {
  /** Vendor check, profiler, photo describe + embed, catalogue reading. */
  @IsOptional() @Transform(toFlag) @IsBoolean() aiProcessing?: boolean;
  /** Match customer photos with stock and save the result on the message. */
  @IsOptional() @Transform(toFlag) @IsBoolean() photoMatch?: boolean;
  /** Also show vendor matches under customer photos (team only). */
  @IsOptional() @Transform(toFlag) @IsBoolean() vendorMatches?: boolean;
  /** Photos described + embedded per day. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(5000) dailyPhotoLimit?: number;
  /** PDF / website pages read per day. */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(2000) dailyPageLimit?: number;
  /** Default margin % on the vendor rate when a product is published to the catalog (0-1000). */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000) defaultMarginPct?: number;
  /** Default fixed margin added on top (same currency as the rate). */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) defaultMarginFixed?: number;
  /** Products posted in an "Add vendor products" WhatsApp group go to our catalog at the default margin. */
  @IsOptional() @Transform(toFlag) @IsBoolean() groupAutoCatalog?: boolean;
  /** The AI asks vendors for the rate of products without one, in their private chat (default on). */
  @IsOptional() @Transform(toFlag) @IsBoolean() autoAskRates?: boolean;
}

export class CatalogPublishItemDto {
  @IsUUID() offeringId!: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000) marginPct?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) marginFixed?: number | null;
}

/** POST /vendors/catalog/preview and /vendors/catalog/publish (owner / admin / manager). */
export class CatalogPublishDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CatalogPublishItemDto)
  items!: CatalogPublishItemDto[];
  /** Margin % for items without their own (else the org default). */
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(1000) marginPct?: number | null;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) marginFixed?: number | null;
  /** Catalog category for new products (else the product's own category). */
  @IsOptional() @IsUUID() categoryId?: string | null;
}

export type VendorReviewFilter = 'all' | 'empty' | 'drafts' | 'unverified';

/** Vendors that still need a human (or an AI on MCP) to look at them, with the chat evidence to judge. */
export class VendorReviewQueueDto {
  /** all (default) = empty OR drafts OR unverified. */
  @IsOptional() @IsIn(['all', 'empty', 'drafts', 'unverified']) filter?: VendorReviewFilter;
  /** Attach the lead's first/last customer messages, stage, type and purchases (default true). */
  @IsOptional() @Transform(toFlag) @IsBoolean() includeChat?: boolean;
  @IsOptional() @Type(() => Number) @IsNumber() page?: number;
  @IsOptional() @Type(() => Number) @IsNumber() limit?: number;
}

/** DELETE /vendors/:id — the lead stays; say what should happen to its customer type. */
export class RemoveVendorDto {
  /** Give the lead this customer type instead (a buyer type from list_customer_types). */
  @IsOptional() @IsUUID() leadCustomerTypeId?: string;
  /** Clear the lead's customer type so the classifier types it again on the next message. */
  @IsOptional() @Transform(toFlag) @IsBoolean() clearLeadCustomerType?: boolean;
}

export class UpdateVendorDto {
  @IsOptional() @IsString() @MaxLength(255) company?: string | null;
  @IsOptional() @IsString() @MaxLength(255) contactName?: string | null;
  @IsOptional() @IsString() @MaxLength(255) city?: string | null;
  @IsOptional() @IsString() @MaxLength(255) state?: string | null;
  @IsOptional() @IsString() @MaxLength(100) country?: string | null;
  @IsOptional() @IsString() @MaxLength(50) phone?: string | null;
  @IsOptional() @IsString() @MaxLength(500) website?: string | null;
  @IsOptional() @IsIn(['goods', 'service', 'other']) vendorKind?: 'goods' | 'service' | 'other';
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
  /** true marks the profile as reviewed by the current user; false clears it. */
  @IsOptional() @IsBoolean() verified?: boolean;
  /** Editable AI summary (a person's text is kept; the profiler does not overwrite a human edit). */
  @IsOptional() @IsString() @MaxLength(1000) aiSummary?: string | null;
  /** Only these two by hand; removal goes through POST /vendors/:id/verdict. */
  @IsOptional() @IsIn(['active', 'needs_check']) status?: 'active' | 'needs_check';
  @IsOptional() @IsIn(['none', 'requested', 'received']) catalogueStatus?: 'none' | 'requested' | 'received';
}

export class UpdateVendorOfferingDto {
  @IsOptional() @IsString() @MaxLength(200) rawName?: string;
  @IsOptional() @IsString() @MaxLength(64) grade?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) sizes?: string | null;
  @IsOptional() @IsString() @MaxLength(128) thickness?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) quantity?: string | null;
  @IsOptional() rate?: number | string | null;
  @IsOptional() @IsString() @MaxLength(32) rateUnit?: string | null;
  @IsOptional() @IsString() @MaxLength(8) currency?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  @IsOptional() @IsIn(['ai_draft', 'confirmed', 'rejected']) status?: 'ai_draft' | 'confirmed' | 'rejected';
  /** When the rate was quoted (ISO). Defaults to now when rate changes. */
  @IsOptional() @IsDateString() quotedAt?: string | null;
  @IsOptional() @IsUUID() categoryId?: string | null;
}

export class CreateVendorOfferingDto {
  @IsString() @MaxLength(200) rawName!: string;
  @IsOptional() @IsString() @MaxLength(64) grade?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) sizes?: string | null;
  @IsOptional() @IsString() @MaxLength(128) thickness?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) quantity?: string | null;
  @IsOptional() rate?: number | string | null;
  @IsOptional() @IsString() @MaxLength(32) rateUnit?: string | null;
  @IsOptional() @IsString() @MaxLength(8) currency?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
  @IsOptional() @IsDateString() quotedAt?: string | null;
  @IsOptional() @IsUUID() categoryId?: string | null;
}

/** One product as a supplier directory lists it (Leadhood Capture extension). */
export class CapturedOfferingDto {
  @IsString() @MaxLength(300) name!: string;
  @IsOptional() @IsString() @MaxLength(100) price?: string;
  @IsOptional() @IsString() @MaxLength(100) minOrder?: string;
  @IsOptional() @IsString() @MaxLength(64) grade?: string;
  @IsOptional() @IsString() @MaxLength(1000) sizes?: string;
  @IsOptional() @IsString() @MaxLength(500) url?: string;
}

/** One supplier read from a directory page. */
export class CapturedVendorDto {
  @IsString() @MaxLength(255) company!: string;
  @IsOptional() @IsString() @MaxLength(255) contactName?: string;
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsOptional() @IsString() @MaxLength(50) phone?: string;
  @IsOptional() @IsString() @MaxLength(100) country?: string;
  @IsOptional() @IsString() @MaxLength(255) city?: string;
  @IsOptional() @IsString() @MaxLength(500) address?: string;
  @IsOptional() @IsString() @MaxLength(500) website?: string;
  @IsOptional() @IsString() @MaxLength(60) established?: string;
  @IsOptional() @IsString() @MaxLength(500) mainProducts?: string;
  @IsOptional() @IsString() @MaxLength(500) profileUrl?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => CapturedOfferingDto)
  offerings?: CapturedOfferingDto[];
}

/** POST /vendors/capture — MCP: import_vendors. */
export class CaptureVendorsDto {
  /** Where the suppliers were read, e.g. "StoneContact". */
  @IsOptional() @IsString() @MaxLength(80) site?: string;
  /** Owner / admin: give the new vendor leads to this member (agents always get them). */
  @IsOptional() @IsUUID() assignedUserId?: string;
  /** Also add a "Call" task for each new record. */
  @IsOptional() @Transform(toFlag) @IsBoolean() callTask?: boolean;
  /** vendor (default) = vendor profile + draft offerings; lead = a normal buyer lead. */
  @IsOptional() @IsIn(['vendor', 'lead']) importAs?: 'vendor' | 'lead';
  /** Extra tags on every new lead ("Source: <site>" is always added). */
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(60, { each: true }) tags?: string[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CapturedVendorDto)
  vendors!: CapturedVendorDto[];
}

export const VENDOR_PRODUCT_SHOWS = ['all', 'missing_rate', 'in_catalog', 'not_in_catalog', 'needs_review'] as const;
export type VendorProductShow = (typeof VENDOR_PRODUCT_SHOWS)[number];

/** GET /vendors/products — every vendor's products in one list. MCP: list_vendor_products. */
export class VendorProductsQueryDto {
  /** Product, vendor, contact or city. */
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  /** all (default) | missing_rate | in_catalog | not_in_catalog | needs_review (AI drafts). */
  @IsOptional() @IsIn(VENDOR_PRODUCT_SHOWS as unknown as string[]) show?: VendorProductShow;
  @IsOptional() @IsUUID() vendorId?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(100) limit?: number;
}
