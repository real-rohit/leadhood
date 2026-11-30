/** Vendor photo library + catalogues + photo search DTOs (docs/vendors/contracts.md §3.2). Owner: be-media. */
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsNumber, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

/** GET /vendors/:id/media */
export class VendorMediaQueryDto {
  @IsOptional() @IsUUID() offeringId?: string;
  /** Search the name / caption / tags. */
  @IsOptional() @IsString() @MaxLength(200) q?: string;
  @IsOptional() @IsString() @MaxLength(500) cursor?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(100) limit?: number;
}

/** POST /vendors/:id/media/upload (raw bytes, Content-Type: application/octet-stream) — details in the query. */
export class VendorMediaUploadQueryDto {
  @IsString() @MaxLength(255) fileName!: string;
  @IsString() @MaxLength(100) mimeType!: string;
  @IsOptional() @IsUUID() offeringId?: string;
  @IsOptional() @IsString() @MaxLength(200) productName?: string;
  @IsOptional() @IsString() @MaxLength(1000) caption?: string;
}

export class VendorMediaFileDto {
  @IsString() @MaxLength(255) fileName!: string;
  @IsString() @MaxLength(100) mimeType!: string;
  /** base64 (no data: prefix) — MCP and small web uploads. */
  @IsOptional() @IsString() fileData?: string;
  /** Or a public https link the server downloads (safe-fetch). */
  @IsOptional() @IsString() @MaxLength(2000) fileUrl?: string;
}

/** POST /vendors/:id/media (JSON) — MCP: add_vendor_photos. */
export class AddVendorMediaDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => VendorMediaFileDto)
  files!: VendorMediaFileDto[];
  @IsOptional() @IsUUID() offeringId?: string;
  @IsOptional() @IsString() @MaxLength(200) productName?: string;
}

/** PATCH /vendors/media/:mediaId — MCP: update_vendor_photo. null clears. */
export class UpdateVendorMediaDto {
  @IsOptional() @IsString() @MaxLength(200) productName?: string | null;
  @IsOptional() @IsString() @MaxLength(1000) caption?: string | null;
  /** Link to an offering of the same vendor; null unlinks. */
  @IsOptional() @IsUUID() offeringId?: string | null;
}

/**
 * POST /vendors/photo-search with a JSON body (the raw-bytes form takes ?mimeType&limit instead).
 * Exactly one of messageId / mediaId / fileData / fileUrl. MCP: search_vendors_by_photo.
 */
export class VendorPhotoSearchDto {
  /** A customer photo message in our chats. */
  @IsOptional() @IsUUID() messageId?: string;
  /** A product or vendor photo already stored: vendor_media id. */
  @IsOptional() @IsUUID() mediaId?: string;
  @IsOptional() @IsString() fileData?: string;
  @IsOptional() @IsString() @MaxLength(100) mimeType?: string;
  @IsOptional() @IsString() @MaxLength(2000) fileUrl?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(50) limit?: number;
}

/** Query of the raw-bytes photo search. */
export class VendorPhotoSearchQueryDto {
  @IsOptional() @IsString() @MaxLength(100) mimeType?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(50) limit?: number;
}

/** POST /vendors/:id/catalogues/upload (raw bytes: a PDF or one image). MCP: add_vendor_catalogue (fileData). */
export class VendorCatalogueUploadQueryDto {
  @IsString() @MaxLength(255) fileName!: string;
  @IsString() @MaxLength(100) mimeType!: string;
}

/** POST /vendors/:id/catalogues/link — MCP: add_vendor_catalogue (url). */
export class VendorCatalogueLinkDto {
  @IsString() @MaxLength(2000) url!: string;
}

/** POST /vendors/:id/catalogues (JSON, MCP + small web uploads). */
export class AddVendorCatalogueDto {
  @IsOptional() @IsIn(['pdf', 'website', 'images']) kind?: 'pdf' | 'website' | 'images';
  @IsOptional() @IsString() @MaxLength(2000) url?: string;
  @IsOptional() @IsString() @MaxLength(255) fileName?: string;
  @IsOptional() @IsString() @MaxLength(100) mimeType?: string;
  @IsOptional() @IsString() fileData?: string;
}
