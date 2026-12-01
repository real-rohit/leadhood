import type { RuleReviewAction } from './rule-review.util.js';
import { RULE_REVIEW_ACTIONS } from './rule-review.util.js';
import { REPLAY_DEFAULT_DAILY_CAP } from './rule-replay.util.js';

/**
 * Self-improving rules, Phases D (rule budget + conflicts) and E (auto-approve). Pure helpers;
 * settings live in organizations.settings.aiSettings.maxCoreRules / .ruleAutoApprove /
 * .ruleReplayDailyCap (no migration).
 * Design: docs/ai/self-improving-rules-design.md.
 */

export const DEFAULT_MAX_CORE_RULES = 25;
export const MAX_CORE_RULES_CAP = 200;
export const MAX_REPLAY_DAILY_CAP = 100;

export interface RuleAutoApproveSettings {
  /** Off by default — the owner switches it on. */
  enabled: boolean;
  /** Rule categories that may be applied without the owner (case-insensitive). */
  categories: string[];
  /** Proposal actions that may be applied without the owner. deactivate only when listed here. */
  actions: RuleReviewAction[];
  /** Replay: share of the failing chats the new rule fixes (0–1). */
  minFixRate: number;
  /** Replay: most guard chats (that were fine) the new rule may break. */
  maxRegressions: number;
  /** Most auto-approvals in 24 hours. */
  dailyMax: number;
}

export interface RuleImprovementSettings {
  maxCoreRules: number;
  ruleAutoApprove: RuleAutoApproveSettings;
  /** Most replay tests per org per UTC day. */
  ruleReplayDailyCap: number;
}

export const DEFAULT_RULE_AUTO_APPROVE: RuleAutoApproveSettings = {
  enabled: false,
  categories: ['Tone'],
  actions: ['update'],
  minFixRate: 0.8,
  maxRegressions: 0,
  dailyMax: 3,
};

const clampNum = (v: unknown, min: number, max: number, fallback: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

const cleanCategories = (v: unknown): string[] | null =>
  Array.isArray(v)
    ? [...new Set(v.map((x) => String(x ?? '').trim()).filter(Boolean))].slice(0, 30)
    : null;

const cleanActions = (v: unknown): RuleReviewAction[] | null =>
  Array.isArray(v)
    ? [...new Set(v.map(String).filter((x): x is RuleReviewAction => RULE_REVIEW_ACTIONS.includes(x as RuleReviewAction)))]
    : null;

/** Stored aiSettings → settings with defaults filled in. */
export function resolveRuleImprovementSettings(
  aiSettings: Record<string, unknown> | null | undefined,
): RuleImprovementSettings {
  const ai = aiSettings ?? {};
  const raw = (ai.ruleAutoApprove as Record<string, unknown> | null | undefined) ?? {};
  const d = DEFAULT_RULE_AUTO_APPROVE;
  return {
    maxCoreRules: Math.round(clampNum(ai.maxCoreRules, 1, MAX_CORE_RULES_CAP, DEFAULT_MAX_CORE_RULES)),
    ruleReplayDailyCap: Math.round(
      clampNum(ai.ruleReplayDailyCap, 1, MAX_REPLAY_DAILY_CAP, REPLAY_DEFAULT_DAILY_CAP),
    ),
    ruleAutoApprove: {
      enabled: raw.enabled === true,
      categories: cleanCategories(raw.categories) ?? d.categories,
      actions: cleanActions(raw.actions) ?? d.actions,
      minFixRate: clampNum(raw.minFixRate, 0, 1, d.minFixRate),
      maxRegressions: Math.round(clampNum(raw.maxRegressions, 0, 100, d.maxRegressions)),
      dailyMax: Math.round(clampNum(raw.dailyMax, 0, 50, d.dailyMax)),
    },
  };
}

export type RuleImprovementPatch = {
  maxCoreRules?: number;
  ruleReplayDailyCap?: number;
  ruleAutoApprove?: Partial<RuleAutoApproveSettings>;
};

/** The aiSettings keys to write for a patch (only fields sent change; values are cleaned). */
export function mergeRuleImprovementPatch(
  aiSettings: Record<string, unknown> | null | undefined,
  patch: RuleImprovementPatch,
): RuleImprovementSettings {
  const current = resolveRuleImprovementSettings(aiSettings);
  const p = patch.ruleAutoApprove ?? {};
  return resolveRuleImprovementSettings({
    maxCoreRules: patch.maxCoreRules ?? current.maxCoreRules,
    ruleReplayDailyCap: patch.ruleReplayDailyCap ?? current.ruleReplayDailyCap,
    ruleAutoApprove: {
      ...current.ruleAutoApprove,
      ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)),
    },
  });
}

// ─── Phase D: core-rule budget ─────────────────────────────────────────────

type RuleCoreState = { isCoreRule: boolean; isActive: boolean; content?: string | null };

/**
 * R7: soft cap on the total text of active always-on rules. Stone eXpert carries 40,283 chars across
 * 21 core rules today (2026-11); every one of them goes into every reply prompt, and similar-looking
 * instructions act as distractors (Chroma context rot). A proposal that pushes the total over the
 * cap is flagged on the review card and in check_rule_conflicts — never refused, since an org already
 * over the cap must still be able to merge its way down.
 */
export const ALWAYS_ON_RULE_CHAR_CAP = 40_000;

/**
 * Chars of always-on rule text after approving this proposal, minus the chars before it. create:
 * + the text when always-on. update/merge: the target ends with the new text (always-on per the
 * proposal, else its own flag); merge/deactivate also drop the text of the core rules switched off.
 */
export function coreRuleCharsDelta(input: {
  action: RuleReviewAction;
  isCoreRule?: boolean | null;
  proposedText?: string | null;
  target?: RuleCoreState | null;
  offRules?: RuleCoreState[];
}): number {
  const len = (t: string | null | undefined) => String(t ?? '').trim().length;
  const off = (input.offRules ?? [])
    .filter((r) => r.isActive && r.isCoreRule)
    .reduce((n, r) => n + len(r.content), 0);
  if (input.action === 'create') return input.isCoreRule === true ? len(input.proposedText) : 0;
  if (input.action === 'deactivate') return -off;
  const t = input.target;
  const before = t && t.isActive && t.isCoreRule ? len(t.content) : 0;
  const afterCore = typeof input.isCoreRule === 'boolean' ? input.isCoreRule : !!t?.isCoreRule;
  const after = afterCore ? len(input.proposedText ?? t?.content) : 0;
  return after - before - off;
}

/**
 * How many active always-on rules approving this proposal adds (negative = frees slots).
 * create: +1 when isCoreRule. update/merge: the target ends active with isCoreRule = proposal's
 * value, or its own when not given; merge/deactivate also switch off `offRules`.
 */
export function coreRuleDelta(input: {
  action: RuleReviewAction;
  isCoreRule?: boolean | null;
  target?: RuleCoreState | null;
  offRules?: RuleCoreState[];
}): number {
  const off = (input.offRules ?? []).filter((r) => r.isActive && r.isCoreRule).length;
  if (input.action === 'create') return input.isCoreRule === true ? 1 : 0;
  if (input.action === 'deactivate') return -off;
  const t = input.target;
  const before = t && t.isActive && t.isCoreRule ? 1 : 0;
  const afterCore = typeof input.isCoreRule === 'boolean' ? input.isCoreRule : !!t?.isCoreRule;
  return (afterCore ? 1 : 0) - before - off;
}

export interface CoreRuleCheck {
  count: number;
  limit: number;
  delta: number;
  wouldExceed: boolean;
  /** R7: total chars of active always-on rule text today, the change, the cap and whether the result is over it. */
  chars?: number;
  charsDelta?: number;
  charCap?: number;
  /** Warning only (never blocks): the proposal grows the text and the total ends over the cap. */
  overCharCap?: boolean;
}

/** Only a proposal that adds an always-on rule can exceed; an org already above stays allowed to shrink. */
export function coreRuleCheck(
  count: number,
  limit: number,
  delta: number,
  chars?: { total: number; delta: number; cap?: number },
): CoreRuleCheck {
  const base: CoreRuleCheck = { count, limit, delta, wouldExceed: delta > 0 && count + delta > limit };
  if (!chars) return base;
  const cap = chars.cap ?? ALWAYS_ON_RULE_CHAR_CAP;
  return {
    ...base,
    chars: chars.total,
    charsDelta: chars.delta,
    charCap: cap,
    overCharCap: chars.delta > 0 && chars.total + chars.delta > cap,
  };
}

export function coreRuleLimitMessage(check: CoreRuleCheck): string {
  return `Always-on (core) rule limit reached: ${check.count} of ${check.limit} in use. Merge this into an existing always-on rule instead (action: merge with targetRuleId + mergeRuleIds, or update an existing rule), or ask the owner to raise maxCoreRules.`;
}

// ─── Phase D: similar rules (keyword fallback) ─────────────────────────────

const STOP_WORDS = new Set(
  'the and for are but not you your with this that from have has had was were will would should could they them their there then than when what which who whom into onto about always never only also just like more most some such very can our ours its it his her him she any all each every other off out over under again once here why how use used using must may might shall been being does did doing done ki ka ke ko se hai hain aur bhi nahi par mein'.split(' '),
);

/** Lowercase word set (letters/digits, ≥3 chars, no stop words). Unicode-aware for Hindi text. */
export function ruleKeywords(text: string): Set<string> {
  const words = (text || '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  return new Set(words.filter((w) => w.length >= 3 && !STOP_WORDS.has(w)));
}

/**
 * Overlap score 0–1 between the proposal and a rule: shared keywords over the smaller set
 * (a short rule fully inside a long one scores high). Rule tags count as keywords.
 */
export function keywordSimilarity(
  proposal: Set<string>,
  rule: { ruleName: string; content: string; tags?: string[] | null },
): number {
  const words = ruleKeywords(`${rule.ruleName} ${rule.content} ${(rule.tags ?? []).join(' ')}`);
  if (!proposal.size || !words.size) return 0;
  let shared = 0;
  for (const w of proposal) if (words.has(w)) shared++;
  return shared / Math.min(proposal.size, words.size);
}

export interface SimilarRule {
  id: string;
  name: string;
  score: number;
}

export type RuleConflictKind = 'conflict' | 'duplicate';
export interface RuleConflict {
  id: string;
  name: string;
  kind: RuleConflictKind;
  reason: string;
}

/** Keep only LLM answers about rules we showed it; one entry per rule. */
export function cleanConflicts(
  raw: unknown,
  similar: SimilarRule[],
): RuleConflict[] {
  const list = Array.isArray(raw) ? raw : [];
  const byId = new Map(similar.map((s) => [s.id, s]));
  const out: RuleConflict[] = [];
  for (const item of list) {
    const r = item as Record<string, unknown>;
    const id = String(r?.ruleId ?? r?.id ?? '');
    const s = byId.get(id);
    if (!s || out.some((o) => o.id === id)) continue;
    const kind: RuleConflictKind = r.kind === 'duplicate' ? 'duplicate' : 'conflict';
    out.push({ id, name: s.name, kind, reason: String(r.reason ?? '').trim().slice(0, 400) });
  }
  return out;
}

/** What createReview stores on the proposal JSON as `checks`. */
export interface RuleProposalChecks {
  checkedAt: string;
  coreRules: CoreRuleCheck;
  similar: SimilarRule[];
  similarBy: 'embedding' | 'keywords' | 'none';
  conflicts: RuleConflict[];
  /** ok = the LLM answered; failed = it errored (similar only); skipped = nothing to compare. */
  conflictCheck: 'ok' | 'failed' | 'skipped';
}

// ─── Phase E: auto-approve decision ────────────────────────────────────────

/**
 * Replay result for one proposal (Phase B, ai_rule_replays: fail_total / fail_fixed /
 * guard_total / guard_regressed). failTotal = chats where the AI made the mistake; failFixed =
 * of those, how many the new rule fixes; guardTotal = chats that were fine; guardRegressed = of
 * those, how many the new rule breaks.
 */
export interface RuleReplayResult {
  failTotal: number;
  failFixed: number;
  guardTotal: number;
  guardRegressed: number;
  /** R7 baseline (same cases, current rules) — missing on runs before migration 0260. */
  baselineFailFixed?: number;
  baselineGuardRegressed?: number;
  /** Per-case proposal effect (ai_rule_replays.net_fail_fixed / net_guard_regressed); missing on older runs. */
  netFixed?: number | null;
  netRegressed?: number | null;
  /** false = the harness broke > 10 % of the guard cases on the unchanged rules: not a score. */
  calibrated?: boolean | null;
}

/**
 * The regression count auto-approve judges: the proposal's own regressions counted per case
 * (guard case regressed by the proposal, fine in the baseline) when the run stored them; on runs
 * with a baseline but no per-case count the aggregate difference; the raw count on older runs.
 */
export function replayRegressionsForDecision(replay: RuleReplayResult): number {
  if (typeof replay.netRegressed === 'number') return replay.netRegressed;
  if (typeof replay.baselineGuardRegressed === 'number') {
    return Math.max(0, (Number(replay.guardRegressed) || 0) - replay.baselineGuardRegressed);
  }
  return Number(replay.guardRegressed) || 0;
}

export interface AutoApproveProposal {
  action?: string;
  category?: string | null;
  /** Category of the rule an update/merge changes (when the proposal keeps it). */
  targetRuleCategory?: string | null;
  checks?: Partial<RuleProposalChecks> | null;
}

export interface AutoApproveDecision {
  approve: boolean;
  reason: string;
}

const no = (reason: string): AutoApproveDecision => ({ approve: false, reason });

/** Whether a proposal that passed replay may be applied without the owner. */
export function shouldAutoApprove(
  proposal: AutoApproveProposal,
  replay: RuleReplayResult | null | undefined,
  settings: RuleAutoApproveSettings,
  todayCount: number,
): AutoApproveDecision {
  if (!settings.enabled) return no('auto-approve is off');
  if (!replay) return no('no replay result');
  const action = proposal.action ?? 'create';
  if (!settings.actions.includes(action as RuleReviewAction)) {
    return no(`action "${action}" is not allowed for auto-approve`);
  }
  const category = (proposal.category || proposal.targetRuleCategory || '').trim().toLowerCase();
  if (!category || !settings.categories.some((c) => c.trim().toLowerCase() === category)) {
    return no(`category "${proposal.category || proposal.targetRuleCategory || 'none'}" is not allowed for auto-approve`);
  }
  const checks = proposal.checks;
  if (!checks) return no('no conflict check on the proposal');
  if (checks.coreRules?.wouldExceed) return no('it would go over the always-on rule limit');
  if ((checks.conflicts ?? []).length > 0) return no('it conflicts with or duplicates another rule');
  if (action !== 'deactivate' && checks.conflictCheck !== 'ok') {
    return no('the conflict check did not finish');
  }
  if (todayCount >= settings.dailyMax) return no(`daily limit reached (${settings.dailyMax})`);
  // R7: a run without a calibration pass is not a score; an uncalibrated harness never approves.
  if (replay.calibrated !== true) {
    return no(replay.calibrated === false ? 'the replay harness is not calibrated (baseline broke too many good replies)' : 'the replay has no calibration baseline');
  }
  const failTotal = Number(replay.failTotal) || 0;
  const failFixed = Number(replay.failFixed) || 0;
  const regressed = replayRegressionsForDecision(replay);
  if (failTotal <= 0) return no('replay had no failing chats to test');
  const fixRate = failFixed / failTotal;
  if (fixRate < settings.minFixRate) {
    return no(`fix rate ${Math.round(fixRate * 100)}% is below ${Math.round(settings.minFixRate * 100)}%`);
  }
  if ((Number(replay.guardTotal) || 0) <= 0) return no('replay had no guard chats');
  if (regressed > settings.maxRegressions) {
    return no(`${regressed} guard chat(s) got worse (max ${settings.maxRegressions})`);
  }
  return {
    approve: true,
    reason: `replay fixed ${failFixed}/${failTotal}, ${regressed} regression(s)`,
  };
}
