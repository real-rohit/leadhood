import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { collectSubjectRefs } from '../../operations/forms/subject-refs.util.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function normalizeSubjectKey(value: unknown): string | null {
  if (value == null) return null;
  const raw =
    typeof value === 'object'
      ? ((value as Record<string, unknown>).value ??
        (value as Record<string, unknown>).label)
      : value;
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const text = String(raw).trim().toLowerCase();
  return text || null;
}

function subjectFieldKeys(
  fields: OpsFieldDefinition[],
  startFormId: string | null,
  subjectKeyField: string | null,
): string[] {
  const keys: string[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      const pointsAtStart =
        Boolean(startFormId) && f.referenceFormId === startFormId;
      if (
        f.type !== 'subform' &&
        (pointsAtStart || (subjectKeyField && f.key === subjectKeyField))
      ) {
        keys.push(f.key);
      }
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  return [...new Set(keys)];
}

/** Whether a step form can say which item it is about (else its slips move nothing). */
export function formNamesSubject(
  fields: OpsFieldDefinition[],
  startFormId: string | null,
  subjectKeyField: string | null,
): boolean {
  return (
    subjectFieldKeys(fields ?? [], startFormId, subjectKeyField).length > 0
  );
}

/**
 * The question that names the item, when a condition can hide it: a hidden question is
 * never checked as "required", so a slip can save with no item and reach no block.
 * Not flagged when another question shows in its place under the opposite condition
 * (Dispatch: "Market se" swaps the block lookup for a typed number).
 */
export function hiddenSubjectField(
  fields: OpsFieldDefinition[],
  startFormId: string | null,
  subjectKeyField: string | null,
): OpsFieldDefinition | null {
  const keys = new Set(subjectFieldKeys(fields ?? [], startFormId, subjectKeyField));
  const flat: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      flat.push(f);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);
  const subjects = flat.filter((f) => keys.has(f.key));
  if (!subjects.length || subjects.some((f) => !f.showIf)) return null;
  const swapped = (f: OpsFieldDefinition) =>
    flat.some(
      (o) =>
        o !== f &&
        o.showIf?.field === f.showIf?.field &&
        ((o.showIf?.op === 'truthy' && f.showIf?.op === 'falsy') ||
          (o.showIf?.op === 'falsy' && f.showIf?.op === 'truthy') ||
          (o.showIf?.op === 'eq' && f.showIf?.op === 'neq' && o.showIf?.value === f.showIf?.value) ||
          (o.showIf?.op === 'neq' && f.showIf?.op === 'eq' && o.showIf?.value === f.showIf?.value)),
    );
  return subjects.find((f) => !swapped(f)) ?? null;
}

/**
 * Which items a work-form slip is about: its lookups into the start form (and their
 * repeat slots key_1, key_2… for several items at once), plus a plain item-number field
 * named like the start form's subject key (Dispatch stores it as text).
 * Returns start-form submission ids and normalised item numbers.
 */
export function extractSubjectRefs(
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
  startFormId: string | null,
  subjectKeyField: string | null,
): { submissionIds: string[]; keys: string[] } {
  const fieldKeys = subjectFieldKeys(
    fields ?? [],
    startFormId,
    subjectKeyField,
  );
  const refs = new Set<string>();
  const matchesField = (payloadKey: string) =>
    fieldKeys.some(
      (k) => payloadKey === k || new RegExp(`^${k}_\\d+$`).test(payloadKey),
    );

  for (const [payloadKey, value] of Object.entries(payload ?? {})) {
    if (matchesField(payloadKey)) {
      collectSubjectRefs(value, refs);
      const key = normalizeSubjectKey(value);
      if (key && !UUID.test(key)) refs.add(key);
      continue;
    }
    // Repeat-group rows: [{ <subject key>: {...} }, …]
    if (Array.isArray(value)) {
      for (const row of value) {
        if (!row || typeof row !== 'object') continue;
        for (const [rowKey, rowValue] of Object.entries(
          row as Record<string, unknown>,
        )) {
          if (!matchesField(rowKey)) continue;
          collectSubjectRefs(rowValue, refs);
          const key = normalizeSubjectKey(rowValue);
          if (key && !UUID.test(key)) refs.add(key);
        }
      }
    }
  }

  const submissionIds: string[] = [];
  const keys: string[] = [];
  for (const ref of refs) (UUID.test(ref) ? submissionIds : keys).push(ref);
  return { submissionIds, keys };
}

/**
 * The answer to the chain's n-th info question (item number left out), or null.
 * Lets screens that show "the first two facts" follow the owner's picks, not field names.
 */
export function nthInfoAnswer(
  payload: Record<string, unknown>,
  infoFields: string[] | null | undefined,
  itemKey: string | null | undefined,
  n: number,
): string | null {
  const key = (infoFields ?? []).filter((k) => k !== itemKey)[n];
  if (!key) return null;
  const v = payload[key];
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * A slip about several items at once (one trolley, three blocks) keeps each item's own
 * answers in a repeat row. Returns the slip's answers as that one item sees them: its
 * row's answers laid over the shared ones under their plain keys, so "next step" rules
 * written for a one-item slip send every item its own way. Slips with no repeat row for
 * the item come back unchanged.
 */
export function payloadForSubject(
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
  startFormId: string | null,
  subjectKeyField: string | null,
  subject: { submissionId?: string | null; key?: string | null },
): Record<string, unknown> {
  const base = payload ?? {};
  const subjectKeys = new Set(
    subjectFieldKeys(fields ?? [], startFormId, subjectKeyField),
  );
  if (!subjectKeys.size) return base;
  const wantedId = subject.submissionId?.toLowerCase() ?? null;
  const wantedKey = normalizeSubjectKey(subject.key);
  const names = (value: unknown): boolean => {
    const refs = new Set<string>();
    collectSubjectRefs(value, refs);
    const key = normalizeSubjectKey(value);
    if (key) refs.add(key);
    for (const ref of refs) {
      const r = ref.toLowerCase();
      if ((wantedId && r === wantedId) || (wantedKey && r === wantedKey))
        return true;
    }
    return false;
  };

  const groups: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      const repeats =
        f.type === 'group' &&
        Boolean(f.repeatFromField || f.repeatMode === 'manual');
      if (repeats && (f.fields ?? []).some((c) => subjectKeys.has(c.key)))
        groups.push(f);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields);

  for (const group of groups) {
    const rowKeys: string[] = [];
    const collect = (list: OpsFieldDefinition[] | undefined) => {
      for (const c of list ?? []) {
        if (c.key) rowKeys.push(c.key);
        if (c.fields?.length) collect(c.fields);
      }
    };
    collect(group.fields);
    const subjectInGroup = rowKeys.filter((k) => subjectKeys.has(k));

    // Rows sent as an array under the group key.
    const listed = base[group.key];
    if (Array.isArray(listed)) {
      for (const row of listed) {
        if (!row || typeof row !== 'object') continue;
        const r = row as Record<string, unknown>;
        if (subjectInGroup.some((k) => names(r[k]))) return { ...base, ...r };
      }
    }
    // Rows saved as slots: key_1, key_2…
    for (let i = 1; i <= (group.repeatMax ?? 50); i++) {
      if (!subjectInGroup.some((k) => names(base[`${k}_${i}`]))) continue;
      const row: Record<string, unknown> = {};
      for (const k of rowKeys) {
        const v = base[`${k}_${i}`];
        if (v !== undefined) row[k] = v;
        const unit = base[`${k}_${i}__unit`];
        if (unit !== undefined) row[`${k}__unit`] = unit;
      }
      return { ...base, ...row };
    }
  }
  return base;
}
