/**
 * Chat brain v3, package P14: follow-ups, hand-overs and win-back that use what the system already knows.
 * Design: docs/ai/chat-brain-v3-recommendation-2026-11.md §3, §6.3, §6.4;
 * docs/ai/top-seller-agent-deep-dive-2026-11.md §4.6, §4.8, §4.9; docs/ai/mined-sales-examples-stone-expert.md.
 *
 * Pure types and constants: no Nest, no DB. Everything here is off unless the org switches it on
 * (organizations.settings.followupsV3.enabled); with it off, today's follow-ups and hand-overs run unchanged.
 */
import type { BusinessVocabulary } from '../../products/business-vocabulary/business-vocabulary.util.js';

// ───────────────────────── Settings (organizations.settings.followupsV3) ─────────────────────────

export type FollowupsV3Settings = {
  /** Master switch. Off = today's behaviour everywhere. */
  enabled: boolean;
  /** Inside the 24-hour window: write the follow-up from the customer file (never a blind template). */
  contextDrafts: boolean;
  /** Outside the window: only a template whose variables are filled truthfully; none fits = no send. */
  truthfulTemplates: boolean;
  /** Use the best follow-up time prepared while the chat was quiet (P7), else today's schedule. */
  bestTime: boolean;
  /** "Kal 4 baje", "after Diwali" → a dated follow-up or task for the right person. */
  promisedTimes: boolean;
  /** Hand-over: three-line summary + deal memory in the note, the task and the notification. */
  handoverContext: boolean;
  /** Hand-over: one honest holding line to the customer in their language (only when none was sent). */
  holdingLine: boolean;
  /** Alert the assigned person when the buyer reaches a closing moment. */
  hotLeadAlert: boolean;
  /** Lost reasons: one cheap model call picks a reason from the fixed list when a lead is marked lost. */
  lostReasons: boolean;
  /** Win-back proposals when the reason a lead was lost changes. */
  winBack: boolean;
  /** Most win-back proposals made per day (and most approved ones queued per day). */
  winBackDailyCap: number;
  /** A price counts as dropped at this percent below the price when the lead was lost. */
  winBackMinPriceDropPercent: number;
  /** No second win-back to a lead within this many days. */
  winBackCooldownDays: number;
};

export const DEFAULT_FOLLOWUPS_V3_SETTINGS: FollowupsV3Settings = {
  enabled: false,
  contextDrafts: true,
  truthfulTemplates: true,
  bestTime: true,
  promisedTimes: true,
  handoverContext: true,
  holdingLine: true,
  hotLeadAlert: true,
  lostReasons: true,
  winBack: false,
  winBackDailyCap: 20,
  winBackMinPriceDropPercent: 5,
  winBackCooldownDays: 90,
};

export const FOLLOWUPS_V3_LIMITS = {
  winBackDailyCap: [1, 200],
  winBackMinPriceDropPercent: [1, 50],
  winBackCooldownDays: [14, 365],
} as const satisfies Partial<
  Record<keyof FollowupsV3Settings, readonly [number, number]>
>;

export type FollowupsV3Feature = Exclude<
  keyof FollowupsV3Settings,
  | 'enabled'
  | 'winBackDailyCap'
  | 'winBackMinPriceDropPercent'
  | 'winBackCooldownDays'
>;

/** A feature runs only with the master switch and its own switch on. */
export function featureOn(
  s: FollowupsV3Settings | null | undefined,
  f: FollowupsV3Feature,
): boolean {
  return !!s?.enabled && !!s[f];
}

// ───────────────────────── Customer language and what is already known ─────────────────────────

export type CustomerLanguage = 'english' | 'hinglish' | 'hindi';

/**
 * Things a follow-up might ask. A slot the customer already answered must never be asked again
 * (the "material kis kaam ke liye chahiye?" after "Flooring" case).
 */
export const KNOWN_SLOTS = [
  'use',
  'city',
  'quantity',
  'product',
  'budget',
  'timeline',
  'name',
  'visit',
] as const;
export type KnownSlot = (typeof KNOWN_SLOTS)[number];

// ───────────────────────── Follow-up drafter (also for brain v3 / P6) ─────────────────────────

export type DraftTurn = {
  role: 'customer' | 'ai' | 'staff';
  text: string;
  at?: string | null;
};

/** Everything the drafter reads. Built from the DB for a real lead, or from a golden-set scenario. */
export type FollowupDraftInput = {
  /** Real name or null (raw handles are dropped before this point). */
  customerName: string | null;
  language: CustomerLanguage;
  /** <customer_file> block from P5 ('' when the org has it off). */
  customerFileText: string;
  /** Deal memory summary (prices quoted, open promises). */
  dealSummary: string;
  /** <prepared_while_quiet> block from P7 ('' when none). */
  preparedText: string;
  /** Prepared next move, when P7 made one. */
  nextMove: string | null;
  /** Slots already answered, with the answer (shown to the model, and checked after). */
  known: Partial<Record<KnownSlot, string>>;
  chat: DraftTurn[];
  /** Follow-ups sent since the customer's last message (do not repeat them). */
  unanswered: string[];
  /** What this follow-up is for (a playbook step, a win-back reason). Never sent as is. */
  plannedIdea: string | null;
  /** A true reason to write now, when the system has one (lot arrived, price dropped). */
  trueReason: string | null;
  /** Product the photo will show (the worker attaches it), if any. */
  productName: string | null;
  /** Org rules the old follow-up writer also obeys (banned words, no promises). */
  ruleBlock: string;
  businessName: string | null;
  /** The business's own words (kind words, units, uses) for the draft checks; none = language words only. */
  vocab?: BusinessVocabulary;
};

export type FollowupDraft = {
  message: string;
  /** The reason the draft gives the customer to reply (for the trace). */
  reasonGiven: string;
  language: CustomerLanguage;
  model: string | null;
  costUsd: number;
  /** Code checks + policy gate hits on the final text (empty = clean). */
  hits: DraftHit[];
  attempts: number;
};

export type DraftHitKind =
  | 'asks_known'
  | 'raw_handle'
  | 'wrong_language'
  | 'no_reason'
  | 'repeats_unanswered'
  | 'too_long'
  | 'policy';

export type DraftHit = { kind: DraftHitKind; detail: string };

/** Token under which FollowupsModule provides the drafter (brain v3 / P6 can take it @Optional()). */
export const FOLLOWUP_CONTEXT_DRAFTER = Symbol('FOLLOWUP_CONTEXT_DRAFTER');

/** What P6 (brain v3) can call to draft a follow-up for a lead. Never sends. */
export interface FollowupContextDrafterProvider {
  draftForLead(
    organizationId: string,
    leadId: string,
    conversationId: string,
    opts?: {
      plannedIdea?: string | null;
      trueReason?: string | null;
      productName?: string | null;
    },
  ): Promise<
    { ok: true; draft: FollowupDraft } | { ok: false; reason: string }
  >;
}

/** ai_usage_logs.operation_type of the drafter. */
export const FOLLOWUP_DRAFT_AI_OP = 'followup_context_draft' as const;
export const LOST_REASON_AI_OP = 'lost_reason_classify' as const;
/** The brain's reply model when the org set none (chat brain v3 default). */
export const DEFAULT_DRAFT_MODEL = 'claude-sonnet-5-5' as const;
export const LOST_REASON_MODEL_HINT = 'claude-haiku-5-5' as const;

// ───────────────────────── Hand-over ─────────────────────────

export type HandoverContext = {
  /** What the customer wants / what was offered and shown / what is open (the gap). */
  lines: [string, string, string];
  /** Deal memory summary text (prices, promises, validity). */
  deal: string;
  language: CustomerLanguage;
  customerName: string | null;
};

// ───────────────────────── Lost reasons ─────────────────────────

export const LOST_REASONS = [
  'price_too_high',
  'bought_elsewhere',
  'not_stocked',
  'shade_or_design',
  'freight_or_distance',
  'not_now',
  'no_response',
  'budget_or_project_cancelled',
  'quality_or_trust',
  'just_browsing',
  'other',
] as const;
export type LostReasonCode = (typeof LOST_REASONS)[number];

/** English labels (the web and app translate them through i18n). */
export const LOST_REASON_LABEL: Record<LostReasonCode, string> = {
  price_too_high: 'Price too high',
  bought_elsewhere: 'Bought elsewhere',
  not_stocked: 'We do not have it',
  shade_or_design: 'Shade or design not right',
  freight_or_distance: 'Freight or distance',
  not_now: 'Not now (later)',
  no_response: 'No response',
  budget_or_project_cancelled: 'Budget or project cancelled',
  quality_or_trust: 'Quality or trust',
  just_browsing: 'Just browsing',
  other: 'Other',
};

/** Reasons a later change in the business can answer (the only ones win-back looks at). */
export const WINBACK_REASONS: readonly LostReasonCode[] = [
  'price_too_high',
  'not_stocked',
  'shade_or_design',
  'freight_or_distance',
];

export type LostReasonSource = 'ai' | 'staff' | 'backfill';

/** What was true when the lead was lost: win-back compares against it. Ids and small values only. */
export type LostSnapshot = {
  products?: {
    id: string;
    name: string;
    price: number | null;
    unit?: string | null;
  }[];
  /** What they wanted that we did not have (not_stocked / shade). */
  wanted?: string | null;
  city?: string | null;
  categoryIds?: string[];
};

// ───────────────────────── Win-back ─────────────────────────

export const WINBACK_CHANGE_KINDS = [
  'price_drop',
  'now_in_stock',
  'new_arrival',
  'freight_changed',
] as const;
export type WinbackChangeKind = (typeof WINBACK_CHANGE_KINDS)[number];

export const WINBACK_STATUSES = [
  'proposed',
  'approved',
  'rejected',
  'queued',
  'sent',
  'skipped',
  'expired',
] as const;
export type WinbackStatus = (typeof WINBACK_STATUSES)[number];

/** Proposals not decided within this many days expire (the change may not hold any more). */
export const WINBACK_PROPOSAL_EXPIRY_DAYS = 14;
/** Lost leads further back than this are not proposed. */
export const WINBACK_LOOKBACK_DAYS = 365;

// ───────────────────────── Hot-lead alert ─────────────────────────

export const HOT_SIGNALS = [
  'final_rate',
  'visit_confirmed',
  'advance_payment',
  'buyer_mind_hot',
] as const;
export type HotSignal = (typeof HOT_SIGNALS)[number];
/** One hot-lead alert per lead per this many hours. */
export const HOT_ALERT_DEDUPE_HOURS = 24;

/** Scanner tick: chats with a message in the last N minutes and quiet for at least M minutes. */
export const SCAN_LOOKBACK_MINUTES = 60;
export const SCAN_QUIET_MINUTES = 3;
export const SCAN_PER_TICK = 40;
