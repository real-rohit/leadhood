import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  Matches,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  OpsFieldDefinition,
  OpsFormAudience,
  OpsFormLeadLink,
  OpsFormMaster,
  OpsFormSettings,
} from '../../../core/database/schema/operations.js';

export class OpsFormAudienceDto implements OpsFormAudience {
  @IsIn(['all', 'roles', 'users'])
  mode!: 'all' | 'roles' | 'users';

  @ValidateIf((o) => o.mode === 'roles')
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(['agent', 'manager'], { each: true })
  roles?: ('agent' | 'manager')[];

  @ValidateIf((o) => o.mode === 'users')
  @IsArray()
  @ArrayNotEmpty()
  @IsUUID('4', { each: true })
  userIds?: string[];
}

export class OpsFormSettingsDto implements OpsFormSettings {
  @IsOptional()
  @IsBoolean()
  autoTimestamp?: boolean;

  @IsOptional()
  @IsString()
  priorEntryKey?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  priorEntryShowKeys?: string[];

  @IsOptional()
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsUUID('4')
  triggerFlowTemplateId?: string | null;

  /** Form ↔ lead link; shape checked in FormLeadLinkService.normalizeLeadLink. */
  @IsOptional()
  @IsObject()
  leadLink?: OpsFormLeadLink;

  @IsOptional()
  @IsBoolean()
  allowOffline?: boolean;

  /** Operations costing item reference; checked by OpsCostingService.setItemReference. */
  @IsOptional()
  @IsObject()
  costItemRef?: { mode: 'field' | 'lookup'; fieldKey: string };

  /** Own records: assignee question that names the entry's owner (null = off). */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  ownerFieldKey?: string | null;

  /** Master list setup (null = not a master); checked by assertMasterSetting. */
  @IsOptional()
  @IsObject()
  master?: OpsFormMaster | null;

  /** AI purpose, examples, rules and duplicate check: shapes checked by validateFormAiSettings. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  aiPurpose?: string;

  @IsOptional()
  @IsArray()
  aiExamples?: Array<Record<string, unknown>>;

  @IsOptional()
  @IsArray()
  rules?: OpsFormSettings['rules'];

  @IsOptional()
  @IsObject()
  duplicateCheck?: OpsFormSettings['duplicateCheck'];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  howToVideoUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  industryTag?: string;
}

export class CreateOpsFormDto {
  /** Owner groups (Task Engine) this form sits in. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  groupIds?: string[];

  /** Folder on the forms list; empty string or null takes it out of its folder. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  folder?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  fields?: OpsFieldDefinition[];

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OpsFormAudienceDto)
  audience?: OpsFormAudienceDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OpsFormSettingsDto)
  settings?: OpsFormSettingsDto;
}

export class UpdateOpsFormDto {
  /** Owner groups (Task Engine) this form sits in. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  groupIds?: string[];

  /** Folder on the forms list; empty string or null takes it out of its folder. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  folder?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsArray()
  fields?: OpsFieldDefinition[];

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OpsFormAudienceDto)
  audience?: OpsFormAudienceDto;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OpsFormSettingsDto)
  settings?: OpsFormSettingsDto;
}

export class SubmitOpsFormDto {
  @IsObject()
  payload!: Record<string, unknown>;

  @IsOptional()
  @IsUUID('4')
  sessionId?: string;

  /** App's id for an offline-queued entry; resending it returns the saved entry. */
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,64}$/)
  clientSubmissionId?: string;

  /** Save even when the form's duplicate check finds the same answers recently. */
  @IsOptional()
  @IsBoolean()
  allowDuplicate?: boolean;

  /**
   * Edit only: check the answers against the form as it is TODAY and store that as the
   * slip's questions, instead of the questions it was filled with. Answers under
   * questions the form no longer has are dropped — how an old slip is moved onto renamed
   * keys. Managers and the owner only; the replaced answers are kept as a version.
   */
  @IsOptional()
  @IsBoolean()
  useCurrentForm?: boolean;
}

export class OpsFormWidgetUpdateDto {
  @IsString()
  widgetKey!: string;

  @IsBoolean()
  enabled!: boolean;
}

export class UpsertOpsFormWidgetsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OpsFormWidgetUpdateDto)
  widgets!: OpsFormWidgetUpdateDto[];
}

/** Turn a form into a master list (nameKey = its name question) or back (null). */
export class SetOpsFormMasterDto {
  @IsOptional()
  @IsString()
  @MaxLength(128)
  nameKey?: string | null;
}

export class SetOpsMasterItemActiveDto {
  @IsBoolean()
  active!: boolean;
}

/** Match names against a master list (record = put unmatched ones on its "new names" list). */
export class MatchOpsMasterNamesDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  names!: string[];

  @IsOptional()
  @IsBoolean()
  record?: boolean;
}

export class AddOpsMasterAliasDto {
  @IsString()
  @MaxLength(200)
  alias!: string;
}

export class DismissOpsMasterNewNameDto {
  @IsString()
  @MaxLength(200)
  name!: string;
}

/** Which question of which form to turn into a lookup of which master. */
export class PreviewOpsMasterConversionDto {
  @IsUUID()
  formId!: string;

  @IsString()
  @MaxLength(128)
  fieldKey!: string;

  @IsUUID()
  masterId!: string;
}

export class ApplyOpsMasterConversionDto extends PreviewOpsMasterConversionDto {
  /** Typed answer → master item id, or "__new__" to create the item. */
  @IsOptional()
  @IsObject()
  mappings?: Record<string, string>;

  /** Accept close spellings (not only exact / also-called matches). */
  @IsOptional()
  @IsBoolean()
  acceptSpelling?: boolean;

  /** This form's question key → master question key to fill from the chosen item. */
  @IsOptional()
  @IsObject()
  fillMap?: Record<string, string>;

  @IsOptional()
  @IsBoolean()
  overwriteFill?: boolean;
}

export class UndoOpsMasterConversionDto {
  @IsUUID()
  undoId!: string;
}

/** Merge item `fromItemId` into `intoItemId` of a master (confirm=false only counts). */
export class MergeOpsMasterItemsDto {
  @IsUUID()
  fromItemId!: string;

  @IsUUID()
  intoItemId!: string;

  @IsOptional()
  @IsBoolean()
  confirm?: boolean;
}
