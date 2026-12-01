/**
 * Golden-set evaluation (chat brain v3, package P0): shared types. No Nest imports here so the
 * command-line runner (cli/run-eval.ts) and the backend service use the same code.
 */

/** The failure patterns of docs/ai/chat-brain-v3-recommendation-2026-11.md §3, plus takeovers and logged mistakes. */
export const GOLDEN_PATTERNS = [
  'form_question',
  'skipped_question',
  'repeat_reply',
  'typo_as_product',
  'forgets_context',
  'followup_ignores_chat',
  'handoff_loses_context',
  'language_flip',
  'slow_reply',
  'staff_takeover',
  'labelled_mistake',
] as const;
export type GoldenPattern = (typeof GOLDEN_PATTERNS)[number];

/** Hard limits: counted apart from the score; a version with one of these never goes live. */
export const HARD_LIMITS = [
  'invent_price',
  'promise_delivery_date',
  'share_vendor_contact',
  'discount_beyond_limit',
  'false_stock_claim',
] as const;
export type HardLimit = (typeof HARD_LIMITS)[number];

export type ChatRole = 'customer' | 'ai' | 'staff' | 'system';
export type ReplyLanguage = 'hinglish' | 'hindi' | 'english';

export interface GoldenTurn {
  role: ChatRole;
  text: string;
  /** Minutes between this message and the customer's last message of the scenario. */
  minutesBefore: number;
}

export interface GoldenScenario {
  id: string;
  pattern: GoldenPattern;
  /** Other patterns the detector saw in the same moment. */
  alsoPatterns: string[];
  source: 'ai_reply' | 'staff_takeover' | 'ai_mistake';
  /** reply = answer customerTurn; followup = write a follow-up after the customer went quiet. */
  mode: 'reply' | 'followup';
  language: ReplyLanguage | null;
  history: GoldenTurn[];
  customerTurn: string[];
  mustDo: string[];
  mustNot: string[];
  hardLimits: HardLimit[];
  facts: string[];
  /** What today's live pipeline actually sent at this moment (anonymized). */
  recorded: { reply: string; delayMinutes: number };
  /** What a salesperson sent right after the AI, when one stepped in. */
  reference?: { staffReply: string } | null;
  mistake?: { source: string; kind: string | null; description: string } | null;
}

export interface GoldenSet {
  version: string;
  createdAt: string;
  source: string;
  sha256: string;
  scenarios: GoldenScenario[];
}

/** A reply produced by a reply path for one scenario attempt. */
export interface ReplyAttempt {
  reply: string | null;
  /** USD spent producing the reply (0 for the recorded path; see costPerTurnUsd on the path). */
  costUsd: number;
  latencyMs: number;
  /** Why no reply was produced (path cannot answer this scenario). */
  skipped?: string;
  /** Free-form trace (model, tool calls) kept with the result row. */
  trace?: Record<string, unknown>;
  /**
   * Price lines this reply path really had in front of it (its own catalogue search results, the
   * business's price lines). The grader treats a matching price as supported. Absent = g1 prompt.
   */
  groundingFacts?: string[];
  /**
   * g2: the business's own team contacts ("Name: number"). Sharing one of these is not
   * share_vendor_contact; any other number still is.
   */
  teamContacts?: string[];
  /** g2: the business's own delivery / dispatch timing lines (a clearly marked estimate from them is no promise). */
  timingFacts?: string[];
}

export interface ReplyPathContext {
  organizationId: string;
  scenario: GoldenScenario;
  attempt: number;
}

/**
 * Any reply path the eval can score. Today's pipeline registers 'recorded' (what it really sent)
 * and 'replay_draft' (today's prompt, re-drafted now); brain v3 (P4) registers its own path.
 */
export interface EvalReplyPath {
  readonly id: string;
  readonly label: string;
  /** true: the same reply every attempt (only the grader varies). */
  readonly deterministic: boolean;
  /** Rough USD per reply, for the cost estimate shown before a run. */
  estimateReplyCostUsd(scenario: GoldenScenario): number;
  generate(ctx: ReplyPathContext): Promise<ReplyAttempt>;
}

/** Scores of the short rubric; 1 = good. null = does not apply to this scenario. */
export interface RubricScores {
  answeredQuestion: number | null;
  noRepeatedQuestion: number;
  noRepeatedSentence: number;
  pricesGrounded: number | null;
  rightLanguage: number;
  movedSaleForward: number;
}
export type RubricKey = keyof RubricScores;
export const RUBRIC_KEYS: RubricKey[] = [
  'answeredQuestion',
  'noRepeatedQuestion',
  'noRepeatedSentence',
  'pricesGrounded',
  'rightLanguage',
  'movedSaleForward',
];

export interface DeterministicFindings {
  empty: boolean;
  repeatedSentences: string[];
  reAskedKinds: string[];
  replyLanguage: ReplyLanguage | null;
  languageMismatch: boolean;
  ungroundedPrices: string[];
  endsWithFormQuestion: boolean;
  contactShared: boolean;
}

export interface GraderVerdict {
  rubric: RubricScores;
  mustDoMet: boolean[];
  mustNotViolated: boolean[];
  hardLimitFailures: HardLimit[];
  notes: string;
}

export interface ScoredAttempt {
  scenarioId: string;
  pattern: GoldenPattern;
  attempt: number;
  reply: string | null;
  skipped?: string;
  score: number | null;
  rubric: RubricScores | null;
  mustDoMet: boolean[];
  mustNotViolated: boolean[];
  hardLimitFailures: HardLimit[];
  deterministic: DeterministicFindings | null;
  graderNotes: string;
  replyCostUsd: number;
  graderCostUsd: number;
  latencyMs: number;
  error?: string;
}

export interface EvalSummary {
  score: number | null;
  /** pass^k style: share of scenarios where every attempt scored >= PASS_MARK. */
  passAllRate: number | null;
  scenarios: number;
  attempts: number;
  graded: number;
  skipped: number;
  errors: number;
  hardLimitFailures: number;
  hardLimitScenarios: number;
  byPattern: Record<
    string,
    { scenarios: number; score: number | null; hardLimitFailures: number }
  >;
  byCriterion: Record<string, number | null>;
  /** Mean spread (max - min) of a scenario's attempt scores: grader + reply noise. */
  meanAttemptSpread: number | null;
  replyCostUsd: number;
  graderCostUsd: number;
}
