/**
 * Instructions v2 — pure schedule / status helpers (addendum A1–A2). No I/O.
 *
 *  - `occurrenceMinute` = max(startHour:00, scheduleTime) in org wall time; a daily instruction
 *    shows (and counts progress) from that minute on, on its `scheduleDays` only.
 *  - `statusViewOf` turns the stored status + expiresAt into what the clients show.
 *  - `priorityIntOf` keeps the legacy `priority` int in step with `priorityLevel`.
 */
import type { ZonedParts } from '../../shared/utils/org-timezone.util.js';
import { zonedWallToUtc } from '../../shared/utils/org-timezone.util.js';
import {
  DIRECTIVE_PRIORITY_INT,
  type DirectivePriorityLevel,
  type DirectiveSchedule,
  type DirectiveStatus,
  type DirectiveStatusView,
} from './assistant.types.js';

export type ScheduleRowLike = {
  schedule?: string | null;
  scheduleTime?: string | null;
  scheduleDays?: number[] | null;
  lastOccurrenceDay?: string | null;
  status?: string | null;
  expiresAt?: Date | string | null;
  snoozedUntil?: Date | string | null;
};

export const ALL_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

export const PRIORITY_LEVELS: readonly DirectivePriorityLevel[] = ['normal', 'high', 'urgent'];
export const SCHEDULES: readonly DirectiveSchedule[] = ['once', 'daily', 'until_done'];
export const STORED_STATUSES: readonly DirectiveStatus[] = ['active', 'paused', 'snoozed', 'done', 'archived'];

export function priorityLevelOf(raw: unknown, legacyPriority?: number | null): DirectivePriorityLevel {
  if (raw === 'high' || raw === 'urgent' || raw === 'normal') return raw;
  const p = Number(legacyPriority);
  if (Number.isFinite(p)) {
    if (p >= DIRECTIVE_PRIORITY_INT.urgent) return 'urgent';
    if (p >= DIRECTIVE_PRIORITY_INT.high) return 'high';
  }
  return 'normal';
}

export function priorityIntOf(level: DirectivePriorityLevel): number {
  return DIRECTIVE_PRIORITY_INT[level] ?? 0;
}

export function scheduleOf(raw: unknown): DirectiveSchedule {
  return raw === 'daily' || raw === 'until_done' ? raw : 'once';
}

/** "HH:mm" (24 h) or null when not a valid time. */
export function parseScheduleTime(raw: unknown): { hour: number; minute: number } | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export const formatScheduleTime = (t: { hour: number; minute: number }) =>
  `${String(t.hour).padStart(2, '0')}:${String(t.minute).padStart(2, '0')}`;

/** Clean ISO weekdays 1..7; null / empty / invalid → every day. */
export function cleanScheduleDays(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  const days = [...new Set(raw.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort(
    (a, b) => a - b,
  );
  if (!days.length || days.length === 7) return null;
  return days;
}

/** JS getDay (0 = Sunday) → ISO weekday 1..7 (Monday = 1). */
export const isoWeekday = (jsWeekday: number) => (jsWeekday === 0 ? 7 : jsWeekday);

export function isScheduledDay(days: number[] | null | undefined, parts: Pick<ZonedParts, 'weekday'>): boolean {
  if (!days || !days.length) return true;
  return days.includes(isoWeekday(parts.weekday));
}

/** The minute (org wall time) from which a daily instruction counts today: max(startHour:00, scheduleTime). */
export function occurrenceMinute(
  row: Pick<ScheduleRowLike, 'scheduleTime'>,
  startHour: number,
): { hour: number; minute: number } {
  const t = parseScheduleTime(row.scheduleTime);
  const start = { hour: Math.max(0, Math.min(23, Math.round(startHour || 0))), minute: 0 };
  if (!t) return start;
  return t.hour * 60 + t.minute >= start.hour * 60 + start.minute ? t : start;
}

export type Occurrence = {
  /** yyyy-mm-dd of the org day. */
  day: string;
  /** Wall time the instruction opens today. */
  at: { hour: number; minute: number };
  /** True when `now` is on a scheduled day and at / after the occurrence minute. */
  open: boolean;
  /** True when the row has not yet been opened for this day (atomic UPDATE still to run). */
  fresh: boolean;
  /** UTC instant of today's occurrence minute (progress "since" for daily rows). */
  since: Date;
};

export const dayKeyOf = (p: Pick<ZonedParts, 'year' | 'month' | 'day'>) =>
  `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;

/**
 * Where a row stands against "now" in the org's zone. For `once` / `until_done` rows
 * `open` is always true (they do not wait for a minute) and `since` is `null`-equivalent
 * (callers use createdAt).
 */
export function occurrenceFor(
  row: ScheduleRowLike,
  nowOrg: ZonedParts,
  timeZone: string,
  startHour: number,
): Occurrence {
  const day = dayKeyOf(nowOrg);
  const at = occurrenceMinute(row, startHour);
  const since = zonedWallToUtc(nowOrg.year, nowOrg.month, nowOrg.day, at.hour, at.minute, timeZone);
  if (scheduleOf(row.schedule) !== 'daily') {
    return { day, at, open: true, fresh: false, since };
  }
  const onDay = isScheduledDay(row.scheduleDays, nowOrg);
  const minuteReached = nowOrg.hour * 60 + nowOrg.minute >= at.hour * 60 + at.minute;
  const open = onDay && minuteReached;
  const last = row.lastOccurrenceDay ? String(row.lastOccurrenceDay).slice(0, 10) : null;
  return { day, at, open, fresh: open && (!last || last < day), since };
}

const toDate = (v: Date | string | null | undefined): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Stored status + expiry → what the viewer sees (`expired` is never stored). */
export function statusViewOf(row: Pick<ScheduleRowLike, 'status' | 'expiresAt' | 'snoozedUntil'>, now = new Date()): DirectiveStatusView {
  const status = (STORED_STATUSES as readonly string[]).includes(String(row.status)) ? (row.status as DirectiveStatus) : 'active';
  if (status === 'archived' || status === 'done') return status;
  const exp = toDate(row.expiresAt);
  if (exp && exp.getTime() <= now.getTime()) return 'expired';
  if (status === 'snoozed') {
    const until = toDate(row.snoozedUntil);
    return until && until.getTime() <= now.getTime() ? 'active' : 'snoozed';
  }
  return status;
}

/** Members see a row only in these states (addendum A2 member view). */
export function visibleToMembers(row: ScheduleRowLike, now = new Date()): boolean {
  return statusViewOf(row, now) === 'active';
}

/** "once" / "until_done" rows finish when every member is done or every lead is touched. */
export function autoDoneReached(input: {
  schedule: DirectiveSchedule;
  reach: number;
  doneMembers: number;
  totalLeads: number;
  touchedLeads: number;
}): boolean {
  if (input.schedule === 'daily') return false;
  if (input.reach > 0 && input.doneMembers >= input.reach) return true;
  return input.totalLeads > 0 && input.touchedLeads >= input.totalLeads;
}

/** Rule-only restatement (fallback when the model is off / over budget / failing). */
export function ruleRestatement(input: {
  text: string;
  reach: number;
  leadCount: number;
  schedule: DirectiveSchedule;
  scheduleTime?: string | null;
  startHour: number;
}): { text: string; plan: string[]; asks: string[] } {
  const bits: string[] = [`For ${input.reach} member${input.reach === 1 ? '' : 's'}`];
  if (input.leadCount) bits.push(`${input.leadCount} lead${input.leadCount === 1 ? '' : 's'}`);
  if (input.schedule === 'daily') {
    bits.push(`daily at ${formatScheduleTime(occurrenceMinute({ scheduleTime: input.scheduleTime }, input.startHour))}`);
  } else if (input.schedule === 'until_done') bits.push('until done');
  const plan: string[] = [];
  if (input.leadCount) plan.push('Work through the leads one by one and log each call or message');
  plan.push(input.schedule === 'daily' ? 'Repeat every scheduled day' : 'Mark it done when finished');
  return { text: `${bits.join(', ')}: ${input.text.trim()}`, plan, asks: [] };
}
