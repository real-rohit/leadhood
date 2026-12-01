import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ASSISTANT_EVENT_TYPES,
  ASSISTANT_SURFACES,
  CALL_OUTCOMES,
  type AssistantEventType,
  type AssistantSurface,
  type CallOutcome,
  type ChatContext,
  type DirectivePriorityLevel,
  type DirectiveSchedule,
  type DirectiveScope,
  type DirectiveStatus,
} from '../assistant.types.js';

/** One list for every surface (assistant.types.ts is the source; re-exported for existing imports). */
export { CALL_OUTCOMES, type CallOutcome };

/** POST /assistant/chat. Nested objects are checked again in the service. */
export class AssistantChatDto {
  @IsString()
  @MaxLength(4000)
  text!: string;

  /** { base64, mimeType } — a photo from the camera sheet. */
  @IsOptional()
  @IsObject()
  image?: { base64: string; mimeType: string };

  /** CONTRACT §4 context contract — what is on screen (leadId, conversationId, taskId, directiveId, surface, intent, messageId, selection, currentDraft, providerInstanceId, clientTurnId). */
  @IsOptional()
  @IsObject()
  context?: ChatContext;

  @IsOptional()
  @IsBoolean()
  voice?: boolean;
}

/** POST /assistant/draft-reply v2 (spec §3.7). Only leadId is required; the rest shape the draft. */
export class DraftReplyDto {
  @IsUUID()
  leadId!: string;

  @IsOptional()
  @IsString()
  messageId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  instruction?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  currentDraft?: string;

  @IsOptional()
  @IsIn(['suggested', 'shorter', 'softer', 'firmer', 'translated', 'expanded'])
  variant?: 'suggested' | 'shorter' | 'softer' | 'firmer' | 'translated' | 'expanded';

  @IsOptional()
  @IsIn(['english', 'hinglish', 'hindi'])
  language?: 'english' | 'hinglish' | 'hindi';

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  attachProductIds?: string[];

  @IsOptional()
  @IsString()
  providerInstanceId?: string;

  /** Put the price_check-approved rate into the text (highlighted). */
  @IsOptional()
  @IsBoolean()
  includeRate?: boolean;
}

/** POST /assistant/autopilot/run-item. text = the member's edited message (optional). */
export class AutopilotRunItemDto {
  @IsUUID()
  planId!: string;

  @IsString()
  @MaxLength(20)
  itemId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  text?: string;
}

export class AssistantEventDto {
  @IsIn([...ASSISTANT_EVENT_TYPES])
  type!: AssistantEventType;

  @IsOptional()
  @IsString()
  leadId?: string;

  @IsOptional()
  @IsString()
  conversationId?: string;

  @IsOptional()
  @IsString()
  taskId?: string;

  /** Which Focus key the event writes (default 'agent'). */
  @IsOptional()
  @IsIn([...ASSISTANT_SURFACES])
  surface?: AssistantSurface;

  /** call_starting: where the dial started (inbox, lead, tasks, powerhour…). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  source?: string;

  /** suggestion: the telemetry id and what happened to it. */
  @IsOptional()
  @IsString()
  suggestionId?: string;

  @IsOptional()
  @IsIn(['shown', 'acted', 'edited', 'dismissed', 'snoozed', 'fewer', 'expired'])
  result?: 'shown' | 'acted' | 'edited' | 'dismissed' | 'snoozed' | 'fewer' | 'expired';

  /** quote_sent */
  @IsOptional()
  @IsString()
  proformaId?: string;

  /** Free text ("interested: wants rates") or an object from the phone ({outcome, note, productIds…}). */
  @IsOptional()
  detail?: string | Record<string, unknown>;

  /** call_ended: the outcome the member tapped (saved as a call at once). */
  @IsOptional()
  @IsIn([...CALL_OUTCOMES])
  outcome?: CallOutcome;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  /** Sent by the phone (and its offline queue replay) so a retry can be told apart; accepted so validation does not reject the body. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string;
}

export class AssistantMessagesQueryDto {
  @IsOptional()
  @IsString()
  before?: string;

  @IsOptional()
  @IsString()
  limit?: string;

  /** One calendar day of the thread (org time zone): 'today' or 'YYYY-MM-DD'. Wins over `before`. */
  @IsOptional()
  @Matches(/^(today|\d{4}-\d{2}-\d{2})$/)
  day?: string;
}

export class DirectiveDto {
  @IsString()
  @MaxLength(2000)
  text!: string;

  /** { all?, userIds?, teamIds?, roles? } */
  @IsObject()
  audience!: { all?: boolean; userIds?: string[]; teamIds?: string[]; roles?: string[] };

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  leadIds?: string[];

  @IsOptional()
  @IsInt()
  priority?: number;

  @IsOptional()
  @IsString()
  expiresAt?: string | null;

  @IsOptional()
  @IsBoolean()
  assignLeads?: boolean;

  /* Instructions v2 (addendum A1) */
  @IsOptional()
  @IsIn(['normal', 'high', 'urgent'])
  priorityLevel?: DirectivePriorityLevel;

  /** { kind: members|team|member|leads|segment, segmentPresetId? } */
  @IsOptional()
  @IsObject()
  scope?: DirectiveScope | null;

  @IsOptional()
  @IsIn(['once', 'daily', 'until_done'])
  schedule?: DirectiveSchedule;

  /** HH:mm org time (daily only). */
  @IsOptional()
  @IsString()
  @MaxLength(5)
  scheduleTime?: string | null;

  /** ISO weekdays 1..7 (daily only). */
  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  scheduleDays?: number[] | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  voiceKey?: string | null;

  @IsOptional()
  @IsNumber()
  voiceSeconds?: number | null;
}

/** POST /assistant/directives/voice — the owner's recorded instruction (base64). */
export class DirectiveVoiceDto {
  @IsString()
  @MaxLength(7_500_000)
  fileData!: string;

  @IsString()
  @MaxLength(100)
  mimeType!: string;
}

export class UpdateDirectiveDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  text?: string;

  @IsOptional()
  @IsObject()
  audience?: { all?: boolean; userIds?: string[]; teamIds?: string[]; roles?: string[] };

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  leadIds?: string[];

  @IsOptional()
  @IsInt()
  priority?: number;

  @IsOptional()
  @IsString()
  expiresAt?: string | null;

  @IsOptional()
  @IsIn(['active', 'paused', 'snoozed', 'done', 'archived'])
  status?: DirectiveStatus;

  /* Instructions v2 */
  @IsOptional()
  @IsIn(['normal', 'high', 'urgent'])
  priorityLevel?: DirectivePriorityLevel;

  @IsOptional()
  @IsObject()
  scope?: DirectiveScope | null;

  @IsOptional()
  @IsIn(['once', 'daily', 'until_done'])
  schedule?: DirectiveSchedule;

  @IsOptional()
  @IsString()
  @MaxLength(5)
  scheduleTime?: string | null;

  @IsOptional()
  @IsArray()
  @IsInt({ each: true })
  scheduleDays?: number[] | null;

  /** Snooze until this time (status becomes 'snoozed'). */
  @IsOptional()
  @IsString()
  snoozedUntil?: string | null;
}

/** POST /assistant/directives/:id/answer-ask — one answer to one of the copilot's asks. */
export class DirectiveAnswerAskDto {
  @IsInt()
  @Min(0)
  @Max(5)
  index!: number;

  @IsString()
  @MaxLength(240)
  text!: string;
}

/** POST /assistant/directives/:id/note and POST …/:id/done { note? } */
export class DirectiveNoteDto {
  @IsString()
  @MaxLength(600)
  text!: string;
}

export class DirectiveDoneDto {
  @IsOptional()
  @IsString()
  @MaxLength(600)
  note?: string;
}

/** GET /assistant/directives?status=&memberId=&scope=&q= */
export class DirectiveListQueryDto {
  @IsOptional()
  @IsIn(['active', 'paused', 'snoozed', 'done', 'archived', 'expired', 'all'])
  status?: string;

  @IsOptional()
  @IsUUID()
  memberId?: string;

  @IsOptional()
  @IsIn(['members', 'team', 'member', 'leads', 'segment'])
  scope?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class SnoozeNudgeDto {
  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(1440)
  minutes?: number;
}

export class NudgeFewerDto {
  /** Watch kind to quiet (defaults to the kind in the :key). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  kind?: string;

  /** Telemetry row to mark `fewer`. */
  @IsOptional()
  @IsString()
  suggestionId?: string;
}

export class SuggestionsReportQueryDto {
  @IsOptional()
  @IsString()
  days?: string;

  /** Owner/admin: one member's rows. */
  @IsOptional()
  @IsString()
  userId?: string;
}

export class WatchSettingsDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  startHour?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(24)
  endHour?: number;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(240)
  hotReplyMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(1440)
  escalateAfterMinutes?: number;

  @IsOptional()
  @IsBoolean()
  notifyManagers?: boolean;

  /** Org-wide daily USD cap for the members' AI Agent (0 = no LLM work). */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  assistantDailyUsd?: number;

  /** Daily USD cap per member for the AI Agent. */
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  memberDailyBudgetUsd?: number;

  /* spec §3.11 — resolved + merged with definedOnly() in AssistantWatchService (WS-F) */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  dailyInterjections?: number;

  @IsOptional()
  @IsIn(['off', 'signals_while_open', 'every_open_chat'])
  coachPrecompute?: 'off' | 'signals_while_open' | 'every_open_chat';

  @IsOptional()
  @IsBoolean()
  callSummary?: boolean;

  @IsOptional()
  @IsIn(['off', 'draft', 'draft_and_send'])
  quoteMode?: 'off' | 'draft' | 'draft_and_send';

  /** { enabled, hour } */
  @IsOptional()
  @IsObject()
  nightlyPrep?: { enabled: boolean; hour: number };

  @IsOptional()
  @IsBoolean()
  leadMemoryWrites?: boolean;

  /** { handoff?, promise_due?, quote_waiting?, going_cold?, buying_signal?, visit_tomorrow? } */
  @IsOptional()
  @IsObject()
  nudges?: Record<string, boolean>;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(240)
  handoffUrgentAfterMin?: number;

  /* addendum C */
  @IsOptional()
  @IsBoolean()
  memberMemoryEdit?: boolean;

  @IsOptional()
  @IsBoolean()
  directiveReports?: boolean;

  @IsOptional()
  @IsBoolean()
  directiveRestate?: boolean;

  @IsOptional()
  @IsBoolean()
  segmentRefresh?: boolean;

  @IsOptional()
  @IsBoolean()
  ownerSeesMemberMemory?: boolean;

  /** ≤10 × 240 chars, ordered, replace semantics. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @MaxLength(240, { each: true })
  copilotRules?: string[];
}

/** POST /assistant/directives/ask */
export class AskBossDto {
  @IsString()
  @MaxLength(2000)
  text!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  leadIds?: string[];
}

/** POST /assistant/directives/:id/answer */
export class AnswerQuestionDto {
  @IsOptional()
  @IsIn(['approve', 'decline'])
  verdict?: 'approve' | 'decline';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  text?: string;
}

/**
 * PATCH /assistant/brief/:userId — a member's Morning Brief setup; only the fields sent change
 * (null = back to the default). Shapes are checked by member-brief.ts (briefProblem).
 */
export class MemberBriefDto {
  /** [{ id, on, size? }] merged by id; listReplace ["sections"] = the sent order is the whole order. */
  @IsOptional()
  @IsArray()
  sections?: Array<Record<string, unknown>> | null;

  /** Owner sections [{ id?, title, kind, … }] merged by id (max 5). */
  @IsOptional()
  @IsArray()
  custom?: Array<Record<string, unknown>> | null;

  @IsOptional()
  @IsString()
  time?: string | null;

  @IsOptional()
  @IsArray()
  days?: string[] | null;

  @IsOptional()
  @IsString()
  length?: string | null;

  @IsOptional()
  @IsString()
  note?: string | null;

  @IsOptional()
  @IsBoolean()
  memberCanEdit?: boolean | null;

  @IsOptional()
  @IsObject()
  listRemove?: Record<string, string[]>;

  @IsOptional()
  @IsArray()
  listReplace?: string[];

  @IsOptional()
  @IsString()
  copyFromUserId?: string;

  @IsOptional()
  @IsBoolean()
  reset?: boolean;
}

/** POST /assistant/brief/:userId/preview — `brief` = a setup not saved yet (owner / admin / their manager). */
export class MemberBriefPreviewDto {
  @IsOptional()
  @IsObject()
  brief?: Record<string, unknown>;
}
