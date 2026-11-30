import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import {
  DUTY_KINDS,
  EMPLOYEE_TEMPLATE_KEYS,
  MAX_EMPLOYEE_DAILY_USD,
} from '../assistant-employees.util.js';
import { PRESETS } from '../../ai-employees/contracts.js';
import { TOOL_PACK_KEYS } from '../../ai-employees/engine/tool-packs.js';

export class EmployeeAvatarDto {
  @IsString()
  @MaxLength(20)
  icon!: string;

  @IsString()
  @MaxLength(20)
  color!: string;

  /** Face (employee-character.util.ts cleans it). */
  @IsOptional()
  @IsObject()
  face?: Record<string, unknown>;

  /** Personality (employee-character.util.ts cleans it). */
  @IsOptional()
  @IsObject()
  personality?: Record<string, unknown>;
}

export class EmployeeWatchesDto {
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  userIds?: string[];

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  teamIds?: string[];

  /** v2: org-wide READ of chats the AI bot answered (never customer sends). */
  @IsOptional()
  @IsBoolean()
  aiBotChats?: boolean;
}

export class EmployeeDutyDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  id?: string;

  @IsIn([...DUTY_KINDS])
  kind!: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  at!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  days?: string[];

  @IsOptional()
  @IsBoolean()
  on?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  text?: string | null;
}

export class EmployeeToolsDto {
  @IsOptional()
  @IsBoolean()
  suggest?: boolean;

  @IsOptional()
  @IsBoolean()
  act?: boolean;

  /** Same as toolPack (the views show the pack here); null / '' = by template. */
  @IsOptional()
  @IsIn([...TOOL_PACK_KEYS, ''], { message: `tools.pack must be one of: ${TOOL_PACK_KEYS.join(', ')} (or "" = by template)` })
  pack?: string | null;
}

/** PATCH /assistant/employees/:id — only the fields sent change. */
export class UpdateEmployeeDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  title?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeAvatarDto)
  avatar?: EmployeeAvatarDto;

  /** Face: { eyes, trait, hue, seed } (merged into the stored avatar). */
  @IsOptional()
  @IsObject()
  face?: Record<string, unknown>;

  /** Personality: { tone, energy, emoji, style, forCustomers } (merged into the stored avatar). */
  @IsOptional()
  @IsObject()
  personality?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  job?: string;

  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  reportsTo?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeWatchesDto)
  watches?: EmployeeWatchesDto;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EmployeeDutyDto)
  duties?: EmployeeDutyDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeToolsDto)
  tools?: EmployeeToolsDto;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(MAX_EMPLOYEE_DAILY_USD)
  dailyBudgetUsd?: number;

  @IsOptional()
  @IsIn(['active', 'paused'])
  status?: 'active' | 'paused';

  /** v2: the tool pack it is offered ('' = by template). */
  @IsOptional()
  @IsIn([...TOOL_PACK_KEYS, ''], { message: `toolPack must be one of: ${TOOL_PACK_KEYS.join(', ')} (or "" = by template)` })
  toolPack?: string;
}

/** POST /assistant/employees — hire (from a template, or blank). */
export class CreateEmployeeDto extends UpdateEmployeeDto {
  @IsOptional()
  @IsIn([...EMPLOYEE_TEMPLATE_KEYS])
  template?: string;

  /** v2 hiring (sent only when `aiEmployeesV2` is on): role, preset and sponsor; it starts in probation. */
  @IsOptional()
  @IsIn(['sales_supervisor', 'followup_desk', 'quality_auditor', 'order_desk', 'collections_desk', 'lead_intake', 'purchase_desk', 'reputation_desk'])
  role?: string;

  @IsOptional()
  @IsIn([...PRESETS])
  preset?: string;

  @IsOptional()
  @IsUUID()
  sponsorUserId?: string;

  /** "Act like me": the owner types ACT LIKE ME. */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  confirmText?: string;
}

/** POST /assistant/employees/:id/run — a saved duty by id, or a one-off by kind. */
export class RunEmployeeDutyDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  dutyId?: string;

  @IsOptional()
  @IsIn([...DUTY_KINDS])
  kind?: string;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  text?: string;
}

/** POST /assistant/employees/:id/messages */
export class EmployeeMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  text!: string;
}

/** GET /assistant/employees/:id/thread */
/** Stop all / Pause one (employeeId) and resume. */
export class EmployeeStopDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

export class EmployeeHoldsQueryDto {
  @IsOptional()
  @IsIn([
    'pending',
    'approved',
    'executed',
    'rejected',
    'expired',
    'cancelled',
    'stale',
  ])
  status?: string;

  @IsOptional()
  @IsUUID()
  employeeId?: string;
}

/** Approve · Edit & approve · Always allow like this · No, because… */
export class EmployeeHoldDecisionDto {
  @IsIn(['approve', 'reject'])
  action!: 'approve' | 'reject';

  @IsOptional()
  @IsObject()
  editedArgs?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  alwaysAllow?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** Diary of one org day (YYYY-MM-DD in the org time zone; default today). */
export class EmployeeDiaryQueryDto {
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;
}

export class EmployeeThreadQueryDto {
  @IsOptional()
  @IsString()
  before?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number;

  /** A boss reading its thread with a watched member (read-only). */
  @IsOptional()
  @IsUUID()
  userId?: string;
}

/** GET /assistant/employees/reports */
export class EmployeeReportsQueryDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(50)
  limit?: number;
}

/* ----- v2 (WS5): preview, grants, batch decide, journal, budget, memory, send guard ----- */

export class EmployeePreviewWatchesDto {
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  userIds?: string[];
}

export class EmployeePreviewDto {
  @IsOptional()
  @IsIn([...PRESETS])
  preset?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeePreviewWatchesDto)
  watches?: EmployeePreviewWatchesDto;
}

export class EmployeeGrantLimitsDto {
  @IsOptional() @IsNumber() @Min(0) @Max(10000) perDay?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1000) perRun?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) perLead?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1000) rowCap?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(10000) recipientCap?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(10000000) amountCeilingInr?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100) discountCeilingPct?: number;
  @IsOptional() @IsObject() scope?: { leads?: 'watched' | 'all' };
}

export class EmployeeGrantRowDto {
  @IsNumber()
  @Min(0)
  @Max(8)
  tier!: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  tool?: string | null;

  @IsIn(['off', 'suggest', 'ask', 'auto'])
  mode!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeGrantLimitsDto)
  limits?: EmployeeGrantLimitsDto;
}

export class UpdateEmployeeGrantsDto {
  @IsOptional()
  @IsIn([...PRESETS])
  preset?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  confirmText?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EmployeeGrantRowDto)
  rows?: EmployeeGrantRowDto[];
}

export class EmployeeBatchDecisionItemDto {
  @IsUUID()
  holdId!: string;

  @IsIn(['approve', 'reject'])
  action!: 'approve' | 'reject';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class EmployeeBatchDecisionDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EmployeeBatchDecisionItemDto)
  items!: EmployeeBatchDecisionItemDto[];
}

export class EmployeeJournalQueryDto {
  @IsOptional()
  @Matches(/^\d+$/)
  cursor?: string;

  /** Comma list of journal kinds, e.g. write,hold,deny or would_do. */
  @IsOptional()
  @Matches(/^[a-z_,]{1,200}$/)
  kind?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class EmployeeQuietHoursDto {
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  from!: string;

  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  to!: string;
}

export class UpdateEmployeeBudgetDto {
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  dailyBudgetInr?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeQuietHoursDto)
  quietHours?: EmployeeQuietHoursDto;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  perEmployeePerDayEvolution?: number;
}

export class UpdateEmployeeMemoryDto {
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  text!: string;
}

export class RestoreEmployeeMemoryDto {
  @IsNumber()
  @Min(1)
  version!: number;
}

export class UpdateSendGuardDto {
  @IsOptional() @IsBoolean() mcpKeyWindowCheck?: boolean;
  @IsOptional()
  @ValidateNested()
  @Type(() => EmployeeQuietHoursDto)
  quietHours?: EmployeeQuietHoursDto;
  @IsOptional() @IsNumber() @Min(0) @Max(20) perLeadPerDay?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(500) perEmployeePerDay?: number;
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(200)
  perEmployeePerDayEvolution?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(10) perVendorPerDay?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(1000000) metaTier?: number;
  @IsOptional() @IsNumber() @Min(0.01) @Max(1) metaTierShare?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(120) botRecentReplyMinutes?: number;
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(240)
  quietHoursRecentCustomerMinutes?: number;
}

export class DecidePromotionDto {
  @IsBoolean()
  accept!: boolean;
}

export class ReviewSampleDto {
  @IsIn(['right', 'wrong'])
  verdict!: 'right' | 'wrong';
}
