/**
 * Audit R8 (sales task quality, 2026-11-10; owner design 2026-11-11): task load.
 * Prod 10 Nov: one agent got 46 tasks in a day while others had few.
 *
 *  - Daily cap: how many automatic sales tasks (follow-ups, escalations) one agent gets per day.
 *    Org default + a per-member override (Settings → Lead routing → Task load). null / 0 = no cap.
 *  - Overflow: when the agent's cap is full, the task goes to another calling agent — one in the
 *    escalation pool, one who made calls today, or one named in a lead routing rule. Order: agents
 *    active in the last 2 hours (a call, a message or the app) first, then fewest open tasks
 *    today, then round robin between equals. Skipped: blocked, on leave (Task Engine
 *    leaves), outside their working hours, or at their own cap. Leads never wait: when nobody can
 *    take it, the task stays with the original agent.
 *  - The lead keeps its owner; the overflow agent only does the task, and the lead's timeline says
 *    "handled by X".
 *  - Unassigned tasks always get someone: routing rule's agent → an overflow agent → the org's
 *    default notifier → the owner.
 *
 * Tasks a person assigned by hand (owner-created, delegation, reassign) never count against the cap
 * and are never moved.
 */

export interface TaskLoadMemberSettings {
  /** null = use the org default; 0 = no cap for this member. */
  dailyCap?: number | null;
  /** "HH:MM" in the org timezone; both empty = any time. */
  workStart?: string | null;
  workEnd?: string | null;
}

export interface TaskLoadSettings {
  /** Org default daily cap; null or 0 = no cap. */
  dailyCap: number | null;
  /** Org default working hours ("HH:MM"); null = any time. */
  workStart: string | null;
  workEnd: string | null;
  members: Record<string, TaskLoadMemberSettings>;
  /** Round-robin cursor for ties (written by the service). */
  lastOverflowUserId: string | null;
  /**
   * When a cap was first switched on (ISO). Tasks created before it are the pre-cap backlog: they
   * never count against the cap, so the first day does not start "over the limit".
   */
  capSince: string | null;
}

export const DEFAULT_TASK_LOAD: TaskLoadSettings = {
  dailyCap: null,
  workStart: null,
  workEnd: null,
  members: {},
  lastOverflowUserId: null,
  capSince: null,
};

/** Recent activity window that makes an agent preferred for overflow. */
export const ACTIVE_WINDOW_MS = 2 * 60 * 60 * 1000;
export const MAX_DAILY_CAP = 500;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const capValue = (v: unknown): number | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.min(Math.floor(n), MAX_DAILY_CAP);
};
const timeValue = (v: unknown): string | null | undefined => {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  return typeof v === 'string' && HHMM.test(v.trim()) ? v.trim() : undefined;
};

export function resolveTaskLoadSettings(
  orgSettings: Record<string, unknown> | null | undefined,
): TaskLoadSettings {
  const raw = (orgSettings?.taskLoad ?? {}) as Record<string, unknown>;
  const members: Record<string, TaskLoadMemberSettings> = {};
  const rawMembers =
    raw.members && typeof raw.members === 'object'
      ? (raw.members as Record<string, unknown>)
      : {};
  for (const [userId, m] of Object.entries(rawMembers)) {
    if (!m || typeof m !== 'object') continue;
    const r = m as Record<string, unknown>;
    const entry: TaskLoadMemberSettings = {};
    const cap = capValue(r.dailyCap);
    if (cap !== undefined) entry.dailyCap = cap;
    const ws = timeValue(r.workStart);
    const we = timeValue(r.workEnd);
    if (ws !== undefined) entry.workStart = ws;
    if (we !== undefined) entry.workEnd = we;
    if (Object.keys(entry).length) members[userId] = entry;
  }
  return {
    dailyCap: capValue(raw.dailyCap) ?? null,
    workStart: timeValue(raw.workStart) ?? null,
    workEnd: timeValue(raw.workEnd) ?? null,
    members,
    lastOverflowUserId:
      typeof raw.lastOverflowUserId === 'string'
        ? raw.lastOverflowUserId
        : null,
    capSince:
      typeof raw.capSince === 'string' && !isNaN(Date.parse(raw.capSince))
        ? raw.capSince
        : null,
  };
}

/** Any cap on (org default or a member override)? */
export function anyCapOn(settings: TaskLoadSettings): boolean {
  return (
    !!(settings.dailyCap && settings.dailyCap > 0) ||
    Object.values(settings.members).some((m) => !!m.dailyCap && m.dailyCap > 0)
  );
}

/**
 * The one window every task-load number uses (cap check, overflow order, the Lead routing card, the
 * Morning Brief): today in the org time zone, from local midnight — or from when the cap was switched
 * on, when that was later today (tasks before it are the pre-cap backlog).
 */
export function taskLoadWindowStart(
  dayStart: Date,
  capSince: string | null | undefined,
): Date {
  const since = capSince ? new Date(capSince) : null;
  return since && !isNaN(since.getTime()) && since > dayStart
    ? since
    : dayStart;
}

/**
 * UI / MCP args → the taskLoad object to save. Only given keys change; `members` merges by user id
 * (a member entry set to null is removed). Throws on bad values.
 */
export function buildTaskLoadPatch(
  args: Record<string, unknown>,
  current: TaskLoadSettings,
  validUserIds?: Set<string>,
  now: Date = new Date(),
): TaskLoadSettings {
  const next: TaskLoadSettings = {
    ...current,
    members: { ...current.members },
  };
  if ('dailyCap' in args) {
    const cap = capValue(args.dailyCap);
    if (cap === undefined)
      throw new Error(
        `dailyCap must be a whole number from 0 to ${MAX_DAILY_CAP}, or null`,
      );
    next.dailyCap = cap;
  }
  for (const k of ['workStart', 'workEnd'] as const) {
    if (!(k in args)) continue;
    const t = timeValue(args[k]);
    if (t === undefined) throw new Error(`${k} must be HH:MM (24 h) or null`);
    next[k] = t;
  }
  if (args.members !== undefined) {
    if (
      !args.members ||
      typeof args.members !== 'object' ||
      Array.isArray(args.members)
    )
      throw new Error(
        'members must be an object: { "<userId>": { dailyCap, workStart, workEnd } | null }',
      );
    for (const [userId, m] of Object.entries(
      args.members as Record<string, unknown>,
    )) {
      if (validUserIds && !validUserIds.has(userId))
        throw new Error(
          `members: ${userId} is not a member of this organization`,
        );
      if (m === null) {
        delete next.members[userId];
        continue;
      }
      if (typeof m !== 'object')
        throw new Error(`members.${userId} must be an object or null`);
      const r = m as Record<string, unknown>;
      const entry: TaskLoadMemberSettings = { ...(next.members[userId] ?? {}) };
      if ('dailyCap' in r) {
        const cap = capValue(r.dailyCap);
        if (cap === undefined)
          throw new Error(
            `members.${userId}.dailyCap must be 0–${MAX_DAILY_CAP} or null`,
          );
        if (cap === null) delete entry.dailyCap;
        else entry.dailyCap = cap;
      }
      for (const k of ['workStart', 'workEnd'] as const) {
        if (!(k in r)) continue;
        const t = timeValue(r[k]);
        if (t === undefined)
          throw new Error(
            `members.${userId}.${k} must be HH:MM (24 h) or null`,
          );
        if (t === null) delete entry[k];
        else entry[k] = t;
      }
      if (Object.keys(entry).length) next.members[userId] = entry;
      else delete next.members[userId];
    }
  }
  // Cap switched on now: remember when, so older tasks are not counted against it. Switched off:
  // forget it (the next switch-on starts a new count).
  const wasOn = anyCapOn(current);
  const isOn = anyCapOn(next);
  if (isOn && !wasOn) next.capSince = now.toISOString();
  if (!isOn) next.capSince = null;
  return next;
}

/** The cap that applies to one member; null = no cap. */
export function capFor(
  settings: TaskLoadSettings,
  userId: string,
): number | null {
  const own = settings.members[userId]?.dailyCap;
  const cap = own !== undefined && own !== null ? own : settings.dailyCap;
  return cap && cap > 0 ? cap : null;
}

/** Cap boundary: an agent with `assignedToday` tasks may get one more while it stays ≤ cap. */
export function capFull(assignedToday: number, cap: number | null): boolean {
  return cap !== null && assignedToday >= cap;
}

const minutesOf = (hhmm: string) =>
  Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Minutes after local midnight in a timezone. */
export function localMinutes(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return h * 60 + m;
}

/** Inside working hours? No hours set = always. An overnight shift (22:00–06:00) wraps midnight. */
export function withinWorkingHours(
  settings: TaskLoadSettings,
  userId: string,
  now: Date,
  timeZone: string,
): boolean {
  const own = settings.members[userId];
  const start = own?.workStart ?? settings.workStart;
  const end = own?.workEnd ?? settings.workEnd;
  if (!start || !end) return true;
  const t = localMinutes(now, timeZone);
  const s = minutesOf(start);
  const e = minutesOf(end);
  if (s === e) return true;
  return s < e ? t >= s && t < e : t >= s || t < e;
}

export interface LeaveEntry {
  userId: string;
  from: string;
  to: string;
}

/** Task Engine leaves (settings.taskEngine.leaves): YYYY-MM-DD, inclusive. */
export function leavesFrom(
  orgSettings: Record<string, unknown> | null | undefined,
): LeaveEntry[] {
  const raw = (orgSettings?.taskEngine as { leaves?: unknown } | undefined)
    ?.leaves;
  if (!Array.isArray(raw)) return [];
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  return raw.filter(
    (l: any): l is LeaveEntry =>
      l &&
      typeof l.userId === 'string' &&
      iso.test(String(l.from)) &&
      iso.test(String(l.to)) &&
      l.from <= l.to,
  );
}

export function onLeave(
  leaves: LeaveEntry[],
  userId: string,
  todayKey: string,
): boolean {
  return leaves.some(
    (l) => l.userId === userId && l.from <= todayKey && todayKey <= l.to,
  );
}

export interface OverflowCandidate {
  userId: string;
  /** Automatic sales tasks given to them since the day started (counts against the cap). */
  assignedToday: number;
  /** Of those, still open. */
  openToday: number;
  cap: number | null;
  /** A call, a message sent or app activity in the last 2 hours. */
  activeRecently: boolean;
  blocked: boolean;
  onLeave: boolean;
  inHours: boolean;
}

export type SkipReason = 'blocked' | 'on_leave' | 'outside_hours' | 'cap_full';

export function skipReason(c: OverflowCandidate): SkipReason | null {
  if (c.blocked) return 'blocked';
  if (c.onLeave) return 'on_leave';
  if (!c.inHours) return 'outside_hours';
  if (capFull(c.assignedToday, c.cap)) return 'cap_full';
  return null;
}

/**
 * Overflow order: agents active in the last 2 hours first (an idle agent with an empty list would
 * let the lead wait), then fewest open tasks today, then round robin after the last overflow pick
 * (ids in a fixed order). Returns the eligible ids in pick order.
 */
export function orderOverflowCandidates(
  candidates: OverflowCandidate[],
  lastOverflowUserId: string | null,
  exclude: Iterable<string> = [],
): string[] {
  const skip = new Set(exclude);
  const eligible = candidates.filter(
    (c) => !skip.has(c.userId) && !skipReason(c),
  );
  const ids = [...new Set(eligible.map((c) => c.userId))].sort();
  // Round robin position: the first id after the last pick comes first among equals.
  const rr = (id: string) => {
    if (!lastOverflowUserId) return ids.indexOf(id);
    const after = ids.filter((x) => x > lastOverflowUserId);
    const before = ids.filter((x) => x <= lastOverflowUserId);
    return [...after, ...before].indexOf(id);
  };
  return eligible
    .slice()
    .sort(
      (a, b) =>
        Number(b.activeRecently) - Number(a.activeRecently) ||
        a.openToday - b.openToday ||
        rr(a.userId) - rr(b.userId),
    )
    .map((c) => c.userId)
    .filter((id, i, arr) => arr.indexOf(id) === i);
}

/** Fallback chain for a task with no assignee: first id that is set. */
export function fallbackAssignee(chain: {
  routingRuleAgent?: string | null;
  overflowAgent?: string | null;
  defaultNotifier?: string | null;
  owner?: string | null;
}): {
  userId: string | null;
  via: 'routing_rule' | 'overflow' | 'default_notifier' | 'owner' | null;
} {
  if (chain.routingRuleAgent)
    return { userId: chain.routingRuleAgent, via: 'routing_rule' };
  if (chain.overflowAgent)
    return { userId: chain.overflowAgent, via: 'overflow' };
  if (chain.defaultNotifier)
    return { userId: chain.defaultNotifier, via: 'default_notifier' };
  if (chain.owner) return { userId: chain.owner, via: 'owner' };
  return { userId: null, via: null };
}
