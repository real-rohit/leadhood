import { IsArray, IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { ASSIST_INTENTS } from '../assistant-assist.util.js';

/** POST /assistant/assist and /assistant/assist/stream (CONTRACT §13). */
export class AssistDto {
  @IsUUID()
  leadId!: string;

  @IsOptional()
  @IsString()
  conversationId?: string;

  @IsOptional()
  @IsString()
  taskId?: string;

  @IsIn([...ASSIST_INTENTS])
  intent!: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  messageText?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  currentDraft?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  instruction?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  variant?: string;

  @IsOptional()
  @IsString()
  providerInstanceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  clientTurnId?: string;
}

export class LeadIdDto {
  @IsUUID()
  leadId!: string;
}

export class PriceCheckDto extends LeadIdDto {
  @IsOptional()
  @IsArray()
  items?: Array<{ productId?: string; name?: string; qty?: number; unit?: string }>;

  @IsOptional()
  @IsNumber()
  askedPrice?: number;

  @IsOptional()
  @IsNumber()
  discountPercent?: number;
}

export class QuoteDraftDto extends LeadIdDto {
  @IsOptional()
  @IsArray()
  items?: Array<{ productId?: string; name?: string; qty?: number; unit?: string; rate?: number }>;

  @IsOptional()
  @IsNumber()
  discountPercent?: number;

  @IsOptional()
  @IsNumber()
  validityDays?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}

export class CallPrepDto extends LeadIdDto {
  @IsOptional()
  @IsBoolean()
  withTalkingPoints?: boolean;
}

export class TemplatePickDto extends LeadIdDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  purpose?: string;
}

export class StockLookupDto {
  @IsString()
  @MaxLength(200)
  query!: string;

  @IsOptional()
  @IsUUID()
  leadId?: string;
}

export class TimelineDto {
  @IsOptional()
  @IsNumber()
  days?: number;

  @IsOptional()
  @IsNumber()
  limit?: number;
}

export class ScheduleFollowupDto extends LeadIdDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  when?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  subject?: string;
}

export class CompleteTaskDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remark?: string;
}

export class ApplySummaryDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  stageName?: string | null;

  @IsOptional()
  @IsObject()
  followUp?: { dueAt: string; subject: string } | null;
}
