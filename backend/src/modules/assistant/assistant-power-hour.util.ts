/**
 * Power Hour (spec §3.10, table assistant_power_hours) — pure parts: the session's counters, the
 * walk through its leads, expiry and the summary. No DB (assistant-power-hour.service.spec.ts).
 */
import { tr } from '../task-engine/i18n/translate.js';
import { CALL_OUTCOMES, type AssistantLanguage, type CallOutcome } from './assistant.types.js';

export const POWER_HOUR_MINUTES = 60;
export const POWER_HOUR_MIN_MINUTES = 15;
export const POWER_HOUR_MAX_MINUTES = 120;
export const POWER_HOUR_MAX_LEADS = 30;
/** A running session older than its plan plus this grace is abandoned. */
export const POWER_HOUR_GRACE_MIN = 30;

/** Outcomes where the customer picked up (they keep the streak alive). */
export const CONNECTED_OUTCOMES: ReadonlySet<CallOutcome> = new Set<CallOutcome>(['talked', 'interested', 'call_back', 'not_interested']);

export function clampMinutes(raw: unknown): number {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return POWER_HOUR_MINUTES;
  return Math.max(POWER_HOUR_MIN_MINUTES, Math.min(POWER_HOUR_MAX_MINUTES, n));
}

/** What the session keeps beside the table's counters (summary jsonb). */
export type PowerHourProgress = { doneLeadIds: string[]; skippedLeadIds: string[]; bestStreak: number };

export type PowerHourCounters = {
  calls: number;
  outcomes: Partial<Record<CallOutcome, number>>;
  streak: number;
  progress: PowerHourProgress;
};

export const emptyProgress = (): PowerHourProgress => ({ doneLeadIds: [], skippedLeadIds: [], bestStreak: 0 });

export function progressOf(raw: unknown): PowerHourProgress {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const ids = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return {
    doneLeadIds: ids(r.doneLeadIds),
    skippedLeadIds: ids(r.skippedLeadIds),
    bestStreak: Number.isFinite(Number(r.bestStreak)) ? Math.max(0, Number(r.bestStreak)) : 0,
  };
}

/**
 * One logged call: counts it, bumps the outcome, keeps the streak of connected calls (a missed
 * call resets it) and marks the lead worked. A second outcome for the same lead still counts as a
 * call (a call back inside the hour) but does not re-add the lead.
 */
export function applyOutcome(state: PowerHourCounters, leadId: string, outcome: CallOutcome): PowerHourCounters {
  const outcomes = { ...state.outcomes, [outcome]: (state.outcomes[outcome] ?? 0) + 1 };
  const streak = CONNECTED_OUTCOMES.has(outcome) ? state.streak + 1 : 0;
  const done = state.progress.doneLeadIds.includes(leadId) ? state.progress.doneLeadIds : [...state.progress.doneLeadIds, leadId];
  return {
    calls: state.calls + 1,
    outcomes,
    streak,
    progress: {
      doneLeadIds: done,
      skippedLeadIds: state.progress.skippedLeadIds.filter((x) => x !== leadId),
      bestStreak: Math.max(state.progress.bestStreak, streak),
    },
  };
}

export function applySkip(progress: PowerHourProgress, leadId: string): PowerHourProgress {
  if (progress.doneLeadIds.includes(leadId) || progress.skippedLeadIds.includes(leadId)) return progress;
  return { ...progress, skippedLeadIds: [...progress.skippedLeadIds, leadId] };
}

/** The next lead to call: first one neither done nor skipped, in the session's order. */
export function nextLeadId(leadIds: string[], progress: PowerHourProgress): string | null {
  const gone = new Set([...progress.doneLeadIds, ...progress.skippedLeadIds]);
  return leadIds.find((id) => !gone.has(id)) ?? null;
}

export function sessionExpired(startedAt: Date, plannedMinutes: number, now = new Date()): boolean {
  return now.getTime() > startedAt.getTime() + (plannedMinutes + POWER_HOUR_GRACE_MIN) * 60_000;
}

export type PowerHourSummary = {
  calls: number;
  interested: number;
  callBacks: number;
  minutes: number;
  bestStreak: number;
  lines: string[];
};

export function powerHourSummary(
  s: { calls: number; outcomes: Partial<Record<CallOutcome, number>>; startedAt: Date; plannedMinutes: number; progress: PowerHourProgress },
  lang: AssistantLanguage,
  now = new Date(),
): PowerHourSummary {
  const elapsed = Math.round((now.getTime() - s.startedAt.getTime()) / 60_000);
  const minutes = Math.max(1, Math.min(s.plannedMinutes + POWER_HOUR_GRACE_MIN, elapsed));
  const interested = s.outcomes.interested ?? 0;
  const callBacks = s.outcomes.call_back ?? 0;
  const lines = [tr(lang, 'assistant.powerHour.summaryLine', { calls: s.calls, interested, callBacks, minutes })];
  if (s.progress.bestStreak >= 2) lines.push(tr(lang, 'assistant.powerHour.streak', { n: s.progress.bestStreak }));
  return { calls: s.calls, interested, callBacks, minutes, bestStreak: s.progress.bestStreak, lines };
}

/** Outcomes map with only CALL_OUTCOMES keys (the jsonb column may hold junk from an old client). */
export function cleanOutcomes(raw: unknown): Partial<Record<CallOutcome, number>> {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const out: Partial<Record<CallOutcome, number>> = {};
  for (const k of CALL_OUTCOMES) {
    const n = Number(r[k]);
    if (Number.isFinite(n) && n > 0) out[k] = Math.floor(n);
  }
  return out;
}

/**
 * Leads for the hour, best first, one per lead: Top 3 (shared scorer) → boss leads → overdue / due
 * task leads → follow-ups due → customers waiting → rule opportunities. Only leads with a phone.
 */
export function pickPowerHourLeads(lists: string[][], hasPhone: (id: string) => boolean, max = POWER_HOUR_MAX_LEADS): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const list of lists) {
    for (const id of list) {
      if (out.length >= max) return out;
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (hasPhone(id)) out.push(id);
    }
  }
  return out;
}
