/**
 * AI Agent org health card (spec §3.14): pure shaping of the numbers the health service reads from
 * Redis (spend, open chats, last watch tick, AI-down flag) and ai_usage_logs (calls, failures,
 * timeouts from `metadata.aborted`, latency, cost). Zero LLM.
 */

/** Per-op AI Agent usage over the last 24 h (`ai_usage_logs`, `operation_type LIKE 'staff_assistant%'`). */
export type AgentUsageRow = {
  op: string;
  calls: number;
  failures: number;
  timeouts: number;
  avgMs: number;
  costUsd: number;
};

export type AgentHealthStatus = 'ok' | 'warn' | 'down';

export type AgentHealthReason =
  | 'ai_credits'
  | 'ai_key'
  | 'watch_stalled'
  | 'failures'
  | 'timeouts'
  | 'budget_high'
  | 'budget_used'
  | 'no_members';

/** GET /assistant/health — the org card (owner / admin). */
export type AgentHealthReport = {
  generatedAt: string;
  status: AgentHealthStatus;
  reasons: AgentHealthReason[];
  members: { agentOn: number; total: number };
  model: { provider: string; model: string; route: 'saved' | 'shim'; effort?: string | null };
  budget: { usedUsd: number; capUsd: number; pct: number; memberCapUsd: number };
  turnsToday: number;
  llm24h: { calls: number; failures: number; llmTimeouts24h: number; avgMs: number; costUsd: number };
  byOp24h: AgentUsageRow[];
  watch: { enabled: boolean; lastTickAt: string | null; stalled: boolean | null };
  /** Chats open on a member's screen right now (`assistant:open:<org>:*`). */
  openChats: number;
  aiDown: { kind: 'credits' | 'key'; since: string } | null;
};

/** No finished tick for this long (while the watch is on and someone has the agent) = stalled. */
export const WATCH_STALLED_MS = 20 * 60_000;
export const FAILURE_WARN_RATE = 0.1;
export const FAILURE_WARN_MIN_CALLS = 5;
export const TIMEOUT_WARN = 3;
export const BUDGET_WARN_PCT = 80;

const round = (n: number, d = 4) => {
  const f = 10 ** d;
  return Math.round((Number.isFinite(n) ? n : 0) * f) / f;
};

/** Sum per-op rows; average latency weighted by calls. */
export function totalsOf(rows: readonly AgentUsageRow[]): AgentHealthReport['llm24h'] {
  let calls = 0;
  let failures = 0;
  let timeouts = 0;
  let ms = 0;
  let cost = 0;
  for (const r of rows) {
    calls += r.calls;
    failures += r.failures;
    timeouts += r.timeouts;
    ms += r.avgMs * r.calls;
    cost += r.costUsd;
  }
  return { calls, failures, llmTimeouts24h: timeouts, avgMs: calls ? Math.round(ms / calls) : 0, costUsd: round(cost) };
}

export function isWatchStalled(input: {
  enabled: boolean;
  agentOn: number;
  lastTickAt: string | null;
  now: number;
}): boolean | null {
  if (!input.enabled || input.agentOn === 0) return false;
  if (!input.lastTickAt) return null; // never written yet: unknown, not alarming
  const t = Date.parse(input.lastTickAt);
  if (!Number.isFinite(t)) return null;
  return input.now - t > WATCH_STALLED_MS;
}

/** Status + reasons, worst first. */
export function healthStatus(input: {
  aiDown: AgentHealthReport['aiDown'];
  stalled: boolean | null;
  llm: AgentHealthReport['llm24h'];
  budgetPct: number;
  agentOn: number;
}): { status: AgentHealthStatus; reasons: AgentHealthReason[] } {
  const down: AgentHealthReason[] = [];
  const warn: AgentHealthReason[] = [];
  if (input.aiDown) down.push(input.aiDown.kind === 'credits' ? 'ai_credits' : 'ai_key');
  if (input.stalled) down.push('watch_stalled');
  if (input.budgetPct >= 100) warn.push('budget_used');
  else if (input.budgetPct >= BUDGET_WARN_PCT) warn.push('budget_high');
  if (input.llm.calls >= FAILURE_WARN_MIN_CALLS && input.llm.failures / input.llm.calls >= FAILURE_WARN_RATE) warn.push('failures');
  if (input.llm.llmTimeouts24h >= TIMEOUT_WARN) warn.push('timeouts');
  if (input.agentOn === 0) warn.push('no_members');
  return { status: down.length ? 'down' : warn.length ? 'warn' : 'ok', reasons: [...down, ...warn] };
}

export function buildHealthReport(input: {
  now: Date;
  members: { agentOn: number; total: number };
  model: AgentHealthReport['model'];
  spendUsd: number;
  capUsd: number;
  memberCapUsd: number;
  turnsToday: number;
  usage: AgentUsageRow[];
  watchEnabled: boolean;
  lastTickAt: string | null;
  openChats: number;
  aiDown: AgentHealthReport['aiDown'];
}): AgentHealthReport {
  const llm = totalsOf(input.usage);
  const pct = input.capUsd > 0 ? Math.min(100, Math.round((input.spendUsd / input.capUsd) * 100)) : input.spendUsd > 0 ? 100 : 0;
  const stalled = isWatchStalled({
    enabled: input.watchEnabled,
    agentOn: input.members.agentOn,
    lastTickAt: input.lastTickAt,
    now: input.now.getTime(),
  });
  const { status, reasons } = healthStatus({ aiDown: input.aiDown, stalled, llm, budgetPct: pct, agentOn: input.members.agentOn });
  return {
    generatedAt: input.now.toISOString(),
    status,
    reasons,
    members: input.members,
    model: input.model,
    budget: { usedUsd: round(input.spendUsd), capUsd: input.capUsd, pct, memberCapUsd: input.memberCapUsd },
    turnsToday: input.turnsToday,
    llm24h: llm,
    byOp24h: [...input.usage].sort((a, b) => b.calls - a.calls),
    watch: { enabled: input.watchEnabled, lastTickAt: input.lastTickAt, stalled },
    openChats: input.openChats,
    aiDown: input.aiDown,
  };
}
