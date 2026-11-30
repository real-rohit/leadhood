import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  addDaysToKey,
  zonedDateKey,
  zonedKeyStart,
} from '../../../shared/utils/org-timezone.util.js';

/** History tabs (docs/my-done-work-plan.md). */
export const HISTORY_KINDS = ['stage', 'form', 'checklist', 'delegation', 'help_slip'] as const;
export type HistoryKind = (typeof HISTORY_KINDS)[number];
export const HISTORY_SORTS = ['new', 'old', 'late', 'item'] as const;
export type HistorySort = (typeof HISTORY_SORTS)[number];

/** Answers worth a line on a card: short, typed values (not files, groups or headings). */
const CARD_TYPES = new Set([
  'text',
  'textarea',
  'number',
  'integer',
  'select',
  'multiselect',
  'boolean',
  'date',
  'datetime',
  'phone',
  'formula',
  'lookup',
  'autonumber',
  'rollup',
]);

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * [start, end) for 'YYYY-MM-DD' days in the org's zone. Missing or bad `from` =
 * 6 days before `to` (a week); missing `to` = today. `from` after `to` swaps.
 */
export function historyRange(
  from: string | undefined,
  to: string | undefined,
  timeZone: string,
  now = new Date(),
): { start: Date; end: Date; fromKey: string; toKey: string } {
  let toKey = to && DAY.test(to) ? to : zonedDateKey(now, timeZone);
  let fromKey = from && DAY.test(from) ? from : addDaysToKey(toKey, -6);
  if (fromKey > toKey) [fromKey, toKey] = [toKey, fromKey];
  return {
    start: zonedKeyStart(fromKey, timeZone),
    end: zonedKeyStart(addDaysToKey(toKey, 1), timeZone),
    fromKey,
    toKey,
  };
}

/** Top-level questions plus the ones inside groups, in form order. */
export function flatFields(fields: OpsFieldDefinition[] | null | undefined): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  for (const f of fields ?? []) {
    if (f.type === 'group' && Array.isArray(f.fields)) out.push(...f.fields);
    else out.push(f);
  }
  return out;
}

function one(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'boolean') return raw ? '✓' : '✗';
  if (typeof raw === 'number') return Number.isFinite(raw) ? String(raw) : '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const r = raw as Record<string, unknown>;
    for (const k of ['value', 'label', 'name', 'fileName']) {
      if (typeof r[k] === 'string' || typeof r[k] === 'number') return String(r[k]).trim();
    }
  }
  return '';
}

/** A stored answer as short text ("12.5 ton", "A, B"); '' when there is nothing to show. */
export function answerText(payload: Record<string, unknown>, key: string): string {
  const raw = payload[key];
  const text = Array.isArray(raw)
    ? raw.map(one).filter(Boolean).join(', ')
    : one(raw);
  if (!text) return '';
  const unit = payload[`${key}__unit`];
  return typeof unit === 'string' && unit.trim() ? `${text} ${unit.trim()}` : text;
}

/**
 * The item a slip is about (block no., order no.): the chain record's key when the
 * slip closed a task, else the first lookup answer.
 */
export function itemLabelOf(
  fields: OpsFieldDefinition[] | null | undefined,
  payload: Record<string, unknown>,
  recordKey?: string | null,
): { label: string | null; key: string | null } {
  if (recordKey && recordKey.trim()) {
    const lookup = flatFields(fields).find((f) => f.type === 'lookup');
    return { label: recordKey.trim(), key: lookup?.key ?? null };
  }
  for (const f of flatFields(fields)) {
    if (f.type !== 'lookup') continue;
    const text = answerText(payload, f.key);
    if (text) return { label: text, key: f.key };
  }
  return { label: null, key: null };
}

/**
 * 1–3 answers for a card: the owner's picked questions for this form, else the
 * first filled short answers (the item's own question left out).
 */
export function cardAnswers(
  fields: OpsFieldDefinition[] | null | undefined,
  payload: Record<string, unknown>,
  pickedKeys: string[] | undefined,
  skipKey: string | null,
  max = 3,
): { label: string; value: string }[] {
  const all = flatFields(fields);
  const byKey = new Map(all.map((f) => [f.key, f]));
  const out: { label: string; value: string }[] = [];
  if (pickedKeys?.length) {
    for (const key of pickedKeys) {
      const f = byKey.get(key);
      const value = answerText(payload, key);
      if (value) out.push({ label: f?.label || key, value });
      if (out.length >= max) break;
    }
    return out;
  }
  for (const f of all) {
    if (f.key === skipKey || !CARD_TYPES.has(f.type)) continue;
    const value = answerText(payload, f.key);
    if (!value) continue;
    out.push({ label: f.label || f.key, value: value.length > 60 ? `${value.slice(0, 57)}…` : value });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * What one edit changed, old → new, labelled. `keys` = the version row's
 * fieldsChanged; empty = every key whose text differs.
 */
export function editChanges(
  fields: OpsFieldDefinition[] | null | undefined,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  keys: string[] | null | undefined,
): { key: string; label: string; old: string; new: string }[] {
  const byKey = new Map(flatFields(fields).map((f) => [f.key, f]));
  const list = keys?.length
    ? keys
    : [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
        (k) => !k.startsWith('_') && !k.endsWith('__unit') && !k.endsWith('__filter'),
      );
  const out: { key: string; label: string; old: string; new: string }[] = [];
  for (const key of list) {
    const oldText = answerText(before, key);
    const newText = answerText(after, key);
    if (oldText === newText) continue;
    out.push({ key, label: byKey.get(key)?.label || key, old: oldText, new: newText });
  }
  return out;
}
