/**
 * Audit R7 (sales task quality, 2026-11-10): a value the customer gave in a form, or one a person
 * set on the lead, is never overwritten by AI extraction. Prod: Kulbir Singh's Meta form said
 * "3000–5000 sq.ft" and "Beige"; the chat extraction saved 10,000 sqft and "Red" over them.
 *
 * Who set a field (stored next to the values, in lead_states.facts / extracted_data):
 *  - `human_confirmed_facts` (existing): keys a person set on the lead page / MCP / an import → 'person'
 *  - `_form_facts` (new): keys a lead form filled (Meta lead form today) → 'form'
 *  - everything else: the AI → may be updated by a newer AI value.
 *
 * When the AI proposes a different value for a locked field, the AI value is not saved; the pair is
 * kept in `facts._field_conflicts[key]` so the agent sees "Form says X, chat says Y" on the lead and
 * picks one with a tap (that pick is a person's value: it locks the field and clears the conflict).
 * A chat value inside a form range ("4000" vs "3000–5000") is not a conflict.
 */
import {
  getHumanConfirmedFacts,
  HUMAN_CONFIRMED_FACTS_KEY,
} from './human-confirmed-facts.util.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  type LeadFieldIndex,
} from './lead-fields.util.js';

export const FORM_FACTS_KEY = '_form_facts';
export const FIELD_CONFLICTS_KEY = '_field_conflicts';

export type LockedSource = 'form' | 'person';

export interface FieldConflict {
  /** The org's field key. */
  key: string;
  kept: { value: unknown; source: LockedSource };
  /** The value that was not saved: the chat's (AI extraction), or a late form answer. */
  proposed: { value: unknown; source: 'chat' | 'form'; storeKey: string };
  at: string;
}

type Store = Record<string, unknown> | null | undefined;

/** Keys a form filled, as saved in a store. */
export function getFormFacts(store: Store): Set<string> {
  const raw = store?.[FORM_FACTS_KEY];
  return new Set(
    Array.isArray(raw)
      ? raw.filter((x): x is string => typeof x === 'string' && !!x)
      : [],
  );
}

/** Open conflicts on a lead (facts._field_conflicts), newest per key. */
export function getFieldConflicts(facts: Store): FieldConflict[] {
  const raw = facts?.[FIELD_CONFLICTS_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.values(raw as Record<string, FieldConflict>).filter(
    (c) =>
      c &&
      typeof c === 'object' &&
      typeof c.key === 'string' &&
      c.kept &&
      c.proposed,
  );
}

const isEmpty = (v: unknown) =>
  v === null ||
  v === undefined ||
  (typeof v === 'string' && (!v.trim() || v.trim().toLowerCase() === 'null')) ||
  (Array.isArray(v) && !v.length);

/** The value stored for an org key in one store, under the key itself or any alias. */
function valueIn(store: Store, key: string, index: LeadFieldIndex): unknown {
  if (!store) return undefined;
  if (!isEmpty(store[key])) return store[key];
  for (const [k, v] of Object.entries(store)) {
    if (index.canonical(k) === key && !isEmpty(v)) return v;
  }
  return undefined;
}

/**
 * Locked fields (org key → who set it and the value it has). A person beats a form. A lock whose
 * value is gone (cleared) does not hold anything.
 */
export function lockedFieldSources(input: {
  facts: Store;
  extractedData: Store;
  index?: LeadFieldIndex | null;
}): Map<string, { source: LockedSource; value: unknown }> {
  const index = input.index ?? DEFAULT_LEAD_FIELD_INDEX;
  const out = new Map<string, { source: LockedSource; value: unknown }>();
  const add = (keys: Set<string>, store: Store, source: LockedSource) => {
    for (const k of keys) {
      const key = index.canonical(k);
      if (source === 'form' && out.get(key)?.source === 'person') continue;
      const value = valueIn(store, k, index) ?? valueIn(store, key, index);
      if (value !== undefined) out.set(key, { source, value });
    }
  };
  add(getFormFacts(input.facts), input.facts, 'form');
  add(getFormFacts(input.extractedData), input.extractedData, 'form');
  add(
    getHumanConfirmedFacts(input.extractedData),
    input.extractedData,
    'person',
  );
  add(getHumanConfirmedFacts(input.facts), input.facts, 'person');
  return out;
}

const norm = (v: unknown): string =>
  (Array.isArray(v)
    ? v.map(norm).sort().join(',')
    : typeof v === 'object' && v !== null
      ? JSON.stringify(v)
      : String((v as string | number | boolean | null | undefined) ?? '')
  )
    .toLowerCase()
    .replace(/sq\.?\s?ft|sqft|sft|square\s*feet/g, '')
    .replace(/[^a-z0-9.\-–]+/g, ' ')
    .trim();

/** "3000–5000 sq.ft" → [3000, 5000]; "10,000" → [10000, 10000]; text → null. */
function numericRange(v: unknown): [number, number] | null {
  if (typeof v === 'number' && Number.isFinite(v)) return [v, v];
  if (typeof v !== 'string') return null;
  const nums = [
    ...v.replace(/,/g, '').matchAll(/(\d+(?:\.\d+)?)\s*(k)?/gi),
  ].map((m) => Number(m[1]) * (m[2] ? 1000 : 1));
  if (!nums.length || nums.length > 2) return null;
  return [Math.min(...nums), Math.max(...nums)];
}

/** Same answer, give or take spelling: "Beige" = "beige", "4000" inside "3000–5000". */
export function sameFieldValue(kept: unknown, proposed: unknown): boolean {
  const a = norm(kept);
  const b = norm(proposed);
  if (a === b) return true;
  const ra = numericRange(kept);
  const rb = numericRange(proposed);
  if (ra && rb) return rb[0] >= ra[0] && rb[1] <= ra[1];
  // "Italian marble" kept, "italian" proposed: the chat said less, not something else.
  if (!ra && !rb && a && b && (a.includes(b) || b.includes(a))) return true;
  return false;
}

/**
 * Splits an AI write into what may be saved and the conflicts to record. Keys that are not lead
 * fields (`*_confidence`, `_…`, bookkeeping) pass through, except the confidence of a dropped key.
 */
export function guardAiFieldPatch(input: {
  patch: Record<string, unknown>;
  facts: Store;
  extractedData: Store;
  index?: LeadFieldIndex | null;
  now?: Date;
}): { patch: Record<string, unknown>; conflicts: FieldConflict[] } {
  const index = input.index ?? DEFAULT_LEAD_FIELD_INDEX;
  const locked = lockedFieldSources(input);
  if (!locked.size) return { patch: input.patch, conflicts: [] };
  const at = (input.now ?? new Date()).toISOString();
  const patch: Record<string, unknown> = {};
  const conflicts: FieldConflict[] = [];
  const dropped = new Set<string>();
  for (const [k, v] of Object.entries(input.patch)) {
    if (
      k === HUMAN_CONFIRMED_FACTS_KEY ||
      k === FORM_FACTS_KEY ||
      k === FIELD_CONFLICTS_KEY
    )
      continue;
    const lock =
      k.startsWith('_') || k.endsWith('_confidence')
        ? undefined
        : locked.get(index.canonical(k));
    if (!lock) {
      patch[k] = v;
      continue;
    }
    dropped.add(k);
    if (!isEmpty(v) && !sameFieldValue(lock.value, v)) {
      conflicts.push({
        key: index.canonical(k),
        kept: { value: lock.value, source: lock.source },
        proposed: { value: v, source: 'chat', storeKey: k },
        at,
      });
    }
  }
  for (const k of dropped) delete patch[`${k}_confidence`];
  return { patch, conflicts };
}

/**
 * The same guard for a whole-object write (old engine: the turn's extracted_data is saved as one
 * object). Keys whose value changed from `previous` on a locked field get the previous value back.
 */
export function guardAiExtractedDataWrite(input: {
  previous: Store;
  next: Record<string, unknown>;
  facts: Store;
  index?: LeadFieldIndex | null;
  now?: Date;
}): { next: Record<string, unknown>; conflicts: FieldConflict[] } {
  const changed: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input.next)) {
    if (norm(input.previous?.[k]) !== norm(v)) changed[k] = v;
  }
  // A key the turn dropped counts as a change too (the AI may not delete a locked value).
  for (const k of Object.keys(input.previous || {}))
    if (!(k in input.next)) changed[k] = undefined;
  const { patch, conflicts } = guardAiFieldPatch({
    patch: changed,
    facts: input.facts,
    extractedData: input.previous,
    index: input.index,
    now: input.now,
  });
  const next = { ...input.next };
  for (const k of Object.keys(changed)) {
    if (k in patch) {
      if (patch[k] === undefined && !(k in input.next)) delete next[k];
      continue;
    }
    if (input.previous && k in input.previous) next[k] = input.previous[k];
    else delete next[k];
  }
  // The lock lists are not the AI's to change.
  for (const k of [HUMAN_CONFIRMED_FACTS_KEY, FORM_FACTS_KEY]) {
    if (input.previous && k in input.previous) next[k] = input.previous[k];
  }
  return { next, conflicts };
}

/** facts._field_conflicts after adding these (one per key, newest wins). */
export function mergeConflicts(
  facts: Store,
  add: FieldConflict[],
): Record<string, FieldConflict> {
  const out: Record<string, FieldConflict> = {};
  for (const c of getFieldConflicts(facts)) out[c.key] = c;
  for (const c of add) out[c.key] = c;
  return out;
}
