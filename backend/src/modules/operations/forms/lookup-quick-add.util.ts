import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

/** Longest new entry a worker can type (a block number, a name…). */
export const LOOKUP_QUICK_ADD_MAX_LENGTH = 120;

/**
 * A lookup answer of `{ newValue: '9/2500' }` means the worker did not find the
 * entry and typed a new one. Returns the trimmed text, or null for a normal pick.
 */
export function readQuickAddValue(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const text = (raw as { newValue?: unknown }).newValue;
  if (typeof text !== 'string') return null;
  const value = text.trim().replace(/\s+/g, ' ');
  return value || null;
}

/** Same matching the lookup search uses: ignore case and extra spaces. */
export function quickAddMatchKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The question itself plus repeat slots `key_1`, `key_2` that hold a new entry. */
export function quickAddStorageKeys(
  fieldKey: string,
  payload: Record<string, unknown>,
  definedKeys?: ReadonlySet<string>,
): string[] {
  const keys: string[] = [];
  if (readQuickAddValue(payload[fieldKey])) keys.push(fieldKey);
  const prefix = `${fieldKey}_`;
  for (const storageKey of Object.keys(payload)) {
    if (!storageKey.startsWith(prefix)) continue;
    if (definedKeys?.has(storageKey)) continue;
    if (!/^\d+$/.test(storageKey.slice(prefix.length))) continue;
    if (readQuickAddValue(payload[storageKey])) keys.push(storageKey);
  }
  return keys;
}

/**
 * Answers for the new entry on the reference form: the typed value goes into
 * the pulled question, and each mapped answer of this form is copied across.
 */
export function buildQuickAddPayload(
  field: OpsFieldDefinition,
  value: string,
  payload: Record<string, unknown>,
  referenceKeys: ReadonlySet<string>,
): Record<string, unknown> {
  const numberKey = field.pullAnswerFromKey?.trim() ?? '';
  const out: Record<string, unknown> = { [numberKey]: value };
  for (const [src, dest] of Object.entries(
    field.lookupQuickAdd?.fieldMap ?? {},
  )) {
    const from = src.trim();
    const to = dest.trim();
    if (!from || !to || to === numberKey || !referenceKeys.has(to)) continue;
    const answer = payload[from];
    if (answer === undefined || answer === null || answer === '') continue;
    if (Array.isArray(answer) && !answer.length) continue;
    if (typeof answer === 'object' && !Array.isArray(answer)) continue;
    out[to] = answer;
  }
  return out;
}

const SUBMISSION_UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a value that can be a submission id (safe for an `id in (…)` query). */
export function isSubmissionUuid(raw: unknown): boolean {
  return typeof raw === 'string' && SUBMISSION_UUID_RE.test(raw.trim());
}

/** One entry of the reference form, with its name and "also called" spellings. */
export interface LookupNameCandidate {
  id: string;
  name: string;
  aliases: string[];
  active: boolean;
}

export type LookupNameResolution =
  /** Already a submission id: keep it. */
  | { kind: 'id'; id: string }
  /** The name (or an alias) matched an entry. */
  | { kind: 'match'; id: string }
  /** No entry has the name and quick-add is on: add it as a new entry. */
  | { kind: 'new'; value: string }
  /** No entry has the name and new entries are not allowed. */
  | { kind: 'refuse' };

/**
 * A lookup answer sent as plain text (MCP, imports) instead of a submission id.
 * The name is matched against the reference form's pulled answer and its
 * "also called" spellings, ignoring case and extra spaces; an active entry wins
 * over a retired one. No match → a new entry when quick-add is on, else refuse.
 */
export function resolveLookupNameAnswer(
  field: OpsFieldDefinition,
  raw: string,
  candidates: readonly LookupNameCandidate[],
): LookupNameResolution {
  const text = raw.trim();
  if (isSubmissionUuid(text)) return { kind: 'id', id: text };
  const key = quickAddMatchKey(text);
  if (!key) return { kind: 'refuse' };
  const hits = candidates.filter(
    (c) =>
      quickAddMatchKey(c.name) === key ||
      c.aliases.some((alias) => quickAddMatchKey(alias) === key),
  );
  const pick = hits.find((c) => c.active) ?? hits[0];
  if (pick) return { kind: 'match', id: pick.id };
  if (field.lookupQuickAdd?.enabled && field.pullAnswerFromKey?.trim()) {
    return { kind: 'new', value: text.replace(/\s+/g, ' ') };
  }
  return { kind: 'refuse' };
}
