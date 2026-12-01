import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** Seller profile; nested shapes are cleaned by normalizeSettings. */
export class UpdateDocumentSettingsDto {
  @IsOptional() @IsString() @MaxLength(200) companyName?: string;
  @IsOptional() @IsString() @MaxLength(1000) address?: string;
  @IsOptional() @IsString() @MaxLength(15) gstin?: string;
  @IsOptional() @IsString() @MaxLength(2) stateCode?: string;
  @IsOptional() @IsString() @MaxLength(60) stateName?: string;
  @IsOptional() @IsString() @MaxLength(60) phone?: string;
  @IsOptional() @IsString() @MaxLength(120) email?: string;
  @IsOptional() @IsString() @MaxLength(120) website?: string;
  @IsOptional() @IsArray() identifiers?: { label: string; value: string }[];
  @IsOptional() @IsArray() bankAccounts?: Record<string, unknown>[];
  /** Short code printed through {FIRM} in PI numbers. */
  @IsOptional() @IsString() @MaxLength(12) code?: string;
  /** Change this firm (default: the default firm) … */
  @IsOptional() @IsString() @MaxLength(60) firmId?: string;
  /** … or replace the whole firms list (each one like the fields above + id). */
  @IsOptional() @IsArray() firms?: Record<string, unknown>[];
  @IsOptional() @IsString() @MaxLength(60) defaultFirmId?: string;
}

export class UploadDocumentImageDto {
  @IsIn(['logo', 'signature']) kind!: 'logo' | 'signature';
  @IsString() @IsNotEmpty() fileData!: string;
  @IsString() @IsNotEmpty() mimeType!: string;
  @IsOptional() @IsString() @MaxLength(255) fileName?: string;
  @IsOptional() @IsString() @MaxLength(60) firmId?: string;
}

export class CreateDocumentTemplateDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name!: string;
  @IsOptional() @IsIn(['domestic_gst', 'export', 'simple', 'packing_list'])
  preset?: 'domestic_gst' | 'export' | 'simple' | 'packing_list';
  @IsOptional() @IsIn(['proforma', 'packing_list']) kind?: 'proforma' | 'packing_list';
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsBoolean() isDefault?: boolean;
}

export class UpdateDocumentTemplateDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsObject() config?: Record<string, unknown>;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class SetHsnRateDto {
  @IsString() @IsNotEmpty() @MaxLength(8) code!: string;
  @IsNumber() taxRatePct!: number;
  @IsOptional() @IsString() @MaxLength(10) effectiveFrom?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class ImportHsnMasterDto {
  @IsString() @IsNotEmpty() fileData!: string;
  @IsOptional() @IsString() @MaxLength(255) fileName?: string;
  @IsOptional() @IsString() @MaxLength(120) mimeType?: string;
}

export class CreateProformaDto {
  @IsUUID() leadId!: string;
  @IsOptional() @IsUUID() templateId?: string;
  /** Omit to prefill from the lead. */
  @IsOptional() @IsObject() data?: Record<string, unknown>;
}

export class UpdateProformaDto {
  @IsOptional() @IsUUID() templateId?: string;
  @IsOptional() @IsObject() data?: Record<string, unknown>;
}

export class CreatePackingListDto {
  @IsOptional() @IsUUID() proformaId?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsUUID() templateId?: string;
  @IsOptional() @IsObject() data?: Record<string, unknown>;
}

export class LinkPackingCustomerDto {
  /** The customer's phone, or leadId (a chat's lead). */
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsUUID() leadId?: string;
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  /** true = make a new lead when no lead has this number. */
  @IsOptional() @IsBoolean() create?: boolean;
}

export class SendProformaDto {
  @IsOptional() @IsUUID() conversationId?: string;
  @IsOptional() @IsString() @MaxLength(1000) message?: string;
  @IsOptional() @IsString() providerInstanceId?: string;
}

export class AcceptProformaDto {
  @IsOptional() @IsIn(['agent', 'po_upload']) via?: 'agent' | 'po_upload';
  @IsOptional() @IsString() @MaxLength(255) name?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsString() poFileData?: string;
  @IsOptional() @IsString() @MaxLength(120) poMimeType?: string;
  @IsOptional() @IsString() @MaxLength(255) poFileName?: string;
}

export class ReasonDto {
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
}

export class AddPaymentDto {
  @IsNumber() amount!: number;
  @IsOptional() @IsString() @MaxLength(10) receivedOn?: string;
  @IsOptional() @IsIn(['bank', 'upi', 'cash', 'cheque', 'tt', 'other']) mode?: string;
  @IsOptional() @IsString() @MaxLength(255) reference?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class PublicAcceptDto {
  @IsString() @IsNotEmpty() @MaxLength(255) name!: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

export class PackingImportDto {
  @IsArray() @IsUUID('all', { each: true }) submissionIds!: string[];
}
