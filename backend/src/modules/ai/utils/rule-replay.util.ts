import type {
  AiRuleReplayCase,
  RuleAudience,
} from '../../../core/database/schema/ai_training.js';
import { ruleReviewOffIds, type RuleReviewAction } from './rule-review.util.js';
import { ruleNeedsRetag } from './rule-retag.util.js';
import { RULE_PRIORITY_NOTE, rulePromptLine, rulesHavePriority, type PromptRule } from './rule-prompt-line.util.js';

/**
 * Rule replay test (self-improving rules, Phase B — docs/ai/self-improving-rules-design.md).
 * Pure helpers: apply a pending proposal to the rule set in memory, choose which past replies to
 * replay, build the replay prompt and summarise the verdicts. Zero I/O.
 */

/** Hard ceilings: one run never replays more than 30 replies (10 past mistakes + 20 good ones). */
export const REPLAY_MAX_CASES = 30;
export const REPLAY_MAX_FAIL_CASES = 10;
export const REPLAY_MAX_GUARD_CASES = 20;
/** Runs per org per day unless aiSettings.ruleReplayDailyCap says otherwise (1–100, set on AI Orchestration → Rules). */
export const REPLAY_DEFAULT_DAILY_CAP = 10;
/** How far back guard cases are looked for: default 30 days, 1–90. */
export function replaySinceDays(days: number | null | undefined): number {
  const n = Math.floor(Number(days));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 90) : 30;
}
/** A run small enough to do inside the request (MCP / "wait"), instead of on the queue. */
export const REPLAY_INLINE_MAX_CASES = 5;

export interface ReplayRule {
  id: string;
  ruleName: string;
  content: string;
  category?: string | null;
  tags?: string[] | null;
  isCoreRule?: boolean | null;
  isActive?: boolean | null;
  audience?: RuleAudience | string | null;
  /** Customer type slugs the rule applies to; [] / missing = every type. */
  customerTypes?: string[] | null;
  priority?: number | null;
}

/** The parsed ai_learning_reviews.proposedRule JSON (fields used by the replay). */
export interface ReplayProposal {
  action?: RuleReviewAction | string;
  ruleType?: string;
  ruleName?: string;
  proposedRule?: string;
  category?: string;
  targetRuleId?: string;
  mergeRuleIds?: string[];
  isCoreRule?: boolean;
  priority?: number;
  audience?: RuleAudience | string;
}

/** Id of the in-memory rule a `create` proposal adds. */
export const PROPOSED_RULE_ID = 'proposed';

/**
 * The active rule set as it would be right after approving the proposal (approveReview, done in
 * memory): create adds the rule, update replaces the target's text (and name/category/flags when
 * given, switching it on), merge does the update and switches the merged rules off, deactivate
 * switches target + extras off. A changed name/text clears the tags, as approve does, so the rule
 * is always-on until auto-heal re-tags it — exactly what the live pipeline would do.
 */
export function applyProposalToRules(rules: ReplayRule[], proposal: ReplayProposal): ReplayRule[] {
  const action = (proposal.action || 'create') as RuleReviewAction;
  const off = new Set(ruleReviewOffIds(action, proposal.targetRuleId, proposal.mergeRuleIds));
  const out: ReplayRule[] = [];
  for (const r of rules) {
    if (off.has(r.id)) continue;
    if ((action === 'update' || action === 'merge') && r.id === proposal.targetRuleId) {
      const patch = {
        content: proposal.proposedRule || r.content,
        ...(proposal.ruleName ? { ruleName: proposal.ruleName } : {}),
      };
      const retag = ruleNeedsRetag(r, patch);
      out.push({
        ...r,
        ...patch,
        ...(proposal.category ? { category: proposal.category } : {}),
        ...(typeof proposal.isCoreRule === 'boolean' ? { isCoreRule: proposal.isCoreRule } : {}),
        ...(typeof proposal.priority === 'number' ? { priority: proposal.priority } : {}),
        ...(proposal.audience ? { audience: proposal.audience } : {}),
        isActive: true,
        ...(retag ? { tags: [] } : {}),
      });
      continue;
    }
    if (r.isActive === false) continue;
    out.push(r);
  }
  if (action === 'create') {
    out.push({
      id: PROPOSED_RULE_ID,
      ruleName: proposal.ruleName || 'Proposed rule',
      content: proposal.proposedRule || '',
      category: proposal.category || 'General',
      tags: [],
      isCoreRule: typeof proposal.isCoreRule === 'boolean' ? proposal.isCoreRule : false,
      isActive: true,
      audience: proposal.audience || 'all',
      priority: typeof proposal.priority === 'number' ? proposal.priority : 50,
    });
  }
  return out;
}

/** Names (as they appear in decisionTrace.rulesUsed today) of the rules the proposal touches. */
export function proposalTouchedRuleNames(rules: ReplayRule[], proposal: ReplayProposal): string[] {
  const ids = new Set([proposal.targetRuleId, ...(proposal.mergeRuleIds ?? [])].filter(Boolean) as string[]);
  return rules.filter((r) => ids.has(r.id)).map((r) => r.ruleName);
}

/** A past AI reply that could become a guard case. */
export interface GuardCandidate {
  messageId: string;
  conversationId: string;
  rulesUsed: string[];
  /** Did the customer write after this reply (it was a reply that kept the chat going)? */
  customerRepliedAfter: boolean;
  /** Customer country of the chat (null = unknown). */
  isInternational: boolean | null;
  /** Why the reply cannot be re-drafted without tools (undraftableReason), null = fine. */
  undraftable?: string | null;
}

/**
 * R7: a reply that came out of a tool round (search_products, share_marketing_material, a photo
 * send …) cannot be re-drafted by the one-call replay — the draft would have to invent the prices
 * or photos the tools supplied, and the judge would then score the harness, not the rule. Returns
 * the reason to skip, or null when the reply was pure text.
 */
export function undraftableReason(
  metadata: unknown,
  content?: string | null,
): string | null {
  const trace = (metadata as any)?.decisionTrace;
  const tools: unknown[] = Array.isArray(trace?.toolsCalled)
    ? trace.toolsCalled
    : Array.isArray(trace?.pipeline?.reply?.toolsCalled)
      ? trace.pipeline.reply.toolsCalled
      : [];
  const used = tools.map(String).filter((t) => t && !SIDE_EFFECT_ONLY_TOOLS.has(t));
  if (used.length) return `used tools: ${[...new Set(used)].join(', ')}`;
  const raw = String(content ?? '').trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { images?: unknown; documents?: unknown };
      if (Array.isArray(parsed.images) && parsed.images.length) return 'sent photos';
      if (Array.isArray(parsed.documents) && parsed.documents.length) return 'sent documents';
    } catch {
      /* not JSON: plain text reply */
    }
  }
  const meta = metadata as Record<string, unknown> | null | undefined;
  if (meta && (meta.mediaUrl || meta.imageUrl || (Array.isArray(meta.images) && meta.images.length)))
    return 'sent photos';
  return null;
}

/** Tools that only write CRM state and never put facts into the reply: a turn that used only these is still a text reply. */
const SIDE_EFFECT_ONLY_TOOLS = new Set(['update_lead_info', 'save_lead_memory']);

/**
 * Guard cases: good recent replies the proposal could make worse. Kept: the customer replied
 * after it, no mistake was logged on it, not already a fail case, one per conversation, and —
 * update/merge/deactivate — its turn used one of the touched rules; create — the chat is in the
 * new rule's audience (domestic / international / any).
 */
export function pickGuardCases(
  candidates: GuardCandidate[],
  opts: {
    touchedRuleNames: string[];
    action: string;
    audience?: string | null;
    excludeMessageIds: Set<string>;
    limit: number;
  },
): GuardCandidate[] {
  const touched = new Set(opts.touchedRuleNames.map((n) => n.trim().toLowerCase()));
  const seenConversations = new Set<string>();
  const out: GuardCandidate[] = [];
  for (const c of candidates) {
    if (out.length >= opts.limit) break;
    if (!c.customerRepliedAfter) continue;
    if (opts.excludeMessageIds.has(c.messageId)) continue;
    if (seenConversations.has(c.conversationId)) continue;
    if (c.undraftable) continue;
    if (opts.action === 'create') {
      if (opts.audience === 'domestic' && c.isInternational !== false) continue;
      if (opts.audience === 'international' && c.isInternational !== true) continue;
    } else if (!c.rulesUsed.some((n) => touched.has(String(n).trim().toLowerCase()))) {
      continue;
    }
    seenConversations.add(c.conversationId);
    out.push(c);
  }
  return out;
}

/** Split the case budget: fail cases first (max 10), the rest guard cases (max 20). */
export function replayCaseBudget(maxCases: number | null | undefined): { fail: number; guard: number } {
  const total = Math.min(Math.max(Math.floor(Number(maxCases) || REPLAY_MAX_CASES), 1), REPLAY_MAX_CASES);
  const fail = Math.min(REPLAY_MAX_FAIL_CASES, total);
  return { fail, guard: Math.min(REPLAY_MAX_GUARD_CASES, total - fail) };
}

/** When fail cases are fewer than their budget, the spare budget goes to guard cases. */
export function guardBudgetAfterFails(maxCases: number | null | undefined, failCount: number): number {
  const total = Math.min(Math.max(Math.floor(Number(maxCases) || REPLAY_MAX_CASES), 1), REPLAY_MAX_CASES);
  return Math.max(0, Math.min(REPLAY_MAX_GUARD_CASES, total - failCount));
}

/** The customer-facing text of a stored message (AI replies are stored as {"message": …} JSON). */
export function messageText(content: string | null | undefined): string {
  const raw = String(content ?? '').trim();
  if (!raw.startsWith('{')) return raw;
  try {
    const parsed = JSON.parse(raw) as { message?: unknown };
    return typeof parsed?.message === 'string' ? parsed.message : raw;
  } catch {
    return raw;
  }
}

export interface ReplayHistoryMessage {
  senderType: string;
  content: string;
  transcript?: string | null;
}

/**
 * The prompt for one replay draft. A reduced version of the live reply prompt
 * (ai-agent.service.ts handleAggregatedMessages): identity, business profile, country line, the
 * same always-on + this-turn rules, the chat so far and — R7 — the same per-lead context the live
 * turn had: [CUSTOMER METADATA] with the name the live prompt used, the customer type,
 * [WHAT WE ALREADY KNOW] (lead-context-blocks.util.ts) and the [ACTIVE OFFER] block. Without those
 * the draft had to guess the customer's name and facts, and every guard case "regressed" on an
 * invented-name artifact (4 prod runs: 38/60). Still no tools, stage block or catalog search: that
 * keeps one replay draft to a single LLM call with no side effects, and tool-dependent replies are
 * skipped instead (undraftableReason). It measures how the RULES change the answer.
 */
export function buildReplayPrompt(p: {
  agentName?: string | null;
  persona?: string | null;
  toneOfVoice?: string | null;
  advancedPrompt?: string | null;
  companyName?: string | null;
  industry?: string | null;
  description?: string | null;
  customerName?: string | null;
  customerCountryLine?: string | null;
  /** Customer type label as the live prompt showed it (null = none / unknown). */
  customerTypeLabel?: string | null;
  /** buildKnownContextBlock output for this lead ('' = nothing known). */
  knownContextBlock?: string | null;
  /** buildActiveOfferPromptBlock output when the customer was replying to a broadcast offer. */
  activeOfferBlock?: string | null;
  alwaysOnRules: PromptRule[];
  turnRules: PromptRule[];
}): string {
  const lines = (rs: PromptRule[]) => rs.map((r) => rulePromptLine(r)).join('\n');
  return [
    `You are ${p.agentName?.trim() || 'the sales assistant'}.`,
    p.persona ? `Persona: ${p.persona}` : '',
    p.toneOfVoice ? `Tone: ${p.toneOfVoice}` : '',
    p.advancedPrompt ? `[AGENT INSTRUCTIONS]\n${p.advancedPrompt}` : '',
    `[BUSINESS PROFILE]\n${p.companyName || 'Our Company'} | ${p.industry || 'Unknown'}\n${p.description || ''}`.trim(),
    '[INSTRUCTIONS]\nWrite the next reply to the customer. Answer their actual question first, one question per message, never re-ask what they already told you. Reply in exactly the same language style as the customer (Hindi → Hindi, Hinglish → Hinglish, English → English). Never invent prices, stock or links you were not given. Output ONE JSON object only: {"message":"..."}.',
    p.alwaysOnRules.length ? `[RULES]\n${rulesHavePriority([...p.alwaysOnRules, ...p.turnRules]) ? `${RULE_PRIORITY_NOTE}\n` : ''}${lines(p.alwaysOnRules)}` : '',
    `[CUSTOMER METADATA]\nName: ${p.customerName?.trim() || 'Unknown'}${p.customerCountryLine ? `\n${p.customerCountryLine}` : ''}${
      p.customerTypeLabel?.trim() ? `\nCustomer type: ${p.customerTypeLabel.trim()}` : ''
    }`,
    p.knownContextBlock?.trim() || '',
    p.activeOfferBlock?.trim() || '',
    p.turnRules.length ? `[RULES (THIS TURN)]\n${lines(p.turnRules)}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** Chat history (oldest first) as the role/content list the reply call takes. */
export function replayChatMessages(
  history: ReplayHistoryMessage[],
): { role: 'user' | 'assistant' | 'system'; content: string }[] {
  return history.map((m) => {
    const role: 'user' | 'assistant' | 'system' =
      m.senderType === 'user' || m.senderType === 'ai' ? 'assistant' : m.senderType === 'system' ? 'system' : 'user';
    let content = role === 'assistant' ? messageText(m.content) : m.content || '';
    if (m.transcript) {
      content = content && content !== '[Audio]'
        ? `${content}\n[Voice note transcript]: "${m.transcript}"`
        : `[Voice note transcript]: "${m.transcript}"`;
    }
    return { role, content };
  });
}

export interface ReplaySummary {
  failTotal: number;
  failFixed: number;
  guardTotal: number;
  guardRegressed: number;
  errors: number;
  /**
   * R7 baseline: the same cases re-drafted with the CURRENT rules (no proposal). What the harness
   * itself scores on an unchanged rule set — a mistake already gone, or a good reply the harness
   * breaks on its own — is not the proposal's doing.
   */
  baselineFailFixed: number;
  baselineGuardRegressed: number;
  /**
   * Proposal effect counted PER CASE, not as a difference of totals (two unrelated regressions
   * must not cancel out): netFixed = fail cases the proposal fixed while the baseline still got
   * them wrong; netRegressed = guard cases the proposal broke while the baseline kept them fine.
   */
  netFixed: number;
  netRegressed: number;
}

/**
 * Counts for the owner card. A case whose draft failed counts in neither fixed nor regressed; a
 * case with no baseline draft (older rows, or the baseline call failed) counts as baseline-neutral:
 * its proposal verdict is taken at face value in the net counts.
 */
export function summariseReplay(
  cases: Pick<AiRuleReplayCase, 'kind' | 'verdict' | 'baselineVerdict'>[],
): ReplaySummary {
  const s: ReplaySummary = {
    failTotal: 0,
    failFixed: 0,
    guardTotal: 0,
    guardRegressed: 0,
    errors: 0,
    baselineFailFixed: 0,
    baselineGuardRegressed: 0,
    netFixed: 0,
    netRegressed: 0,
  };
  for (const c of cases) {
    if (c.verdict === 'error') s.errors++;
    const baselineNeutral = !c.baselineVerdict || c.baselineVerdict === 'error';
    if (c.kind === 'fail') {
      s.failTotal++;
      if (c.verdict === 'fixed') s.failFixed++;
      if (c.baselineVerdict === 'fixed') s.baselineFailFixed++;
      if (c.verdict === 'fixed' && (baselineNeutral || c.baselineVerdict === 'still_wrong')) s.netFixed++;
    } else {
      s.guardTotal++;
      if (c.verdict === 'regressed') s.guardRegressed++;
      if (c.baselineVerdict === 'regressed') s.baselineGuardRegressed++;
      if (c.verdict === 'regressed' && (baselineNeutral || c.baselineVerdict === 'ok')) s.netRegressed++;
    }
  }
  return s;
}

/** Most baseline guard regressions the harness may produce and still count as calibrated: 10 %, i.e. 2 of 20. */
export const REPLAY_CALIBRATION_SHARE = 0.1;

/** How many baseline guard regressions are tolerated for this many guard cases (20 → 2, 5 → 1, 0 → 0). */
export function replayCalibrationAllowance(guardTotal: number): number {
  const n = Math.max(0, Math.floor(Number(guardTotal) || 0));
  return Math.ceil(n * REPLAY_CALIBRATION_SHARE);
}

/**
 * R7 calibration gate: a replay result is a score only when the harness, run on the UNCHANGED
 * rule set over the same guard cases, breaks at most ~10 % of them. Above that the "regressions"
 * are harness artifacts (missing context, judge noise) and the numbers must not be read as the
 * proposal's effect. A run without guard cases has nothing to calibrate on and is left ungated;
 * a run whose baseline was not drafted at all (every baseline verdict missing) is not calibrated.
 */
export function replayCalibration(
  summary: Pick<ReplaySummary, 'guardTotal' | 'baselineGuardRegressed'>,
  cases: Pick<AiRuleReplayCase, 'kind' | 'baselineVerdict'>[],
): { calibrated: boolean; reason: string | null } {
  const guards = cases.filter((c) => c.kind === 'guard');
  if (!guards.length) return { calibrated: true, reason: null };
  if (!guards.some((c) => c.baselineVerdict && c.baselineVerdict !== 'error')) {
    return { calibrated: false, reason: 'No baseline drafts: the harness could not be calibrated on this run.' };
  }
  const allowed = replayCalibrationAllowance(summary.guardTotal);
  if (summary.baselineGuardRegressed > allowed) {
    return {
      calibrated: false,
      reason: `The current rules alone already "break" ${summary.baselineGuardRegressed} of ${summary.guardTotal} good replies in this harness (allowed ${allowed}); the numbers are harness noise, not the proposal's effect.`,
    };
  }
  return { calibrated: true, reason: null };
}

/** Fail-case verdict: fixed only when the mistake judge says it is gone AND the rules judge passes. */
export function failCaseVerdict(stillMakesMistake: boolean, compliant: boolean): 'fixed' | 'still_wrong' {
  return !stillMakesMistake && compliant ? 'fixed' : 'still_wrong';
}

/** "2026-10-30" in the org's day boundary is close enough to UTC for a soft daily cap. */
export function startOfUtcDay(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
