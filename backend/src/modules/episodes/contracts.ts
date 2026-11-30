/**
 * Chat brain v3, package P7: episodes and background thinking.
 * Design: docs/ai/continuous-learning-memory-architecture-2026-11.md §2.2 (episodes),
 * docs/ai/top-seller-agent-deep-dive-2026-11.md §2.4 (customers like you), §2.5 (thinking while the
 * customer is away), §4.6 (morning next-best-action list).
 *
 * Pure types and constants: no Nest, no DB. Brain v3 (P6 owns it now) imports the provider interfaces
 * from here and gets the implementations through the tokens below (EpisodesModule is global).
 */
import type {
  EpisodeChose,
  EpisodeMove,
  EpisodeQuality,
  EpisodeSituation,
  MorningReason,
  QuietPrepQuestion,
} from '../../core/database/schema/episodes.js';

export type {
  EpisodeChose,
  EpisodeMove,
  EpisodeQuality,
  EpisodeSituation,
  MorningReason,
  QuietPrepQuestion,
};

/** Org module switch (organizations.settings.enabledModules.episodesV3), off by default. */
export const EPISODES_FLAG = 'episodesV3' as const;

// ───────────────────────── Settings (organizations.settings.episodes) ─────────────────────────

export type EpisodeSettings = {
  /** Nightly episode builder. */
  builderEnabled: boolean;
  /** Org-local hour (0-23) the builder runs. */
  builderHour: number;
  /** Most episodes built per night (one model call each). */
  maxEpisodesPerNight: number;
  /** Thinking while the customer is away. */
  quietPrepEnabled: boolean;
  /** Minutes without a message before a chat counts as quiet. */
  quietMinutes: number;
  /** Hours a prepared answer set stays usable. */
  prepExpiryHours: number;
  /** Morning next-best-action list. */
  morningListEnabled: boolean;
  /** Org-local hour (0-23) the morning list is built. */
  morningHour: number;
  /** "Customers like you" needs at least this many won buyers before it says anything. */
  minSample: number;
};

export const DEFAULT_EPISODE_SETTINGS: EpisodeSettings = {
  builderEnabled: true,
  builderHour: 2,
  maxEpisodesPerNight: 200,
  quietPrepEnabled: true,
  quietMinutes: 30,
  prepExpiryHours: 48,
  morningListEnabled: true,
  morningHour: 7,
  minSample: 5,
};

export const EPISODE_SETTING_LIMITS = {
  builderHour: [0, 23],
  maxEpisodesPerNight: [1, 2000],
  quietMinutes: [10, 720],
  prepExpiryHours: [2, 168],
  morningHour: [0, 23],
  minSample: [3, 100],
} as const satisfies Partial<
  Record<keyof EpisodeSettings, readonly [number, number]>
>;

// ───────────────────────── Episode boundaries ─────────────────────────

/** A stretch closes after this long without any message (design §2.2). */
export const EPISODE_QUIET_DAYS = 7;
export const EPISODE_QUIET_MS = EPISODE_QUIET_DAYS * 24 * 60 * 60 * 1000;
/** Nightly look-back for conversations that may hold a newly closed stretch. */
export const EPISODE_NIGHTLY_LOOKBACK_DAYS = 30;
/** Messages sent to the model per stretch (first few + last many). */
export const EPISODE_MAX_MESSAGES = 60;
export const EPISODE_HEAD_MESSAGES = 8;
/** Characters per message line in the prompt. */
export const EPISODE_LINE_CHARS = 400;
/** Stretches built per scheduler tick inside the builder hour. */
export const EPISODE_BUILDS_PER_TICK = 10;

export const EPISODE_AI_OP = 'episode_build' as const;
export const QUIET_PREP_AI_OP = 'episode_quiet_prep' as const;
/** Model the cost estimate assumes (org route decides the real one; Claude Haiku by default). */
export const EPISODE_MODEL_HINT = 'claude-haiku-5-5' as const;

/** Outcomes that close a stretch. */
export const CLOSING_OUTCOMES = ['won', 'lost', 'visit'] as const;
export type ClosingOutcome = (typeof CLOSING_OUTCOMES)[number];
export const EPISODE_OUTCOMES = [
  ...CLOSING_OUTCOMES,
  'no_response',
  'went_quiet',
] as const;
export type EpisodeOutcome = (typeof EPISODE_OUTCOMES)[number];

export const BUDGET_BANDS = ['economy', 'mid', 'premium'] as const;
export type BudgetBand = (typeof BUDGET_BANDS)[number];

export type StretchMessage = {
  id: string;
  at: Date;
  /** messages.sender_type: customer | ai | user (staff) | system */
  sender: 'customer' | 'ai' | 'user' | 'system';
  text: string;
};

export type OutcomeMark = {
  kind: ClosingOutcome;
  at: Date;
  reason?: string | null;
  /** "<table>:<id>" of the record. */
  ref: string;
};

export type Stretch = {
  messages: StretchMessage[];
  startedAt: Date;
  endedAt: Date;
  closeReason: 'outcome' | 'quiet';
  outcome: EpisodeOutcome;
  outcomeAt: Date | null;
  outcomeReason: string | null;
  outcomeRef: string | null;
};

// ───────────────────────── Customers like you ─────────────────────────

export const LIKE_YOU_FIELDS = [
  'city',
  'use',
  'budgetBand',
  'customerType',
] as const;
export type LikeYouField = (typeof LIKE_YOU_FIELDS)[number];
export type LikeYouQuery = Partial<Record<LikeYouField, string | null>> & {
  /** Leave this lead out of the count (the customer being served). */
  excludeLeadId?: string | null;
};

export type CustomersLikeYou = {
  /** True only when at least minSample won buyers matched. */
  enough: boolean;
  minSample: number;
  /** Distinct won buyers (leads) that matched. */
  sample: number;
  /** Fields the match used (some may be dropped to reach the sample; never silently). */
  matchedOn: LikeYouField[];
  matchedValues: Partial<Record<LikeYouField, string>>;
  /** Fields the caller gave that had to be dropped. */
  dropped: LikeYouField[];
  /** What those buyers chose, from proforma lines or the chat; count = distinct buyers. */
  choices: { label: string; count: number; from: 'proforma' | 'chat' }[];
  /** Buyers among the sample whose choice is known. */
  knownChoices: number;
  /** One true English sentence, or null when the sample is too small. */
  wording: string | null;
};

/** Brain-facing provider: token CUSTOMERS_LIKE_YOU_PROVIDER. Never throws; never calls a model. */
export interface CustomersLikeYouProvider {
  find(organizationId: string, q: LikeYouQuery): Promise<CustomersLikeYou>;
  /** Same, with the query read from this lead's latest episode / lead record. */
  forLead(organizationId: string, leadId: string): Promise<CustomersLikeYou>;
}
export const CUSTOMERS_LIKE_YOU_PROVIDER = Symbol(
  'CUSTOMERS_LIKE_YOU_PROVIDER',
);

// ───────────────────────── Quiet-chat preparation ─────────────────────────

export type QuietPrepForPrompt = {
  /** Prompt text inside <prepared_while_quiet> … </prepared_while_quiet>; '' when none / stale / off. */
  text: string;
  questions: QuietPrepQuestion[];
  nextMove: { move?: string; why?: string };
  followUpAt: string | null;
  computedAt: string | null;
  expiresAt: string | null;
  /** Why text is empty. */
  empty?: 'off' | 'none' | 'expired' | 'stale';
};

/**
 * Brain-facing provider: token QUIET_PREP_PROVIDER. No model call, never throws. A prep is stale once a
 * newer message arrived after it was made, or after expiresAt; stale preps return empty text.
 */
export interface QuietPrepProvider {
  getForPrompt(
    organizationId: string,
    leadId: string,
  ): Promise<QuietPrepForPrompt>;
}
export const QUIET_PREP_PROVIDER = Symbol('QUIET_PREP_PROVIDER');

/** Leads read per scheduler tick by the quiet job (prod DB has 2 CPUs). */
export const QUIET_PREP_PER_TICK = 5;
/** Do not look further back than this for quiet chats. */
export const QUIET_PREP_LOOKBACK_MS = 3 * 24 * 60 * 60 * 1000;
export const QUIET_PREP_MESSAGES = 30;
/** Follow-up time is clamped to this window from now. */
export const FOLLOWUP_MIN_HOURS = 2;
export const FOLLOWUP_MAX_HOURS = 7 * 24;

// ───────────────────────── Morning list ─────────────────────────

/** Reason weights for ordering the list (higher first). */
export const MORNING_REASON_WEIGHT: Record<MorningReason['kind'], number> = {
  promise_due: 50,
  callback_due: 40,
  validity_ending: 35,
  matching_lot: 25,
  prepared_followup: 15,
};
/** Proforma validity ending within this many days counts. */
export const VALIDITY_WINDOW_DAYS = 3;
/** Overdue follow-ups older than this are left out (stale list noise). */
export const CALLBACK_OVERDUE_DAYS = 3;
/** A product counts as a newly arrived lot for this long. */
export const NEW_LOT_DAYS = 2;

export type EpisodeViewer = {
  organizationId: string;
  userId: string;
  role: string;
};
