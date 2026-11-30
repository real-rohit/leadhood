import type { ScoredWorkKind } from '../../../core/database/schema/task_engine.js';
import {
  addDaysToKey,
  zonedDateKey,
  zonedKeyStart,
  zonedParts,
} from '../../../shared/utils/org-timezone.util.js';

/**
 * Weekly score maths (docs/task-engine-phase2-plan.md §3.4). Pure — the same
 * code serves the live "is hafte" number and, later, the frozen scoreboard.
 *
 *   % kaam nahi hua = −(plan − hue) / plan
 *   % late          = −late / hue        (finished work only)
 *
 * Plan = tasks of a counted kind with a due time inside the week (up to `until`).
 * A step closed as "Not required" leaves the plan only once it was approved.
 * Work due in an earlier week but finished this week adds to this week's hue and
 * late for the late % only — a closed week never changes.
 */

export type ScoreColour = 'green' | 'yellow' | 'red';

export interface ScoreRow {
  workKind: string | null;
  status: string;
  dueAt: Date | null;
  completedAt: Date | null;
  /** metadata.notRequired.status, when the task was skipped as "Not required". */
  notRequired?: string | null;
  /** "missed" = a checklist item that expired undone — still in the plan. */
  completedReason?: string | null;
  /** A checklist's own grace, overriding the org's. */
  graceMinutes?: number | null;
}

export interface ScoreRules {
  kinds: Record<ScoredWorkKind, boolean>;
  graceMinutes: number;
}

export interface KindScore {
  plan: number;
  /** Finished this week, incl. older work done late now (the late % base). */
  done: number;
  /** Finished out of this week's plan (the "% nahi hua" base). */
  doneInPlan: number;
  late: number;
}

export interface WeekScore extends KindScore {
  /** Negative whole percent, null when nothing was planned. */
  notDonePct: number | null;
  /** Negative whole percent, null when nothing was finished. */
  latePct: number | null;
  byKind: Partial<Record<ScoredWorkKind, KindScore>>;
}

/** Start of the week holding `now`, as a UTC instant and an org-local date key. */
export function weekStart(
  now: Date,
  timeZone: string,
  weekStartsOn: number,
): { at: Date; key: string } {
  const today = zonedDateKey(now, timeZone);
  const back = (zonedParts(now, timeZone).weekday - weekStartsOn + 7) % 7;
  const key = addDaysToKey(today, -back);
  return { at: zonedKeyStart(key, timeZone), key };
}

export function isDoneLate(
  dueAt: Date | null,
  completedAt: Date | null,
  graceMinutes: number,
): boolean {
  if (!dueAt || !completedAt) return false;
  return completedAt.getTime() > dueAt.getTime() + graceMinutes * 60_000;
}

/**
 * Closed by the system, not by the doer: the lead was lost / won / reassigned /
 * deleted, a newer follow-up replaced it, the AI took the chat back, or the
 * parent work closed. Before its due time it simply leaves the plan (it was no
 * longer this person's to do); after its due time it was already missed, so it
 * stays in the plan as not done.
 */
export const SYSTEM_CLOSE_REASONS = new Set([
  'ai_resumed',
  'stale_follow_up_created',
  'superseded_by_new_deal',
  'lead_lost',
  'lead_won',
  'lead_closed',
  'lead_closed_lost',
  'lead_deleted',
  'lead_blocked',
  'lead_reassigned',
  'reassigned',
  'parent_closed',
]);

/** A "Not required" skip stays in the plan until it is approved. */
export function skipLeavesPlan(
  notRequired: string | null | undefined,
): boolean {
  return !notRequired || notRequired === 'approved';
}

export function scoreColour(
  pct: number | null,
  thresholds: { greenMin: number; yellowMin: number },
): ScoreColour | null {
  if (pct == null) return null;
  if (pct >= thresholds.greenMin) return 'green';
  if (pct >= thresholds.yellowMin) return 'yellow';
  return 'red';
}

function negPct(part: number, whole: number): number | null {
  if (!whole) return null;
  const pct = Math.round((part / whole) * 100);
  return pct === 0 ? 0 : -pct;
}

export function weekScore(
  rows: ScoreRow[],
  rules: ScoreRules,
  from: Date,
  until: Date,
): WeekScore {
  const byKind: Partial<Record<ScoredWorkKind, KindScore>> = {};
  const bucket = (kind: ScoredWorkKind) =>
    (byKind[kind] ??= { plan: 0, done: 0, doneInPlan: 0, late: 0 });
  let plan = 0;
  let hueInPlan = 0;
  let done = 0;
  let late = 0;

  for (const row of rows) {
    const kind = row.workKind as ScoredWorkKind | null;
    if (!kind || !rules.kinds[kind] || !row.dueAt) continue;
    const grace = row.graceMinutes ?? rules.graceMinutes;
    const systemClosed =
      row.status === 'done' &&
      !!row.completedReason &&
      SYSTEM_CLOSE_REASONS.has(row.completedReason);
    if (systemClosed && !isDoneLate(row.dueAt, row.completedAt, grace)) continue;
    const isDone =
      !systemClosed &&
      row.status === 'done' &&
      !!row.completedAt &&
      row.completedAt.getTime() <= until.getTime();
    const wasLate =
      isDone &&
      isDoneLate(row.dueAt, row.completedAt, grace);
    const due = row.dueAt.getTime();

    if (due >= from.getTime() && due <= until.getTime()) {
      if (
        row.status === 'skipped' &&
        row.completedReason !== 'missed' &&
        skipLeavesPlan(row.notRequired)
      )
        continue;
      const k = bucket(kind);
      k.plan += 1;
      plan += 1;
      if (isDone) {
        k.done += 1;
        k.doneInPlan += 1;
        hueInPlan += 1;
        done += 1;
        if (wasLate) {
          k.late += 1;
          late += 1;
        }
      }
    } else if (
      due < from.getTime() &&
      isDone &&
      row.completedAt!.getTime() >= from.getTime()
    ) {
      // Carried over from a closed week: done late this week.
      const k = bucket(kind);
      k.done += 1;
      done += 1;
      if (wasLate) {
        k.late += 1;
        late += 1;
      }
    }
  }

  return {
    plan,
    done,
    doneInPlan: hueInPlan,
    late,
    notDonePct: negPct(plan - hueInPlan, plan),
    latePct: negPct(late, done),
    byKind,
  };
}
