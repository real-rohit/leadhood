import type { TaskEngineSettings } from '../../../core/database/schema/task_engine.js';

/**
 * Delegation rules (docs/task-engine-phase2-plan.md S3), pure. Thresholds come
 * from Rules setup (settings.delegation) — nothing here is a fixed number.
 */

export type DelegationColour = 'green' | 'yellow' | 'red';

export interface DelegationState {
  status: string;
  dueAt: Date | null;
  completedAt: Date | null;
  dueChangeCount: number;
}

/**
 * Green: on track. Yellow: the date moved `yellowAfterChanges` times. Red: moved
 * `redAfterChanges` times, or overdue (when overdueIsRed). Done work keeps the
 * colour it had when finished if freezeOnDone (finished late = overdue), else Green.
 */
export function delegationColour(
  t: DelegationState,
  rules: TaskEngineSettings['delegation'],
  now: Date,
): DelegationColour {
  const done = t.status === 'done';
  if (done && !rules.freezeOnDone) return 'green';
  const at = done ? (t.completedAt ?? now) : now;
  const overdue = Boolean(t.dueAt && t.dueAt.getTime() < at.getTime());
  if (t.dueChangeCount >= rules.redAfterChanges) return 'red';
  if (rules.overdueIsRed && overdue) return 'red';
  if (t.dueChangeCount >= rules.yellowAfterChanges) return 'yellow';
  return 'green';
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/\b(ji|sir|bhai|sahab|saab|madam)\b/g, ' ')
    .replace(/[^\p{L}\p{M}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * The member a spoken name means: exact full name, else a unique first-name /
 * word match. Ambiguous or unknown → null, so the owner picks — never a guess.
 */
export function matchMember(
  spoken: string | null | undefined,
  members: { id: string; name: string | null }[],
): string | null {
  const want = norm(spoken ?? '');
  if (!want) return null;
  const named = members
    .filter((m) => m.name)
    .map((m) => ({ id: m.id, name: norm(m.name!) }));
  const exact = named.filter((m) => m.name === want);
  if (exact.length === 1) return exact[0].id;
  const first = named.filter(
    (m) => m.name.split(' ')[0] === want.split(' ')[0],
  );
  if (first.length === 1) return first[0].id;
  const word = named.filter((m) => m.name.split(' ').includes(want));
  return word.length === 1 ? word[0].id : null;
}

/** An AI-read deadline is used only if it is a real time from now to a year ahead. */
export function sensibleDue(raw: unknown, now: Date): Date | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const at = new Date(raw);
  if (Number.isNaN(at.getTime())) return null;
  const t = at.getTime();
  if (t < now.getTime() - 60 * 60 * 1000) return null;
  if (t > now.getTime() + 366 * 24 * 60 * 60 * 1000) return null;
  return at;
}

export interface DelegationTally {
  total: number;
  open: number;
  done: number;
  doneOnTime: number;
  doneLate: number;
  red: number;
  yellow: number;
  green: number;
}

/** Counts for a delegation register: open / done (on time vs late) and colours. */
export function delegationTally(
  rows: DelegationState[],
  rules: TaskEngineSettings['delegation'],
  now: Date,
): DelegationTally {
  const tally: DelegationTally = {
    total: rows.length,
    open: 0,
    done: 0,
    doneOnTime: 0,
    doneLate: 0,
    red: 0,
    yellow: 0,
    green: 0,
  };
  for (const t of rows) {
    if (t.status === 'done') {
      tally.done++;
      const late =
        t.dueAt && t.completedAt && t.completedAt.getTime() > t.dueAt.getTime();
      if (late) tally.doneLate++;
      else tally.doneOnTime++;
    } else {
      tally.open++;
    }
    tally[delegationColour(t, rules, now)]++;
  }
  return tally;
}

/**
 * Overdue tasks per doer, for one reminder each: most tasks first, each person's
 * oldest first. Shared tasks with no single holder are left out.
 */
export function overdueByDoer<
  T extends { assignedToId: string | null; dueAt: Date | null },
>(rows: T[]): { userId: string; tasks: T[] }[] {
  const by = new Map<string, T[]>();
  for (const t of rows) {
    if (!t.assignedToId) continue;
    const list = by.get(t.assignedToId) ?? [];
    list.push(t);
    by.set(t.assignedToId, list);
  }
  const at = (t: T) => t.dueAt?.getTime() ?? Infinity;
  return [...by.entries()]
    .map(([userId, tasks]) => ({
      userId,
      tasks: [...tasks].sort((a, b) => at(a) - at(b)),
    }))
    .sort((a, b) => b.tasks.length - a.tasks.length);
}
