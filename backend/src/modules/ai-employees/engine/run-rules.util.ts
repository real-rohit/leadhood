import { RUN_CAPS, type RunStepStatus, type Tier } from '../contracts.js';

/**
 * What to do with a tool call whose step row already existed (a crash or a redelivery came back to
 * the same `runId:stepNo:callIdx`), plan §4 "Each step":
 * - done: reuse the stored result, never call again;
 * - claimed (no result), T0: a read, safe to call again;
 * - claimed, T1 / T2: look for its effect; found = done, not found = call again, cannot tell = unknown;
 * - claimed, T3+: unknown — never retried, the owner is told to check.
 * held / failed / unknown rows are final for this run.
 */
export type ClaimAction =
  | { action: 'reuse' }
  | { action: 'call' }
  | { action: 'check_effect' }
  | { action: 'unknown' }
  | { action: 'final'; status: RunStepStatus };

export function onExistingStep(row: {
  status: RunStepStatus;
  tier: number;
}): ClaimAction {
  if (row.status === 'done') return { action: 'reuse' };
  if (row.status !== 'claimed') return { action: 'final', status: row.status };
  const tier = row.tier as Tier;
  if (tier <= 0) return { action: 'call' };
  if (tier <= 2) return { action: 'check_effect' };
  return { action: 'unknown' };
}

/** After an effect check of a claimed T1 / T2 call. */
export function afterEffectCheck(found: boolean | null): ClaimAction {
  if (found === true) return { action: 'reuse' };
  if (found === false) return { action: 'call' };
  return { action: 'unknown' };
}

export interface RunUsage {
  steps: number;
  tokens: number;
  /** Working time only (waiting for an approval or a device does not count). */
  activeMs: number;
  costUsd: number;
  /** Screenshot reads (browser runs cap them). */
  visionCalls?: number;
  /** Sum of the model's written tokens; `tokens` = this + the last call's prompt (see addCallTokens). */
  completionTokens?: number;
}

/**
 * Token use after one model call. The cap guards the run's size, so `tokens` is what the run holds:
 * every token the model wrote plus the latest prompt (which already carries the whole history). Adding
 * each call's full prompt counted the same history again on every step: a 4-step run with ~150 tool
 * definitions passed the 60k cap and ended with no report at all (prod, Bot Fixer, 11-17 Nov 2026).
 * Money stays capped by `costUsd`. Without a prompt/completion split, the call's total is added (old way).
 */
export function addCallTokens(
  usage: RunUsage,
  res: { tokens?: number; promptTokens?: number; completionTokens?: number },
): RunUsage {
  if (res.promptTokens == null && res.completionTokens == null) {
    return { ...usage, tokens: usage.tokens + (res.tokens || 0) };
  }
  const completion = (usage.completionTokens ?? 0) + (res.completionTokens || 0);
  return { ...usage, completionTokens: completion, tokens: Math.max(usage.tokens, completion + (res.promptTokens || 0)) };
}

/** The line the engine adds when a cap stops a run that has not written its answer yet. */
export function wrapUpPrompt(cap: RunCapName): string {
  return `[system] You reached this run's ${cap} limit. Do not call any tool. Write your answer for your boss now from what you found so far: what you checked, what you found, what you did, and what is left undone.`;
}

export type RunCapName =
  'steps' | 'tokens' | 'minutes' | 'costUsd' | 'visionCalls';

/** The first per-run cap used up (12 steps, 60k tokens, 10 min, $0.05), or null. */
export function capReached(
  usage: RunUsage,
  caps: {
    steps: number;
    tokens: number;
    minutes: number;
    costUsd: number;
    visionCalls?: number;
  } = RUN_CAPS,
): { cap: RunCapName; limit: number } | null {
  if (caps.visionCalls != null && (usage.visionCalls ?? 0) >= caps.visionCalls)
    return { cap: 'visionCalls', limit: caps.visionCalls };
  if (usage.steps >= caps.steps) return { cap: 'steps', limit: caps.steps };
  if (usage.tokens >= caps.tokens) return { cap: 'tokens', limit: caps.tokens };
  if (usage.activeMs >= caps.minutes * 60_000)
    return { cap: 'minutes', limit: caps.minutes };
  if (usage.costUsd >= caps.costUsd)
    return { cap: 'costUsd', limit: caps.costUsd };
  return null;
}

/** Parse a model's tool-call arguments; a broken JSON is an empty object (the tool then refuses). */
export function parseArgs(
  raw: string | null | undefined,
): Record<string, unknown> {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' && !Array.isArray(v)
      ? (v as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** A blocked result from the gate (`policyBlockedResult`) — deny or hold, with the hold id. */
export function policyOf(
  data: Record<string, unknown> | null | undefined,
): { outcome: 'deny' | 'hold'; holdId?: string; reasonKind?: string } | null {
  const p = (
    data as {
      policy?: {
        outcome?: string;
        holdId?: string;
        reason?: { kind?: string };
      };
    } | null
  )?.policy;
  if (!p || (p.outcome !== 'deny' && p.outcome !== 'hold')) return null;
  return { outcome: p.outcome, holdId: p.holdId, reasonKind: p.reason?.kind };
}

/** Results go back to the model short: a tool result is never longer than this. */
export const TOOL_RESULT_CHARS = 4000;

/**
 * Reading tools whose whole point is a list the model must go through (an audit reads every
 * reply sample). 1500 chars cut `list_ai_reply_samples` limit=15 down to 2 samples (2026-11-11).
 */
export const LIST_RESULT_CHARS = 24000;
const LIST_TOOLS = new Set([
  'list_ai_reply_samples',
  'get_messages',
  'list_ai_mistakes',
  'get_ai_mistake_clusters',
  'list_ai_behavior_rules',
  'list_ai_rule_reviews',
  'list_rule_watches',
  'get_rule_effect',
  'get_rule_replay',
  'check_rule_conflicts',
  'list_tasks',
  'search_products',
  'list_categories',
  'get_lead_timeline',
  'search_leads',
]);

/** Max characters of a tool's result the model gets back. */
export function resultLimitFor(tool: string): number {
  return LIST_TOOLS.has(tool) ? LIST_RESULT_CHARS : TOOL_RESULT_CHARS;
}

function stringify(value: unknown): string {
  try {
    return typeof value === 'string'
      ? value
      : (JSON.stringify(value) ?? String(value));
  } catch {
    return String(value);
  }
}

/** The longest array in a result (the top level or one field deep), for item-wise trimming. */
function biggestList(value: unknown): {
  holder: Record<string, unknown> | null;
  key: string | null;
  items: unknown[];
} | null {
  if (Array.isArray(value)) return { holder: null, key: null, items: value };
  if (!value || typeof value !== 'object') return null;
  let best: {
    holder: Record<string, unknown>;
    key: string;
    items: unknown[];
  } | null = null;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (
      Array.isArray(v) &&
      v.length > 1 &&
      (!best || v.length > best.items.length)
    )
      best = { holder: value as Record<string, unknown>, key: k, items: v };
  }
  return best;
}

/**
 * A tool result as text no longer than `max`. A list is cut by whole items (with a note of how
 * many were left out) so the model never gets half a JSON object; anything else is cut at `max`.
 */
export function compactResult(value: unknown, max = TOOL_RESULT_CHARS): string {
  const s = stringify(value);
  if (s.length <= max) return s;
  const list = biggestList(value);
  if (list && list.items.length > 1) {
    const total = list.items.length;
    let keep = total;
    while (keep > 1) {
      keep = Math.max(1, Math.floor(keep * 0.8));
      const items = list.items.slice(0, keep);
      const note = {
        shown: keep,
        total,
        note: `Only the first ${keep} of ${total} fit; ask again with a smaller limit or an offset for the rest.`,
      };
      const out = list.holder
        ? { ...list.holder, [list.key as string]: items, _truncated: note }
        : { items, _truncated: note };
      const t = stringify(out);
      if (t.length <= max) return t;
    }
  }
  return `${s.slice(0, max)}…`;
}
