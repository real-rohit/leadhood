/**
 * Reflector, lesson tests (chat brain v3, package P12): shared types. No Nest imports, so the
 * command-line dry run (cli/reflector-dry-run.ts) and the backend service run the same code.
 *
 * Ground rules (owner, 2026-11-24), enforced in code and tests:
 * - customer behaviour is evidence, never permission;
 * - a correlation is never called a cause (reflector-wording.util.ts);
 * - the code that proposes never approves (candidates go to P9's queue, a person decides);
 * - frequent customer requests become a report to the owner, never a behaviour or policy change
 *   (`RequestCount` has no path into a candidate, see reflector-core.util.ts `assertNoRequestCandidates`).
 */

export type Outcome = 'won' | 'lost';

/** One message of a decided conversation, up to the outcome (plus a short grace window). */
export interface ReflectorMessage {
  /** customer | seller (staff person or AI) | system notices are dropped by the data source. */
  role: 'customer' | 'seller';
  /** true when the seller message was written by the AI (not a person). */
  ai: boolean;
  text: string;
  /** image | video | audio | document | null (text). */
  media: string | null;
  /** ms since epoch. */
  at: number;
}

/** A decided conversation: reached a visit or a sale (won) or was marked lost. */
export interface ConversationRecord {
  id: string;
  leadId: string;
  outcome: Outcome;
  /** ms since epoch of the outcome stage change (null when the stage history has no time). */
  outcomeAt: number | null;
  customerType: string;
  productFamily: string;
  /** Where the product family came from: the lead's products, or a keyword guess from the chat. */
  familySource: 'lead_products' | 'chat_keywords' | 'unknown';
  sourceGroup: string;
  /** YYYY-MM of the outcome (seasonal effects are visible in the report). */
  month: string;
  messages: ReflectorMessage[];
}

/** The segment a comparison was made in. `null` = all values of that field. */
export interface Segment {
  customerType: string | null;
  productFamily: string | null;
  sourceGroup: string | null;
}

export type SegmentLevel = 0 | 1 | 2 | 3;

/** What a behaviour is, for the comparison and (when it can be acted on) for the proposed move. */
export interface BehaviourDef {
  key: string;
  /** What was compared, in plain words: "the seller sent a photo or video of the product". */
  label: string;
  /**
   * The move the AI could make when the association is positive. Null = observed only (the AI cannot
   * do it, or it is not a selling move), never proposed.
   */
  action: string | null;
  /** The move when the association is negative (behaviour more often in lost chats). Null = report only. */
  inverseAction: string | null;
  /** Playbook kind for the proposed item (P9 `PlaybookKind`). */
  kind: 'style' | 'qualification' | 'objection_move' | 'followup_timing';
  /**
   * The behaviour is part of the outcome itself (asking for a visit, a video call): it differs between
   * won and lost chats by construction and is never a finding.
   */
  outcomeAdjacent: boolean;
}

/** Counts on both sides of one comparison. */
export interface SideCounts {
  withBehaviour: number;
  total: number;
}

export interface Comparison {
  behaviour: string;
  won: SideCounts;
  lost: SideCounts;
  /** Percent of won / lost chats that had the behaviour. */
  wonRate: number | null;
  lostRate: number | null;
  /** Two-proportion z score (won rate minus lost rate). */
  z: number;
  direction: 'more_in_won' | 'more_in_lost' | 'none';
}

export type HypothesisStatus =
  | 'testing'
  | 'awaiting_regression'
  | 'regression_running'
  | 'already_open'
  | 'kept'
  | 'narrowed'
  | 'rejected'
  | 'candidate_created';

/** A pattern the reflector noticed. Every lesson is a hypothesis until it survives the probes. */
export interface Hypothesis {
  behaviour: BehaviourDef;
  segment: Segment;
  level: SegmentLevel;
  comparison: Comparison;
  /** positive = the behaviour came with more won chats; the proposed move is `action`, else `inverseAction`. */
  polarity: 'positive' | 'negative';
  /** The move proposed (null: observed only). */
  move: string | null;
  /** The correlation statement (always passes the wording guard). */
  statement: string;
  sampleSize: number;
  /** Conversation ids on each side that had the behaviour (evidence links; capped). */
  evidence: { won: string[]; lost: string[] };
  /** Months the sample covers. */
  months: string[];
}

export type ProbeStatus = 'pass' | 'fail' | 'inconclusive' | 'not_run';

export interface TransferProbe {
  status: ProbeStatus;
  /** The two held-out halves (split by conversation id hash), each compared on its own. */
  halves: Array<{
    half: 'a' | 'b';
    won: SideCounts;
    lost: SideCounts;
    difference: number | null;
  }>;
  note: string;
}

export interface FalsificationProbe {
  status: ProbeStatus;
  /**
   * Opposite outcome: the lost chats are matched to the won chats by chat length (number of customer
   * messages). If the gap disappears inside length bands, chat length explains it and the lesson fails.
   */
  oppositeOutcome: {
    status: ProbeStatus;
    bands: Array<{
      band: string;
      won: SideCounts;
      lost: SideCounts;
      difference: number | null;
    }>;
    weightedDifference: number | null;
    note: string;
  };
  /** Neighbouring segment(s): the same comparison one field over. A reversal there narrows the scope. */
  neighbour: {
    status: ProbeStatus | 'reversed';
    segments: Array<{
      segment: Segment;
      won: SideCounts;
      lost: SideCounts;
      difference: number | null;
      direction: Comparison['direction'];
    }>;
    note: string;
  };
}

export interface RegressionProbe {
  status: ProbeStatus | 'running';
  /** P0 evaluation with the candidate applied. */
  evaluationId: string | null;
  /** P0 evaluation of the same reply path without it (the comparison). */
  baselineEvaluationId: string | null;
  score: number | null;
  baselineScore: number | null;
  /** Hard-limit hits with the lesson (all scenarios of the run). */
  hardLimitFailures: number | null;
  /** Hard-limit hits of the same run without the lesson. */
  baselineHardLimitFailures?: number | null;
  /** Hits the lesson added: per scenario and kind, more hits with the lesson than without. */
  addedHardLimitHits?: AddedHardLimitHit[];
  /** How hard limits were judged: added (vs baseline, default) or strict (any hit). */
  hardLimitMode?: HardLimitMode;
  /** A hard limit rejected it (automatic, never shown as a candidate). */
  hardLimitFailed?: boolean;
  note: string;
}

export type HardLimitMode = 'added' | 'strict';

export interface AddedHardLimitHit {
  scenarioId: string;
  kind: string;
  baseline: number;
  withLesson: number;
}

export type LessonVerdict = 'keep' | 'narrow' | 'reject' | 'pending';

export interface LessonTestResult {
  transfer: TransferProbe;
  falsification: FalsificationProbe;
  regression: RegressionProbe;
  verdict: LessonVerdict;
  /** The scope after the probes (narrowed when a neighbour reverses). */
  scope: Segment;
  /** True when a hard limit failed: rejected automatically, never shown as a candidate. */
  hardLimitFailed: boolean;
  reasons: string[];
}

/**
 * Something many customers asked for. Goes into the owner report only. It deliberately has no
 * `move`, `action` or `doText`: there is no field that could become a behaviour or a policy.
 */
export interface RequestCount {
  kind: string;
  label: string;
  conversations: number;
  /** Share of all decided conversations in the window. */
  share: number;
  /** For product asks: the names customers used (normalized), most frequent first. */
  examples: string[];
  /** Product asks only: the catalogue knowledge says it is not stocked. */
  notStocked?: boolean;
  bySegment: Array<{ customerType: string; conversations: number }>;
}

export interface OwnerReport {
  windowDays: number;
  conversations: number;
  won: number;
  lost: number;
  requests: RequestCount[];
  /** Sentences for the owner ("38 customers asked for a discount in the last 90 days."). */
  lines: string[];
}

export interface ReflectorSettings {
  /** The weekly job. Default off. */
  enabled: boolean;
  /** 0 = Sunday … 6 = Saturday, in the org's time zone (default Monday). */
  dayOfWeek: number;
  /** Hour of day, 0-23, in the org's time zone (default 06:00). */
  hour: number;
  /** Minimum conversations in a segment, with both outcomes present (default 20). */
  minSample: number;
  /** Minimum conversations of each outcome in a segment (default 5). */
  minPerOutcome: number;
  /** How far back outcomes are read (default 90 days). */
  lookbackDays: number;
  /** Run the regression probe (spends AI money) automatically after the free probes pass. Default off. */
  autoRegression: boolean;
  /** Regression probe: scenarios from the golden set (0 = all) and repeats. */
  regressionScenarioLimit: number;
  regressionRepeats: number;
  /** USD cap for one regression probe run (both runs: with and without the lesson). */
  regressionBudgetUsd: number;
  /**
   * Hard limits in the regression probe: 'added' (default, planner 2026-11-24) rejects only hits the
   * lesson adds over the same run without it (same scenarios, tries, grader); 'strict' rejects any hit.
   */
  hardLimitMode: HardLimitMode;
  /** Weekly briefing-improvement run (offline, spends AI money). Default off. */
  briefingRunEnabled: boolean;
  /**
   * Open stages that mean the chat did its job (a visit or a call is planned, the customer is choosing),
   * by the org's own stage names. A won stage always counts. Default empty: only won stages count.
   */
  progressStages: string[];
  /** Stage or customer-type names that are not buyers (suppliers, job seekers, auto-replies); left out. */
  notBuyerLabels: string[];
  /** The person who switched the weekly job on (the job runs paid tests in their name). */
  enabledById: string | null;
}

export const REFLECTOR_DEFAULTS: ReflectorSettings = {
  enabled: false,
  dayOfWeek: 1,
  hour: 6,
  minSample: 20,
  minPerOutcome: 5,
  lookbackDays: 90,
  autoRegression: false,
  regressionScenarioLimit: 0,
  regressionRepeats: 1,
  regressionBudgetUsd: 15,
  hardLimitMode: 'added',
  briefingRunEnabled: false,
  progressStages: [],
  notBuyerLabels: [],
  enabledById: null,
};

export const MIN_SAMPLE_FLOOR = 10;
export const MIN_SAMPLE_CEIL = 500;

/** Up to 50 distinct trimmed names of 1-120 characters. */
function labelList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  for (const x of v) {
    const t = typeof x === 'string' ? x.trim().slice(0, 120) : '';
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 50) break;
  }
  return out;
}

export function resolveReflectorSettings(raw: unknown): ReflectorSettings {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const int = (v: unknown, d: number, lo: number, hi: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d;
  };
  const d = REFLECTOR_DEFAULTS;
  return {
    enabled: o.enabled === true,
    dayOfWeek: int(o.dayOfWeek, d.dayOfWeek, 0, 6),
    hour: int(o.hour, d.hour, 0, 23),
    minSample: int(o.minSample, d.minSample, MIN_SAMPLE_FLOOR, MIN_SAMPLE_CEIL),
    minPerOutcome: int(o.minPerOutcome, d.minPerOutcome, 3, 200),
    lookbackDays: int(o.lookbackDays, d.lookbackDays, 14, 365),
    autoRegression: o.autoRegression === true,
    regressionScenarioLimit: int(
      o.regressionScenarioLimit,
      d.regressionScenarioLimit,
      0,
      1000,
    ),
    regressionRepeats: int(o.regressionRepeats, d.regressionRepeats, 1, 3),
    regressionBudgetUsd: int(
      o.regressionBudgetUsd,
      d.regressionBudgetUsd,
      1,
      25,
    ),
    hardLimitMode: o.hardLimitMode === 'strict' ? 'strict' : 'added',
    briefingRunEnabled: o.briefingRunEnabled === true,
    progressStages: labelList(o.progressStages),
    notBuyerLabels: labelList(o.notBuyerLabels),
    enabledById:
      typeof o.enabledById === 'string' && o.enabledById ? o.enabledById : null,
  };
}
