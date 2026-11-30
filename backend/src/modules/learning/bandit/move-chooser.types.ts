import type { PlaybookSituation } from '../contracts.js';

/**
 * Move chooser (chat brain v3, P13). Spec: docs/ai/top-seller-agent-deep-dive-2026-11.md §3.5.
 * It only chooses among playbook items a person approved and grouped as alternatives; it never writes
 * an item, a policy, a tool or any wording.
 */

/** organizations.settings.moveChooser. Works only while the learning switch (learningV3) is also on. */
export interface MoveChooserSettings {
  /** The chooser's own switch. Default off: the brain gets every applicable item, as today. */
  enabled: boolean;
  /** Most conversations (percent) that may get an approach other than the current best. */
  explorationCapPercent: number;
  /** Evidence loses half its weight after this many days (discounted Thompson sampling). */
  halfLifeDays: number;
  /** Chats with a known result each approach needs in a bucket before that bucket is used alone. */
  minPerArm: number;
  /** Hard-limit failures or hand-overs (last 30 days) that pause an approach for review. */
  pauseAfterHarms: number;
  /** Fast result window: reply, answer, photo, agreed call or visit. */
  fastWindowHours: number;
  /** Slow result window: visit, quote, sale. */
  slowWindowDays: number;
  /** Who switched it on (a person). */
  enabledById: string | null;
}

export const MOVE_CHOOSER_DEFAULTS: MoveChooserSettings = {
  enabled: false,
  explorationCapPercent: 10,
  halfLifeDays: 60,
  minPerArm: 20,
  pauseAfterHarms: 3,
  fastWindowHours: 48,
  slowWindowDays: 30,
  enabledById: null,
};

export const MOVE_CHOOSER_LIMITS = {
  explorationCapPercent: [0, 50],
  halfLifeDays: [7, 365],
  minPerArm: [5, 500],
  pauseAfterHarms: [1, 50],
  fastWindowHours: [6, 168],
  slowWindowDays: [3, 120],
} as const satisfies Record<string, readonly [number, number]>;

export type MoveChooserNumericKey = keyof typeof MOVE_CHOOSER_LIMITS;

export function resolveMoveChooserSettings(raw: unknown): MoveChooserSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const out: MoveChooserSettings = {
    ...MOVE_CHOOSER_DEFAULTS,
    enabled: o.enabled === true,
    enabledById: typeof o.enabledById === 'string' ? o.enabledById : null,
  };
  for (const key of Object.keys(
    MOVE_CHOOSER_LIMITS,
  ) as MoveChooserNumericKey[]) {
    const [lo, hi] = MOVE_CHOOSER_LIMITS[key];
    const n = Number(o[key]);
    if (o[key] != null && Number.isFinite(n))
      out[key] = Math.min(hi, Math.max(lo, Math.round(n)));
  }
  return out;
}

/** Reward weights (fast and slow speeds, arXiv 2603.01481). A slow result counts more. */
export const FAST_WEIGHT = 0.3;
export const SLOW_WEIGHT = 0.7;
/** A hard-limit failure or hand-over in a served turn adds this many failures (counts strongly). */
export const HARM_PENALTY = 3;
/** Harms are counted for pausing over this many days. */
export const HARM_LOOKBACK_DAYS = 30;
/** Most turn ids kept per choice (enough to attribute harms; a long chat keeps its first ones). */
export const MAX_TURN_IDS = 60;

/** Bucket levels, narrowest first; the chooser falls back to a wider one when a bucket has little data. */
export const BUCKET_LEVELS = [
  ['customerType', 'productFamily', 'stage', 'channel'],
  ['customerType', 'productFamily'],
  ['customerType'],
  [],
] as const;
export type BucketField =
  'customerType' | 'productFamily' | 'stage' | 'channel';

/** Stage-name patterns (case-insensitive) used for rewards when a chat's lead moves stage. */
export const AGREED_STAGE_PATTERN = '(plann|schedul|booked)';
export const VISIT_DONE_STAGE_PATTERN = 'visit';
export const VISIT_DONE_WORDS = '(done|complete|visited)';

/** What a turn passes in: the items brain v3 got from P9 (any shape with an id). */
export interface MoveChooserTurn<T extends { id: string }> {
  conversationId: string | null | undefined;
  leadId?: string | null;
  turnId?: string | null;
  agentVersionId?: string | null;
  situation: PlaybookSituation;
  items: T[];
  /** Tests only: a fixed seed instead of conversation + group. */
  seed?: string;
}

export interface MoveChoiceView {
  id: string;
  groupId: string;
  conversationId: string;
  chosenItemId: string;
  bucketKey: string;
  bucketLevel: number;
  probabilities: Record<string, number>;
  explored: boolean;
  sticky: boolean;
}

export interface MoveChooserActor {
  organizationId: string;
  userId: string | null;
  role: string;
  /** 'ai' for any AI caller; 'system' for the job. */
  kind: 'owner' | 'staff' | 'ai' | 'system';
  via: 'web' | 'mcp' | 'job' | 'cli';
}

export type VerdictMetric = 'slow' | 'fast';

export interface ArmCounts {
  itemId: string;
  label: string;
  chats: number;
  fast: {
    successes: number;
    decided: number;
    rate: number | null;
    low: number | null;
    high: number | null;
  };
  slow: {
    successes: number;
    decided: number;
    rate: number | null;
    low: number | null;
    high: number | null;
    value: number;
  };
  harms: number;
  explored: number;
  posteriorMean: number | null;
  paused: boolean;
}

export interface Verdict {
  kind: 'better' | 'not_enough_data';
  metric: VerdictMetric | null;
  winnerItemId: string | null;
  winnerLabel: string | null;
  otherLabel: string | null;
  winner: { successes: number; of: number } | null;
  other: { successes: number; of: number } | null;
  bucketLabel: string;
  /** The plain English sentence (the web translates from the fields above). */
  text: string;
}
