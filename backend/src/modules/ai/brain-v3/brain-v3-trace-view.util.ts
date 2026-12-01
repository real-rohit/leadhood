/**
 * A brain_v3_turns row in readable form (F3): what the bot review card shows and what the support
 * AI reads through get_ai_decision_trace for a v3 reply. Pure; no prompt text, no tool payloads.
 */

/** How the deterministic gate ended for the turn. */
export type BrainV3GateResult =
  /** First draft passed every check. */
  | 'passed'
  /** First draft was blocked, the one corrective retry passed. */
  | 'fixed_by_retry'
  /** Still blocked after the retry: code rewrote it into the safe form (F2) and handed over. */
  | 'safe_form'
  /** Still blocked and could not be made safe: nothing sent, handed over. */
  | 'blocked'
  /** No gate ran (the turn failed before a draft, or an old row). */
  | 'none';

export interface BrainV3TurnView {
  turnRowId: string;
  mode: string;
  status: string;
  at: string | null;
  versionId: string | null;
  model: string | null;
  costUsd: number | null;
  latencyMs: number | null;
  stage: string;
  move: string;
  messages: string[];
  photoProductIds: string[];
  /** Product names this turn's searches returned (newest rows only; older rows have none). */
  productsFound: string[];
  handbookTopics: string[];
  notStocked: string[];
  tools: string[];
  rounds: number;
  gate: {
    result: BrainV3GateResult;
    /** Checks that blocked the first draft (check names). */
    firstBlocked: string[];
    /** Checks still blocking at the end (blocked / safe form). */
    finalBlocked: string[];
    /** The reasons of the blocking checks, short. */
    reasons: string[];
    /** Safe form: the sentences code dropped. */
    dropped: string[];
  };
  handover: { reason: string } | null;
  error: { kind: string; message: string } | null;
}

const arr = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max = 400): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
};

function blockingChecks(attempt: any): Array<{ check: string; reason: string }> {
  return arr(attempt?.checks)
    .filter((c) => c && c.outcome === 'block')
    .map((c) => ({ check: String(c.check || 'check'), reason: str(c.reason, 200) }));
}

export function brainV3GateResult(trace: Record<string, any> | null | undefined): BrainV3GateResult {
  const t = trace || {};
  if (t.safeFallback) return 'safe_form';
  const attempts = arr(t.gate);
  if (!attempts.length) return t.outcome === 'blocked' ? 'blocked' : 'none';
  const last = attempts[attempts.length - 1];
  if (last?.ok) return attempts.length > 1 ? 'fixed_by_retry' : 'passed';
  return 'blocked';
}

export function brainV3TurnView(row: {
  id: string;
  mode?: string | null;
  status?: string | null;
  created_at?: string | Date | null;
  createdAt?: string | Date | null;
  version_id?: string | null;
  versionId?: string | null;
  model?: string | null;
  cost_usd?: string | number | null;
  costUsd?: string | number | null;
  latency_ms?: number | null;
  latencyMs?: number | null;
  draft?: Record<string, any> | null;
  trace?: Record<string, any> | null;
  error?: string | null;
}): BrainV3TurnView {
  const d = row.draft || {};
  const t = row.trace || {};
  const attempts = arr(t.gate);
  const first = attempts[0];
  const last = attempts[attempts.length - 1];
  const result = brainV3GateResult(t);
  const finalBlocked = result === 'blocked' || result === 'safe_form' ? blockingChecks(last) : [];
  const at = row.created_at ?? row.createdAt ?? null;
  const cost = row.cost_usd ?? row.costUsd;
  const handoverReason =
    str(t.escalation?.reason, 300) ||
    (d.handover ? str(d.handoverReason, 300) || 'The AI handed over' : '') ||
    (row.status === 'handover' || row.status === 'blocked' ? 'Handed over after the checks' : '');
  return {
    turnRowId: row.id,
    mode: String(row.mode || ''),
    status: String(row.status || ''),
    at: at ? new Date(at).toISOString() : null,
    versionId: row.version_id ?? row.versionId ?? null,
    model: row.model ?? null,
    costUsd: cost === null || cost === undefined || cost === '' ? null : Number(cost),
    latencyMs: row.latency_ms ?? row.latencyMs ?? null,
    stage: str(d.stage, 60),
    move: str(d.move, 240),
    messages: arr(d.messages).map((m) => str(m, 1200)).filter(Boolean),
    photoProductIds: arr(d.photoProductIds).map(String),
    productsFound: arr(t.productsFound).map((p) => str(typeof p === 'string' ? p : p?.name, 80)).filter(Boolean).slice(0, 8),
    handbookTopics: [...new Set(arr(t.handbookTopics).map((x) => str(x, 60)).filter(Boolean))].slice(0, 8),
    notStocked: arr(t.notStocked).map((x) => str(x, 60)).filter(Boolean).slice(0, 6),
    tools: [...new Set(arr(t.toolCalls).map((c) => String(c?.name || '')).filter(Boolean))],
    rounds: Number(t.roundCount ?? arr(t.rounds).length) || 0,
    gate: {
      result,
      firstBlocked: blockingChecks(first).map((c) => c.check),
      finalBlocked: finalBlocked.map((c) => c.check),
      reasons: (finalBlocked.length ? finalBlocked : blockingChecks(first)).map((c) => c.reason).filter(Boolean).slice(0, 3),
      dropped: arr(t.safeFallback?.dropped).map((x) => str(x, 160)).slice(0, 3),
    },
    handover: handoverReason ? { reason: handoverReason } : null,
    error: row.status === 'error' || t.errorKind ? { kind: String(t.errorKind || 'exception'), message: str(row.error, 300) } : null,
  };
}
