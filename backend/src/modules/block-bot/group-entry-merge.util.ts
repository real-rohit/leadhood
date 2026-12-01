/**
 * One entry per item: a form with a "unique" answer (Block Number) keeps ONE entry per value.
 * A later group post with the same block number fills / corrects that entry instead of being
 * refused as a duplicate. Pure helpers (no DB) so they are easy to test.
 */
import { fieldSupportsUnique, normalizeUniqueValue } from '../operations/forms/unique-field.util.js';
import { fieldApplies, fillableFields, type FormFieldDef } from './group-action-flow.util.js';

type UniqueDef = FormFieldDef & { unique?: boolean };

const isEmpty = (v: unknown) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

/** The top-level "unique" text answer of this payload (the item's key), e.g. block_number = JSR-10. */
export function uniqueKeyOf(fields: FormFieldDef[], payload: Record<string, unknown>): { key: string; label: string; value: string; norm: string } | null {
  for (const f of (fields || []) as UniqueDef[]) {
    if (!f?.unique || !f.key || f.type === 'lookup' || !fieldSupportsUnique(f.type)) continue;
    const norm = normalizeUniqueValue(payload?.[f.key]);
    if (norm) return { key: f.key, label: (f.label || f.key).trim(), value: String(payload[f.key]).trim(), norm };
  }
  return null;
}

/** A picked answer ({ value, submissionId }) shows its value; anything else as text. */
export function answerText(v: unknown): string {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = v as { value?: unknown; label?: unknown; newValue?: unknown };
    return String(o.value ?? o.label ?? o.newValue ?? '').trim();
  }
  return v === undefined || v === null ? '' : String(v).trim();
}

const show = (v: unknown) => (Array.isArray(v) ? `${v.length}` : answerText(v));

/**
 * The group's "same entry" questions (e.g. Block No, then Block / Lot No): the first one this post
 * answers names the entry, like a unique answer does. Picked answers match by their value.
 */
export function sameEntryKeyOf(
  fields: FormFieldDef[],
  payload: Record<string, unknown>,
  keys: string[] | null | undefined,
): { key: string; label: string; value: string; norm: string } | null {
  for (const key of keys || []) {
    const f = (fields || []).find((x) => x.key === key);
    if (!f || !fieldApplies(f, payload || {})) continue;
    const value = answerText(payload?.[key]);
    if (value) return { key, label: (f.label || key).trim(), value, norm: value.toLowerCase() };
  }
  return null;
}

/** The answer that names this entry: a unique question first, else the group's same-entry questions. */
export function entryKeyOf(fields: FormFieldDef[], payload: Record<string, unknown>, keys?: string[] | null) {
  return uniqueKeyOf(fields, payload) ?? sameEntryKeyOf(fields, payload, keys);
}

/**
 * The saved entry with the new post's answers on top. Empty new answers never erase a saved one;
 * a new value replaces the old one (later corrections win); files and rows are added, not replaced.
 */
export function mergeIntoExisting(
  fields: FormFieldDef[],
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): { payload: Record<string, unknown>; filled: string[]; changed: Array<{ label: string; from: string; to: string }> } {
  const payload: Record<string, unknown> = { ...(existing || {}) };
  const filled: string[] = [];
  const changed: Array<{ label: string; from: string; to: string }> = [];
  const labelOf = (key: string) => (fields.find((f) => f.key === key)?.label || key).trim();
  for (const [key, value] of Object.entries(incoming || {})) {
    if (isEmpty(value)) continue;
    const old = payload[key];
    if (Array.isArray(value)) {
      const before = Array.isArray(old) ? old : [];
      const seen = new Set(before.map((x) => JSON.stringify(x)));
      const added = value.filter((x) => !seen.has(JSON.stringify(x)));
      if (!added.length) continue;
      payload[key] = [...before, ...added];
      filled.push(labelOf(key));
      continue;
    }
    if (isEmpty(old)) {
      payload[key] = value;
      filled.push(labelOf(key));
    } else if (JSON.stringify(old) !== JSON.stringify(value) && answerText(old).toLowerCase() !== answerText(value).toLowerCase()) {
      payload[key] = value;
      changed.push({ label: labelOf(key), from: show(old), to: show(value) });
    }
  }
  return { payload, filled, changed };
}

/**
 * Questions of the form still without an answer (shown, top level), by label. With `expected`, only
 * those questions count (the ones the team usually answers) plus required ones.
 */
export function missingAnswers(fields: FormFieldDef[], payload: Record<string, unknown>, expected?: Set<string> | null): string[] {
  return fillableFields(fields)
    .filter((f) => f.type !== 'subform' && !isNeverNagged(f) && !(f as { emptyFormula?: string }).emptyFormula?.trim() && (!expected || f.required || expected.has(f.key)) && fieldApplies(f, payload || {}) && isEmpty(payload?.[f.key]))
    .map((f) => (f.label || f.key).trim());
}

/**
 * Never asked for later unless required: worked-out answers (formula, e.g. Square Feet) and optional
 * free notes (Remarks / Note / Comment, long text). People fill these only when they have something to say.
 */
function isNeverNagged(f: FormFieldDef): boolean {
  if (f.type === 'formula') return true;
  if (f.required) return false;
  return f.type === 'textarea' || /\b(remarks?|notes?|comments?|description|alarm)\b/i.test(f.label || f.key || '');
}

/**
 * The questions this form's team usually answers: filled in at least a quarter of the recent entries.
 * Optional extras ("Remark", "Alarm message") that are mostly left empty are never nagged about.
 * Fewer than 5 entries = not enough to tell (null = every question counts).
 */
export function usuallyFilled(fields: FormFieldDef[], recent: Array<Record<string, unknown>>): Set<string> | null {
  if (recent.length < 5) return null;
  const keys = new Set<string>();
  for (const f of fillableFields(fields)) {
    const filled = recent.filter((p) => !isEmpty(p?.[f.key])).length;
    if (filled * 4 >= recent.length) keys.add(f.key);
  }
  return keys;
}

/**
 * A message that asks the bot something or tells it to do something (Hinglish / Hindi / English):
 * "kitne block aaye aaj?", "10/2601 ka weight batao", "list dikhao". Such a message is read by the
 * bot even without an @mention; a plain entry or chat is not.
 */
export function looksLikeAskForBot(text: string): boolean {
  const t = (text || '').trim().toLowerCase();
  if (!t || t.length > 300) return false;
  if (/[?？]\s*$/.test(t)) return true;
  return /(^|\s)(kya|kitn[ae]|kitni|kaun|kaunse|kab|kaha|kahan|kaise|kis)(\s|$)|batao|bata do|bataiye|dikhao|dikha do|dikhaiye|list|show|tell me|how many|search|dhundo|dhoondo|check karo|delete|hata do|badal do|change karo|बताओ|बताइए|दिखाओ|दिखाइए|कितन|क्या|कौन|कब|कहाँ|लिस्ट/.test(t);
}
