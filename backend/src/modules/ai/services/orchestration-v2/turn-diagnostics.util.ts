/**
 * Per-reply diagnostics for the new engine (§10aw), saved on the AI message as
 * `metadata.decisionTrace.pipeline` and shown step by step in the AI Sandbox. Replaces the old
 * trace's activeProcess / activeGoals, which say nothing about how the new engine decided.
 */
/** sent_despite_rule_flag: legacy (before 3 Nov 2026) — the judge flagged the draft, the rewrite did not land and the draft was sent anyway. No longer produced: such a reply is now `blocked` and held (validate-gate.util.ts); kept so old traces still read. */
export type ValidateOutcome =
  | 'passed'
  | 'corrected'
  | 'blocked'
  | 'skipped'
  | 'sent_despite_rule_flag'
  /** R6: an enforce guard tripped, the rewrite did not land, the flagged sentence was dropped and the rest sent. */
  | 'guard_sentence_removed'
  /** R6: an enforce guard tripped, the rewrite did not land, nothing sensible was left to trim — sent as in shadow. */
  | 'sent_despite_guard';

export interface TurnDiagnostics {
  version: 2;
  durationMs: number;
  understand: {
    intent: string | null;
    intentConfidence: number | null;
    language: string | null;
    languageSource: string | null;
    matchedObjectionPlaybook: string | null;
  };
  context: {
    stage: string | null;
    /** §10bc: the stage's own AI instructions went into the prompt. */
    stageHasInstructions: boolean;
    customerType: string | null;
    customerTypeHasScript: boolean;
    activeOffer: {
      title: string;
      templateName: string;
      productCount: number;
    } | null;
    alwaysOnRuleCount: number;
    turnRules: string[];
    /** Rules left out of this turn and why (e.g. customer_type: scoped to another type). */
    skippedRules: Array<{ ruleName: string; reason: string }>;
    fieldsToCollect: string[];
  };
  reply: {
    llmRounds: number;
    toolsCalled: string[];
    searchMatchMode: string | null;
    savedInfo: string[];
    /** Chars of the system prompt before / after PROMPT_CACHE_BREAK — read on prod to compare prompt sizes. */
    promptStaticChars?: number;
    promptDynamicChars?: number;
    /** R1 KPIs: md5 of the tool array sent this turn, and how many LLM rounds wrote / read a prompt cache. */
    toolsHash?: string | null;
    cacheCreateRounds?: number;
    cacheReadRounds?: number;
  };
  validate: {
    outcome: ValidateOutcome;
    reason: string | null;
    moneyFlagged: string[];
    correctionRejected: string | null;
    /** The LLM rule judge was not called: short low-risk reply (rule-judge-policy.util.ts). */
    ruleJudgeSkipped: boolean;
    /** R6 sales guards that fired, as "guard:<name>:<shadow|enforce>". */
    guards: string[];
  };
}

export interface TurnDiagnosticsInput {
  startedAt: number;
  now?: number;
  analysis?: {
    intent?: string | null;
    intentConfidence?: number | null;
    detectedLanguage?: string | null;
    matchedObjectionPlaybook?: string | null;
  } | null;
  languageSource?: string | null;
  stage?: string | null;
  stageInstructions?: string | null;
  customerType?: { label?: string | null; toneGuidance?: string | null } | null;
  activeOffer?: {
    offer: {
      title: string;
      templateName: string;
      productIds?: string[] | null;
    };
  } | null;
  alwaysOnRuleCount: number;
  turnRules: string[];
  skippedRules?: Array<{ ruleName: string; reason: string }> | null;
  fieldsToCollect: string[];
  llmRounds: number;
  toolsCalled: string[];
  searchMatchMode?: string | null;
  promptStaticChars?: number;
  promptDynamicChars?: number;
  toolsHash?: string | null;
  cacheCreateRounds?: number;
  cacheReadRounds?: number;
  extractionAttempts?: Record<string, unknown>[];
  validate: {
    outcome: ValidateOutcome;
    reason?: string | null;
    moneyFlagged?: string[];
    correctionRejected?: string | null;
    ruleJudgeSkipped?: boolean;
    guards?: string[];
  };
}

const clean = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() && v.trim().toUpperCase() !== 'NONE'
    ? v.trim()
    : null;

export function buildTurnDiagnostics(i: TurnDiagnosticsInput): TurnDiagnostics {
  const savedInfo = [
    ...new Set(
      (i.extractionAttempts || []).flatMap((a) =>
        Object.entries(a || {})
          .filter(([, v]) => v !== null && v !== undefined && v !== '')
          .map(([k]) => k),
      ),
    ),
  ];
  return {
    version: 2,
    durationMs: Math.max(0, (i.now ?? Date.now()) - i.startedAt),
    understand: {
      intent: clean(i.analysis?.intent),
      intentConfidence:
        typeof i.analysis?.intentConfidence === 'number'
          ? i.analysis.intentConfidence
          : null,
      language: clean(i.analysis?.detectedLanguage),
      languageSource: clean(i.languageSource),
      matchedObjectionPlaybook: clean(i.analysis?.matchedObjectionPlaybook),
    },
    context: {
      stage: clean(i.stage),
      stageHasInstructions: !!clean(i.stageInstructions),
      customerType: clean(i.customerType?.label),
      customerTypeHasScript: !!clean(i.customerType?.toneGuidance),
      activeOffer: i.activeOffer
        ? {
            title: i.activeOffer.offer.title,
            templateName: i.activeOffer.offer.templateName,
            productCount: i.activeOffer.offer.productIds?.length ?? 0,
          }
        : null,
      alwaysOnRuleCount: i.alwaysOnRuleCount,
      turnRules: i.turnRules,
      skippedRules: i.skippedRules ?? [],
      fieldsToCollect: i.fieldsToCollect,
    },
    reply: {
      llmRounds: i.llmRounds,
      toolsCalled: i.toolsCalled,
      searchMatchMode: clean(i.searchMatchMode),
      savedInfo,
      ...(typeof i.promptStaticChars === 'number' ? { promptStaticChars: i.promptStaticChars } : {}),
      ...(typeof i.promptDynamicChars === 'number' ? { promptDynamicChars: i.promptDynamicChars } : {}),
      ...(i.toolsHash ? { toolsHash: i.toolsHash } : {}),
      ...(typeof i.cacheCreateRounds === 'number' ? { cacheCreateRounds: i.cacheCreateRounds } : {}),
      ...(typeof i.cacheReadRounds === 'number' ? { cacheReadRounds: i.cacheReadRounds } : {}),
    },
    validate: {
      outcome: i.validate.outcome,
      reason: i.validate.reason ?? null,
      moneyFlagged: i.validate.moneyFlagged ?? [],
      correctionRejected: i.validate.correctionRejected ?? null,
      ruleJudgeSkipped: i.validate.ruleJudgeSkipped === true,
      guards: i.validate.guards ?? [],
    },
  };
}
