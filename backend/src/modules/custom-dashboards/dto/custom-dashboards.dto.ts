import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { DASHBOARD_ICONS } from '../dashboard-icons.js';

export const CUSTOM_DASHBOARD_SOURCES = ['claude', 'chatgpt', 'other'] as const;
export type CustomDashboardSource = (typeof CUSTOM_DASHBOARD_SOURCES)[number];

/** 3 MB of HTML — a big single-file dashboard is ~100 KB. */
export const CUSTOM_DASHBOARD_MAX_HTML = 3 * 1024 * 1024;

export class CreateCustomDashboardDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(CUSTOM_DASHBOARD_MAX_HTML)
  html!: string;

  /** Theme icon (dashboard-icons.ts). */
  @IsOptional()
  @IsIn(DASHBOARD_ICONS)
  icon?: string;

  @IsOptional()
  @IsIn(CUSTOM_DASHBOARD_SOURCES)
  source?: CustomDashboardSource;

  @IsOptional()
  @IsArray()
  @IsIn(['manager', 'agent'], { each: true })
  visibleToRoles?: string[];

  /** Members who may open it besides owner/admin (with visibleToRoles: either one matching is enough). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  visibleToUserIds?: string[];

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  /** Also listed in the mobile app (default off = web only). */
  @IsOptional()
  @IsBoolean()
  showInApp?: boolean;

  /** Owner's folder on the list page ("Factory", "Sales"). Empty = ungrouped. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  groupName?: string;
}

export class UpdateCustomDashboardDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  description?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(CUSTOM_DASHBOARD_MAX_HTML)
  html?: string;

  /** Short note saved with the new HTML version ("filters added"). */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  note?: string;

  /** Theme icon (dashboard-icons.ts); null = back to the name's emoji / the default. */
  @IsOptional()
  @IsIn(DASHBOARD_ICONS)
  icon?: string | null;

  @IsOptional()
  @IsIn(CUSTOM_DASHBOARD_SOURCES)
  source?: CustomDashboardSource;

  @IsOptional()
  @IsArray()
  @IsIn(['manager', 'agent'], { each: true })
  visibleToRoles?: string[];

  /** Members who may open it besides owner/admin (with visibleToRoles: either one matching is enough). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  visibleToUserIds?: string[];

  @IsOptional()
  @IsBoolean()
  pinned?: boolean;

  /** Also listed in the mobile app (default off = web only). */
  @IsOptional()
  @IsBoolean()
  showInApp?: boolean;

  /** Owner's folder on the list page ("Factory", "Sales"). Empty = ungrouped. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  groupName?: string | null;
}

export class RenameDashboardGroupDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  from!: string;

  /** New name; empty = remove the group (its dashboards become ungrouped). */
  @IsString()
  @MaxLength(60)
  to!: string;
}

export class SetDashboardDataDto {
  @IsObject()
  data!: Record<string, unknown>;

  /** true = merge into the stored document instead of replacing it. */
  @IsOptional()
  @IsBoolean()
  merge?: boolean;
}

export class CallDashboardToolDto {
  @IsOptional()
  @IsObject()
  args?: Record<string, unknown>;

  /** Set by the Leadhood app (never the page) after the viewer tapped Allow on a delete. */
  @IsOptional()
  @IsBoolean()
  approved?: boolean;
}
