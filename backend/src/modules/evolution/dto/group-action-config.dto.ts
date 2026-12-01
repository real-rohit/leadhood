import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { APP_LANGUAGES, type AppLanguage } from '../../../shared/i18n/app-languages.js';

class GroupAllowedMemberDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  jid?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  /** start = may start new items, update = may move open items forward. Missing = both. */
  @IsOptional()
  @IsArray()
  @IsIn(['start', 'update'], { each: true })
  can?: ('start' | 'update')[];
}

class GroupItemUpdatesDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  templateIds?: string[];

  @IsOptional()
  @IsIn(['confirm', 'auto'])
  mode?: 'confirm' | 'auto';

  @IsOptional()
  @IsBoolean()
  allowOnBehalf?: boolean;
}

class GroupAliasDto {
  @IsString()
  @MaxLength(80)
  term!: string;

  @IsString()
  @MaxLength(200)
  meaning!: string;
}

/** What the AI does with a WhatsApp group's messages (group-action.util.ts). */
export class UpdateGroupActionConfigDto {
  @IsOptional()
  @IsIn(['none', 'create_product', 'fill_form', 'create_task', 'save_call_recording', 'make_packing_list', 'vendor_intake', 'em_meeting', 'provide_support', 'bot_review'])
  type?: 'none' | 'create_product' | 'fill_form' | 'create_task' | 'save_call_recording' | 'make_packing_list' | 'vendor_intake' | 'em_meeting' | 'provide_support' | 'bot_review';

  /**
   * bot_review: { actionFormat, reasons, perHour, screenshot, screenshotMessages, knowBox, dailySummary,
   * dailySummaryHour, approverUserIds, approverPhones } (only the sent keys change; cleaned in code).
   */
  @IsOptional()
  @IsObject()
  botReview?: Record<string, unknown> | null;

  /** provide_support (Leadhood workspace only): the workspace this group supports. */
  @IsOptional()
  @IsString()
  supportOrgId?: string | null;

  @IsOptional()
  @IsString()
  formId?: string | null;

  /** fill_form: more forms the same group fills (max 4); a post with no data for one is skipped. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(4)
  @IsUUID('all', { each: true })
  extraFormIds?: string[];

  /** make_packing_list: packing list format id (null = the org's first active one). */
  @IsOptional()
  @IsString()
  templateId?: string | null;

  /** make_packing_list: none | optional | required link to a PI. */
  @IsOptional()
  @IsIn(['none', 'optional', 'required'])
  packPiLink?: 'none' | 'optional' | 'required';

  /** make_packing_list: post the PDF back in the group. */
  @IsOptional()
  @IsBoolean()
  packSendPdf?: boolean;

  /** make_packing_list: also post a CSV file of the list in the group. */
  @IsOptional()
  @IsBoolean()
  packSendCsv?: boolean;

  /** make_packing_list: Gemini model that reads the photos (null = org default). */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  packModel?: string | null;

  @IsOptional()
  @IsIn(['confirm', 'auto'])
  mode?: 'confirm' | 'auto';

  /** Seconds of quiet before the AI reads a member's messages (10–300). */
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(300)
  waitSeconds?: number;

  /** Extra hints for the AI in this group. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instructions?: string;

  /** One-line bot messages (default true). */
  @IsOptional()
  @IsBoolean()
  shortMessages?: boolean;

  /** fill_form: after saving, name the questions still empty so they can be sent later (default false). */
  @IsOptional()
  @IsBoolean()
  reportMissing?: boolean;

  /** fill_form: show every saved answer after saving (default false). */
  @IsOptional()
  @IsBoolean()
  showAnswers?: boolean;

  /** fill_form: questions that name the same entry (max 3 keys). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @IsString({ each: true })
  sameEntryKeys?: string[];

  /** Shadow mode: read and save, never post in the group (default false). */
  @IsOptional()
  @IsBoolean()
  silent?: boolean;

  /** Language of the bot's replies; null = the org default. */
  @IsOptional()
  @IsIn([...APP_LANGUAGES, null])
  replyLanguage?: AppLanguage | null;

  /** create_task: who gets a task when the message names nobody (null = the sender). */
  @IsOptional()
  @IsUUID()
  defaultAssigneeUserId?: string | null;

  /** create_task: people who also get every task of this group on WhatsApp, with its reminders (max 5). */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsUUID('all', { each: true })
  alsoTellUserIds?: string[];

  /** create_task: WhatsApp reminder this many minutes before the due time (0 = off, max 1440). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  remindBeforeMinutes?: number;

  /** create_task: after the due time, a WhatsApp reminder every this many hours (0 = off, max 168). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(168)
  remindLateEveryHours?: number;

  /** create_task: no-date work, a WhatsApp reminder every this many days (0 = off, max 30). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(30)
  remindNoDateEveryDays?: number;

  /** Read every member of the group (no list needed; people who join later too). */
  @IsOptional()
  @IsBoolean()
  listenToAll?: boolean;

  /** vendor_intake: the person who posts is the vendor (their own number is the vendor phone). */
  @IsOptional()
  @IsBoolean()
  senderIsVendor?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => GroupAllowedMemberDto)
  allowedMembers?: GroupAllowedMemberDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => GroupAliasDto)
  aliases?: GroupAliasDto[];

  /** Move open chain items forward from this group's messages (works alongside `type`). */
  @IsOptional()
  @ValidateNested()
  @Type(() => GroupItemUpdatesDto)
  itemUpdates?: GroupItemUpdatesDto;
}

export class ResumeGroupActionDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  correction?: string;
}
