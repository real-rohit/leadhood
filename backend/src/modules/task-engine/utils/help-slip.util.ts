import type { TaskEngineSettings } from '../../../core/database/schema/task_engine.js';
import { zonedParts } from '../../../shared/utils/org-timezone.util.js';
import { TeError } from '../i18n/translate.js';

/**
 * Help Slip v2 rules (docs/task-engine-phase2-plan.md S4), pure. Who solves,
 * how long they have and who comes next are Rules setup values, never constants.
 */

/** metadata.helpSlip on a help-slip task. */
export interface HelpSlipRecord {
  problem: string;
  solutions: string[];
  category: string | null;
  /** The person the doer picked, if they picked one. */
  routeToUserId: string | null;
  answerWithinHours: number;
  /** The doer wrote "pata nahi" — no solution of their own. */
  noIdea?: boolean;
  /** Who can answer next, one list per level, if nobody answers in time. */
  fallbackChain: string[][];
  chosen?: number | null;
  answerNote?: string | null;
  answeredAt?: string | null;
  answeredById?: string | null;
  digestSentAt?: string | null;
}

type Category = TaskEngineSettings['helpSlip']['categories'][number];

/** The doer's own solutions: trimmed, distinct, at least the required count. */
export function cleanSolutions(raw: unknown, required: number): string[] {
  const list = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const s = typeof item === 'string' ? item.trim().slice(0, 300) : '';
    const key = s.toLowerCase();
    if (!s || seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  if (out.length < required)
    throw required === 1
      ? new TeError('helpSlip.oneSolution')
      : new TeError('helpSlip.nSolutions', { n: required, have: out.length });
  return out.slice(0, 5);
}

/**
 * Who gets the slip and who comes after. Solver: the person the doer picked,
 * else the category's solvers, else the old route list, else the PC, else the
 * owners. Fallback: the category's list, else PC then owners — skipping a
 * level that is only the solvers themselves.
 */
export function routeHelpSlip(
  settings: TaskEngineSettings,
  category: Category | null,
  picked: string | null,
  ownerIds: string[],
): { solvers: string[]; answerWithinHours: number; fallbackChain: string[][] } {
  const hs = settings.helpSlip;
  const pc = settings.roles.pcUserIds;
  const solvers = picked
    ? [picked]
    : category?.solverUserIds.length
      ? category.solverUserIds
      : hs.routeToUserIds.length
        ? hs.routeToUserIds
        : pc.length
          ? pc
          : ownerIds;
  // Owner's rule: no fallback set → PC first, then the owner.
  const chain = category?.fallbackUserIds.length
    ? [category.fallbackUserIds]
    : [pc, ownerIds];
  const same = (a: string[], b: string[]) =>
    a.length === b.length && a.every((x) => b.includes(x));
  return {
    solvers: [...new Set(solvers)],
    answerWithinHours: Math.max(
      1,
      category?.answerWithinHours ?? hs.escalateAfterHours,
    ),
    fallbackChain: chain
      .map((level) => [...new Set(level)])
      .filter((level) => level.length && !same(level, solvers)),
  };
}

/** When the doer's slip will reach the solver next: "12:00" today or tomorrow. */
export function nextDigestTime(
  times: string[],
  now: Date,
  timeZone: string,
): { at: string; tomorrow: boolean } | null {
  if (!times.length) return null;
  const p = zonedParts(now, timeZone);
  const nowMin = p.hour * 60 + p.minute;
  const sorted = [...times].sort();
  const today = sorted.find((t) => {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m > nowMin;
  });
  return today
    ? { at: today, tomorrow: false }
    : { at: sorted[0], tomorrow: true };
}
