import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { zonedWallToUtc } from '../../../shared/utils/org-timezone.util.js';
import { opsRepeatSlotKey } from '../utils/flatten-repeat-payload.util.js';

/**
 * Pure helpers for booking cost lines from slips (docs/ops-costing-plan.md, B2).
 * No industry words: every key, unit and value comes from the org's own forms.
 */

// ---------------------------------------------------------------------------
// Time
// ---------------------------------------------------------------------------

/** Hours in one of these units. Costing-only: the stock unit catalog has no time family. */
const TIME_UNITS: { hours: number; names: string[] }[] = [
  { hours: 1 / 60, names: ['min', 'mins', 'minute', 'minutes'] },
  { hours: 1, names: ['h', 'hr', 'hrs', 'hour', 'hours'] },
  { hours: 24, names: ['d', 'day', 'days'] },
];

export interface TimeUnitRow {
  code: string;
  label: string;
  family: string;
  factor: string | number;
  aliases?: string[] | null;
}

/**
 * Hours in one `unit`, or null when it is not a time unit. An org's own ops_units
 * row with family "time" counts too (its factor is read as hours).
 */
export function hoursPerUnit(
  unit: string,
  catalog: TimeUnitRow[] = [],
): number | null {
  const key = unit.trim().toLowerCase();
  if (!key) return null;
  const own = catalog.find(
    (u) =>
      u.family === 'time' &&
      [u.code, u.label, ...(u.aliases ?? [])].some(
        (n) => n.trim().toLowerCase() === key,
      ),
  );
  if (own) {
    const f = Number(own.factor);
    return Number.isFinite(f) && f > 0 ? f : null;
  }
  return TIME_UNITS.find((t) => t.names.includes(key))?.hours ?? null;
}

const ISO_OFFSET = /(Z|[+-]\d{2}:?\d{2})$/i;
const WALL =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/;

/**
 * A saved date / datetime answer as an instant.
 * - With Z or an offset (web: `toISOString()`): taken as is.
 * - Without one (app: Dart `toIso8601String()` of the phone's local time, or a
 *   "YYYY-MM-DD HH:mm" picker value): the org's wall-clock time.
 * - Date only: midnight in the org's time zone.
 */
export function parseAnswerInstant(
  raw: unknown,
  timeZone: string,
): Date | null {
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s) return null;
  if (ISO_OFFSET.test(s) && s.includes('T')) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const m = WALL.exec(s);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0', sec = '0'] = m;
  const out = zonedWallToUtc(+y, +mo, +d, +h, +mi, timeZone, +sec);
  return Number.isNaN(out.getTime()) ? null : out;
}

export type DurationResult =
  | { ok: true; hours: number }
  | {
      ok: false;
      reason: 'missing_time' | 'stop_before_start' | 'duration_too_long';
    };

/** Hours from start to stop (crossing midnight is fine — they are instants). */
export function durationHours(
  start: unknown,
  stop: unknown,
  timeZone: string,
  maxHours: number | null,
): DurationResult {
  const a = parseAnswerInstant(start, timeZone);
  const b = parseAnswerInstant(stop, timeZone);
  if (!a || !b) return { ok: false, reason: 'missing_time' };
  const hours = (b.getTime() - a.getTime()) / 3_600_000;
  if (hours <= 0) return { ok: false, reason: 'stop_before_start' };
  if (maxHours != null && hours > maxHours)
    return { ok: false, reason: 'duration_too_long' };
  return { ok: true, hours: round(hours, 4) };
}

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

export function round(n: number, places: number): number {
  const f = 10 ** places;
  return Math.round((n + Number.EPSILON) * f) / f;
}

/** What a select / lookup / text answer shows (value objects → label or value). */
export function answerText(raw: unknown): string | null {
  if (raw == null) return null;
  if (typeof raw === 'string') return raw.trim() || null;
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  if (Array.isArray(raw)) {
    const parts = raw.map(answerText).filter((x): x is string => !!x);
    return parts.length ? parts.join(', ') : null;
  }
  if (typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    for (const k of ['label', 'value', 'name']) {
      const v = r[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number') return String(v);
    }
  }
  return null;
}

/** A number answer (formula values are stored as numbers by the server). */
export function answerNumber(raw: unknown): number | null {
  if (raw == null || raw === '' || typeof raw === 'boolean') return null;
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Number(raw.replace(/,/g, '').trim())
        : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Item number as stored for grouping: trimmed, lower case, single spaces. */
export function itemKeyOf(raw: string | null): string | null {
  if (!raw) return null;
  const k = raw.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 160);
  return k || null;
}

/** Condition match: the answer's text equals the wanted value, any case. */
export function conditionMatches(raw: unknown, equals: string | null): boolean {
  if (equals == null) return true;
  const text = answerText(raw);
  if (!text) return false;
  const want = equals.trim().toLowerCase();
  return text
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .concat(text.trim().toLowerCase())
    .includes(want);
}

// ---------------------------------------------------------------------------
// Form structure
// ---------------------------------------------------------------------------

export interface FieldHit {
  field: OpsFieldDefinition;
  /** The repeat group holding it (its answers sit in slot keys). */
  group: OpsFieldDefinition | null;
}

export function isRepeatGroup(f: OpsFieldDefinition): boolean {
  return (
    f.type === 'group' && (!!f.repeatFromField || f.repeatMode === 'manual')
  );
}

export function findField(
  fields: OpsFieldDefinition[] | undefined,
  key: string,
  group: OpsFieldDefinition | null = null,
): FieldHit | null {
  for (const f of fields ?? []) {
    if (f.key === key && f.type !== 'group') return { field: f, group };
    if (f.fields?.length) {
      const hit = findField(f.fields, key, isRepeatGroup(f) ? f : group);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * How many slots a repeat group has on this slip: the count answer (or the manual
 * counter), else the highest filled slot. Capped like the server (repeatMax / 50).
 */
export function repeatSlotCount(
  group: OpsFieldDefinition,
  payload: Record<string, unknown>,
): number {
  const cap = group.repeatMax ?? 50;
  const declared =
    group.repeatMode === 'manual'
      ? answerNumber(payload[`__repeat_${group.key}`])
      : group.repeatFromField
        ? answerNumber(payload[group.repeatFromField])
        : null;
  if (declared != null && declared > 0)
    return Math.min(Math.trunc(declared), cap);
  let filled = 0;
  for (const child of group.fields ?? []) {
    for (let i = 1; i <= cap; i++) {
      const v = payload[opsRepeatSlotKey(child.key, i)];
      if (v !== undefined && v !== null && v !== '')
        filled = Math.max(filled, i);
    }
  }
  return filled;
}

export function slotKey(key: string, slot: number): string {
  return opsRepeatSlotKey(key, slot);
}

// ---------------------------------------------------------------------------
// Split
// ---------------------------------------------------------------------------

export interface Share {
  quantity: number;
  amount: number | null;
}

/**
 * Equal split of one quantity into n shares (recommendation — needs Ankit sir's
 * confirmation). Amounts are rounded to 2 places; the rounding remainder goes to
 * the last share so the shares add up to exactly round(quantity × rate, 2).
 */
export function equalShares(
  quantity: number,
  rate: number | null,
  n: number,
): Share[] {
  if (n <= 0) return [];
  const total = rate == null ? null : round(quantity * rate, 2);
  const q = round(quantity / n, 4);
  const each = total == null ? null : round(total / n, 2);
  const out: Share[] = [];
  for (let i = 0; i < n; i++) {
    const last = i === n - 1;
    out.push({
      quantity: last ? round(quantity - q * (n - 1), 4) : q,
      amount:
        total == null
          ? null
          : last
            ? round(total - (each as number) * (n - 1), 2)
            : each,
    });
  }
  return out;
}
