import type {
  OpsFieldDefinition,
  OpsFormAudience,
} from '../../../core/database/schema/operations.js';
import { parseNumericUnits } from '../utils/numeric-units.util.js';

const MANAGER_ROLES = new Set(['owner', 'admin', 'manager']);

/** Same rule as the form audience: managers/owner always see every question. */
export function fieldVisibleTo(
  visibleTo: OpsFormAudience | null | undefined,
  role: string | null,
  userId: string,
): boolean {
  if (role && MANAGER_ROLES.has(role)) return true;
  const mode = visibleTo?.mode ?? 'all';
  if (mode === 'all') return true;
  if (mode === 'roles') {
    return (
      !!role && (visibleTo?.roles ?? []).includes(role as 'agent' | 'manager')
    );
  }
  if (mode === 'users') return (visibleTo?.userIds ?? []).includes(userId);
  return false;
}

/** Drops questions (and everything under them) this person may not see. */
export function fieldsForViewer(
  fields: OpsFieldDefinition[],
  role: string | null,
  userId: string,
): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  for (const field of fields ?? []) {
    if (!fieldVisibleTo(field.visibleTo, role, userId)) continue;
    out.push(
      field.fields?.length
        ? { ...field, fields: fieldsForViewer(field.fields, role, userId) }
        : field,
    );
  }
  return out;
}

function repeatSlotPattern(templateKey: string): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (templateKey.includes('__n__')) {
    return new RegExp(`^${templateKey.split('__n__').map(esc).join('\\d+')}$`);
  }
  if (templateKey.includes('__slot__')) {
    return new RegExp(
      `^${templateKey.split('__slot__').map(esc).join('\\d+')}$`,
    );
  }
  if (templateKey.endsWith('_')) return new RegExp(`^${esc(templateKey)}\\d+$`);
  return new RegExp(`^${esc(templateKey)}_\\d+$`);
}

/**
 * Answers in `prev` that belong to questions hidden from this person. A worker
 * editing their own slip cannot see these, so the edit must not wipe them.
 */
export function hiddenAnswers(
  fields: OpsFieldDefinition[],
  prev: Record<string, unknown>,
  role: string | null,
  userId: string,
): Record<string, unknown> {
  const exact = new Set<string>();
  const patterns: RegExp[] = [];
  const collect = (list: OpsFieldDefinition[], inRepeat: boolean) => {
    for (const f of list ?? []) {
      exact.add(f.key);
      exact.add(`${f.key}__unit`);
      if (inRepeat) patterns.push(repeatSlotPattern(f.key));
      if (f.type === 'group') exact.add(`__repeat_${f.key}`);
      if (f.fields?.length) collect(f.fields, inRepeat || f.type === 'group');
    }
  };
  const walk = (list: OpsFieldDefinition[], inRepeat: boolean) => {
    for (const f of list ?? []) {
      // Group children may be repeat slots (key_1, key_2…) even without a repeat flag.
      const childRepeat = inRepeat || f.type === 'group';
      if (!fieldVisibleTo(f.visibleTo, role, userId)) {
        collect([f], inRepeat);
        continue;
      }
      if (f.fields?.length) walk(f.fields, childRepeat);
    }
  };
  walk(fields, false);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(prev ?? {})) {
    if (exact.has(k) || patterns.some((p) => p.test(k))) out[k] = v;
  }
  return out;
}

/** Every answer key a list of questions owns (units, repeat slots and group markers included). */
function ownedKeys(fields: OpsFieldDefinition[]) {
  const exact = new Set<string>();
  const patterns: RegExp[] = [];
  const collect = (list: OpsFieldDefinition[], inRepeat: boolean) => {
    for (const f of list ?? []) {
      exact.add(f.key);
      exact.add(`${f.key}__unit`);
      exact.add(`${f.key}__filter`);
      exact.add(`${f.key}__slots`);
      if (inRepeat) patterns.push(repeatSlotPattern(f.key));
      if (f.type === 'group') exact.add(`__repeat_${f.key}`);
      if (f.fields?.length) collect(f.fields, inRepeat || f.type === 'group');
    }
  };
  collect(fields, false);
  return (k: string) => exact.has(k) || patterns.some((p) => p.test(k));
}

/**
 * Answers in `prev` that no question in `fields` owns (old keys left from a
 * question that was replaced). An edit cannot show or change them, so it keeps them.
 */
export function answersOutsideFields(
  fields: OpsFieldDefinition[],
  prev: Record<string, unknown>,
): Record<string, unknown> {
  const owned = ownedKeys(fields);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(prev ?? {})) {
    // next_assignee_* is a one-time pick at submit, never an answer to keep.
    if (!owned(k) && !k.startsWith('next_assignee_')) out[k] = v;
  }
  return out;
}

/**
 * The questions an edit of an old slip checks: the slip's own snapshot plus what the
 * form gained after it was filled — new questions (also ones nested under an old
 * question, e.g. a hardener under its resin) and new units on an old question.
 * Without them, those answers (filled later by the app, MCP or a data fix) were
 * dropped on save, and a unit the old snapshot did not list fell back to its first.
 */
export function snapshotWithNewQuestions(
  snapshot: OpsFieldDefinition[],
  current: OpsFieldDefinition[],
): OpsFieldDefinition[] {
  const have = new Set<string>();
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      have.add(f.key);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(snapshot);
  const byKey = new Map<string, OpsFieldDefinition>();
  const index = (list: OpsFieldDefinition[]) => {
    for (const f of list ?? []) {
      if (!byKey.has(f.key)) byKey.set(f.key, f);
      if (f.fields?.length) index(f.fields);
    }
  };
  index(current);
  // A question new to the slip, without any child the slip already has.
  const fresh = (f: OpsFieldDefinition): OpsFieldDefinition => {
    have.add(f.key);
    return f.fields?.length
      ? { ...f, fields: f.fields.filter((c) => !have.has(c.key)).map(fresh) }
      : f;
  };
  const addNew = (list: OpsFieldDefinition[] | undefined) =>
    (list ?? []).filter((f) => !have.has(f.key)).map(fresh);
  const merge = (list: OpsFieldDefinition[]): OpsFieldDefinition[] =>
    (list ?? []).map((f) => {
      const now = byKey.get(f.key);
      if (!now) return f;
      const units = parseNumericUnits(f.unit);
      const lower = new Set(units.map((u) => u.toLowerCase()));
      const gained = parseNumericUnits(now.unit).filter(
        (u) => !lower.has(u.toLowerCase()),
      );
      const kids = [...merge(f.fields ?? []), ...addNew(now.fields)];
      return {
        ...f,
        ...(gained.length ? { unit: [...units, ...gained].join(', ') } : {}),
        ...(kids.length ? { fields: kids } : {}),
      };
    });
  const merged = merge(snapshot ?? []);
  return [...merged, ...addNew(current)];
}
