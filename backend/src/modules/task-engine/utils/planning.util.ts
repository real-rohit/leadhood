import type { ProcessStepPlanning } from '../../../core/database/schema/task_engine.js';

/** Starting values when the owner switches planning on. */
export const DEFAULT_PLANNING: ProcessStepPlanning = {
  on: true,
  mode: 'after_form',
  plannerUserIds: [],
  options: [],
  pickPerson: true,
  shifts: [],
  remindAfterDays: null,
};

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

function days(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 365 ? n : null;
}

/** Any stored or sent shape → a full planning setting, or null when there is none. */
export function normalizePlanning(raw: unknown): ProcessStepPlanning | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const d = DEFAULT_PLANNING;
  return {
    on: r.on === undefined ? d.on : Boolean(r.on),
    mode: r.mode === 'instead_of_form' ? 'instead_of_form' : 'after_form',
    plannerUserIds: ids(r.plannerUserIds),
    options: ids(r.options),
    pickPerson:
      r.pickPerson === undefined ? d.pickPerson : Boolean(r.pickPerson),
    shifts: ids(r.shifts, 40).slice(0, 6),
    remindAfterDays: days(r.remindAfterDays),
  };
}

/** The step's planning when it is switched on, else null. */
export function readPlanning(step: {
  planning?: unknown;
}): ProcessStepPlanning | null {
  const p = normalizePlanning(step.planning);
  return p?.on ? p : null;
}

/** 1..500 per day, else null (no limit). */
export function normalizeDailyLimit(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 500 ? n : null;
}

/** 1..72 hours, else null (off). */
export function normalizeClaimHours(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 1 && n <= 72 ? n : null;
}

/**
 * Next steps the planner may pick after `step`, in chain order: the owner's
 * list, or every other active step plus "chain done". Steps that are off drop out.
 */
export function planningOptions(
  steps: { key: string; seq: number; active: boolean; id: string }[],
  step: { id: string; planning?: unknown },
): string[] {
  const p = readPlanning(step);
  if (!p) return [];
  const ordered = [...steps].sort((a, b) => a.seq - b.seq);
  const base = p.options.length
    ? p.options
    : [...ordered.filter((s) => s.id !== step.id).map((s) => s.key), '@end'];
  return base.filter((key) => {
    if (key === '@end' || key === '@stop') return true;
    const s = ordered.find((x) => x.key === key);
    return Boolean(s?.active);
  });
}

/** Who plans at `step`: its planners, else its people. */
export function plannersOf(step: {
  planning?: unknown;
  assigneeUserIds: string[];
}): string[] {
  const p = readPlanning(step);
  if (!p) return [];
  return p.plannerUserIds.length ? p.plannerUserIds : step.assigneeUserIds;
}

/** `metadata.plan` on a waiting item (an on_hold task at the step it waits after). */
export interface PlanWaitMeta {
  /** The step the rules would pick — shown first. */
  suggested: string | null;
  /** The slip that finished the step (its answers help the planner). */
  formSubmissionId: string | null;
  since: string;
  /** Last day (YYYY-MM-DD) the planners were reminded about it. */
  remindedOn: string | null;
  /** Waiting at a step planned instead of its form: the form is not filled yet. */
  beforeForm: boolean;
}

export function readPlanWait(metadata: unknown): PlanWaitMeta | null {
  const m = (metadata as Record<string, unknown> | null)?.plan;
  if (!m || typeof m !== 'object') return null;
  const r = m as Record<string, unknown>;
  return {
    suggested: typeof r.suggested === 'string' ? r.suggested : null,
    formSubmissionId:
      typeof r.formSubmissionId === 'string' ? r.formSubmissionId : null,
    since: typeof r.since === 'string' ? r.since : new Date(0).toISOString(),
    remindedOn: typeof r.remindedOn === 'string' ? r.remindedOn : null,
    beforeForm: r.beforeForm === true,
  };
}

/** `metadata.planned` on a planned step task. */
export interface PlannedMeta {
  /** YYYY-MM-DD in the org's time zone. */
  date: string;
  by: string | null;
  at: string;
  /** Position in that day's list (1 = first). */
  order: number;
  batch: string | null;
  shift: string | null;
  note: string | null;
  /** The step the item waited after (for "send back to planning"). */
  fromStepKey: string;
  /** Still waiting for its day (on_hold); false once it opened. */
  waiting: boolean;
}

export function readPlanned(metadata: unknown): PlannedMeta | null {
  const m = (metadata as Record<string, unknown> | null)?.planned;
  if (!m || typeof m !== 'object') return null;
  const r = m as Record<string, unknown>;
  if (typeof r.date !== 'string') return null;
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    date: r.date,
    by: str(r.by),
    at: typeof r.at === 'string' ? r.at : new Date(0).toISOString(),
    order: Number.isFinite(Number(r.order)) ? Number(r.order) : 0,
    batch: str(r.batch),
    shift: str(r.shift),
    note: str(r.note),
    fromStepKey: typeof r.fromStepKey === 'string' ? r.fromStepKey : '',
    waiting: r.waiting === true,
  };
}

/** `metadata.claim` on a shared task a worker took. */
export interface ClaimMeta {
  by: string;
  at: string;
  until: string;
}

export function readClaim(metadata: unknown): ClaimMeta | null {
  const m = (metadata as Record<string, unknown> | null)?.claim;
  if (!m || typeof m !== 'object') return null;
  const r = m as Record<string, unknown>;
  if (typeof r.by !== 'string' || typeof r.until !== 'string') return null;
  return {
    by: r.by,
    at: typeof r.at === 'string' ? r.at : r.until,
    until: r.until,
  };
}

/** A claim still in force at `now`. */
export function activeClaim(metadata: unknown, now: Date): ClaimMeta | null {
  const c = readClaim(metadata);
  return c && new Date(c.until) > now ? c : null;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A real calendar day "YYYY-MM-DD", else null. */
export function planDate(v: unknown): string | null {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v
    ? null
    : v;
}

/** How far ahead auto-plan may look for room before it gives up. */
export const SPREAD_MAX_DAYS = 180;

/**
 * Auto-plan: a day for each of `n` items from `start`, filling each day up to
 * `limit` (items already planned that day count) and skipping days `open`
 * says no to. No limit → all on `start`. null when 180 days are not enough.
 */
export function spreadDates(
  start: string,
  n: number,
  limit: number | null,
  used: Record<string, number>,
  open: (date: string) => boolean,
  addDays: (date: string, days: number) => string,
): string[] | null {
  if (limit == null || limit < 1) return Array(n).fill(start);
  const out: string[] = [];
  let day = start;
  for (let i = 0; out.length < n && i < SPREAD_MAX_DAYS; i++) {
    if (i > 0) day = addDays(day, 1);
    if (i > 0 && !open(day)) continue;
    const room = Math.max(0, limit - (used[day] ?? 0));
    for (let k = 0; k < room && out.length < n; k++) out.push(day);
  }
  return out.length === n ? out : null;
}

/** Items per day: [{date, count}] in date order. */
export function countPerDay(dates: string[]): { date: string; count: number }[] {
  const m = new Map<string, number>();
  for (const d of dates) m.set(d, (m.get(d) ?? 0) + 1);
  return [...m].map(([date, count]) => ({ date, count }));
}
