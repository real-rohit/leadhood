import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { CALL_OUTCOMES, type CallOutcome } from '../assistant.types.js';

/** POST /assistant/coach (spec §3.7, WS-D). */
export class CoachDto {
  @IsUUID()
  leadId!: string;

  /** What the customer just said (default: their last message with text). */
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  customerText?: string;

  /** The customer message the member tapped (bubble menu). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  messageId?: string;

  /** reply | objection | price | close | revive */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  intent?: string;

  /** Practice mode: a harder customer line (max 3 a day). */
  @IsOptional()
  @IsBoolean()
  drill?: boolean;
}

/** POST /assistant/objection. */
export class ObjectionDto {
  @IsString()
  @MaxLength(600)
  said!: string;

  @IsOptional()
  @IsUUID()
  leadId?: string;
}

/** POST /assistant/call-summary {leadId, noteId?, outcome?, note?, transcript?}. */
export class CallSummaryDto {
  @IsUUID()
  leadId!: string;

  /** The call-recording note id (from get_lead_calls). */
  @IsOptional()
  @IsUUID()
  noteId?: string;

  @IsOptional()
  @IsIn([...CALL_OUTCOMES])
  outcome?: CallOutcome;

  /** The member's own one-line note. */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  transcript?: string;
}
