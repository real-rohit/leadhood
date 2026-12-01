import type { ProcessStepDecision } from '../../../core/database/schema/task_engine.js';

const MODES: ProcessStepDecision['mode'][] = ['after_form', 'instead_of_form'];

/** Starting values when the owner switches a decision on. */
export const DEFAULT_DECISION: ProcessStepDecision = {
  on: true,
  mode: 'after_form',
  deciderUserIds: [],
  options: [],
  slaHours: 4,
  autoAfterHours: null,
  allowBackward: true,
};

function hours(v: unknown, fallback: number | null): number | null {
  if (v === null) return null;
  if (v === undefined) return fallback;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 0 && n <= 24 * 365 ? n : fallback;
}

function ids(v: unknown, max = 64): string[] {
  if (!Array.isArray(v)) return [];
  return [
    ...new Set(
      v
        .map((x) => (typeof x === 'string' ? x.trim() : ''))
        .filter((x) => x && x.length <= max),
    ),
  ];
}

/** Any stored or sent shape → a full decision, or null when there is none. */
export function normalizeDecision(raw: unknown): ProcessStepDecision | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const d = DEFAULT_DECISION;
  return {
    on: r.on === undefined ? d.on : Boolean(r.on),
    mode: MODES.includes(r.mode as ProcessStepDecision['mode'])
      ? (r.mode as ProcessStepDecision['mode'])
      : d.mode,
    deciderUserIds: ids(r.deciderUserIds, 64),
    options: ids(r.options, 64),
    slaHours: hours(r.slaHours, d.slaHours),
    autoAfterHours: hours(r.autoAfterHours, d.autoAfterHours),
    allowBackward:
      r.allowBackward === undefined
        ? d.allowBackward
        : Boolean(r.allowBackward),
  };
}

/** The step's decision when it is switched on, else null. */
export function readDecision(step: {
  decision?: unknown;
}): ProcessStepDecision | null {
  const d = normalizeDecision(step.decision);
  return d?.on ? d : null;
}

/** What the engine keeps on a decision task in `metadata.decision`. */
export interface DecisionTaskMeta {
  /** The step the rules would pick — shown first as "Suggested". */
  suggested: string | null;
  /** The slip whose answers the decider sees (after_form). */
  formSubmissionId: string | null;
  autoAt: string | null;
}

export function readDecisionMeta(metadata: unknown): DecisionTaskMeta | null {
  const m = (metadata as Record<string, unknown> | null)?.decision;
  if (!m || typeof m !== 'object') return null;
  const r = m as Record<string, unknown>;
  return {
    suggested: typeof r.suggested === 'string' ? r.suggested : null,
    formSubmissionId:
      typeof r.formSubmissionId === 'string' ? r.formSubmissionId : null,
    autoAt: typeof r.autoAt === 'string' ? r.autoAt : null,
  };
}

/**
 * Step keys the decider may pick at `step`, in chain order: the owner's list,
 * or every other active step plus "chain done". Steps that are off drop out;
 * earlier steps drop out when rework is not allowed.
 */
export function decisionOptions(
  steps: { key: string; seq: number; active: boolean; id: string }[],
  step: { id: string; seq: number; decision?: unknown },
): string[] {
  const d = readDecision(step);
  if (!d) return [];
  const ordered = [...steps].sort((a, b) => a.seq - b.seq);
  const base = d.options.length
    ? d.options
    : [...ordered.filter((s) => s.id !== step.id).map((s) => s.key), '@end'];
  return base.filter((key) => {
    if (key === '@end' || key === '@stop') return true;
    const s = ordered.find((x) => x.key === key);
    if (!s || !s.active) return false;
    return d.allowBackward || s.seq >= step.seq;
  });
}
