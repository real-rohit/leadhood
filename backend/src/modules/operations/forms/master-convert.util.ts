import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  matchMasterName,
  type MasterMatchItem,
  type MasterMatchKind,
} from './master-match.util.js';

/** Mapping value that means "make a new master item named like the typed answer". */
export const CREATE_NEW_ITEM = '__new__';

/** Question types an old typed answer can be turned into a master lookup from. */
export const CONVERTIBLE_TYPES = new Set(['select', 'text']);

export interface ConversionRow {
  /** The typed answer, as saved. */
  value: string;
  count: number;
  kind: MasterMatchKind;
  itemId: string | null;
  itemName: string | null;
  suggestions: { id: string; name: string }[];
}

/**
 * Payload keys that hold this question's answer: the key itself and repeat slots
 * `key_1`, `key_2`… (unless that is a real question of its own).
 */
export function answerSlotKeys(
  payload: Record<string, unknown>,
  fieldKey: string,
  definedKeys: ReadonlySet<string>,
): string[] {
  const out: string[] = [];
  const filled = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  if (filled(payload[fieldKey])) out.push(fieldKey);
  const prefix = `${fieldKey}_`;
  for (const k of Object.keys(payload)) {
    if (!k.startsWith(prefix) || definedKeys.has(k)) continue;
    if (!/^\d+$/.test(k.slice(prefix.length))) continue;
    if (filled(payload[k])) out.push(k);
  }
  return out;
}

/** Count each distinct typed answer (trimmed, case kept). */
export function countAnswers(
  payloads: Record<string, unknown>[],
  fieldKey: string,
  definedKeys: ReadonlySet<string>,
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const payload of payloads) {
    for (const k of answerSlotKeys(payload, fieldKey, definedKeys)) {
      const v = String(payload[k]).trim();
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  return counts;
}

/** Each distinct answer against the master: exact / spelling / unknown, most used first. */
export function previewRows(
  counts: Map<string, number>,
  items: MasterMatchItem[],
): ConversionRow[] {
  return [...counts.entries()]
    .map(([value, count]) => {
      const m = matchMasterName(value, items);
      return {
        value,
        count,
        kind: m.kind,
        itemId: m.item?.id ?? null,
        itemName: m.item?.name ?? null,
        suggestions: m.suggestions.map((s) => ({ id: s.id, name: s.name })),
      };
    })
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

export interface ConversionTargets {
  /** typed answer → master item id (or CREATE_NEW_ITEM) */
  targets: Map<string, string>;
  /** Answers that are still unknown: the owner must map them first. */
  unresolved: string[];
}

/**
 * Decide where each answer goes. The owner's mapping wins; otherwise exact / also-called
 * matches go through, close spellings only when `acceptSpelling` is on.
 */
export function resolveTargets(
  rows: ConversionRow[],
  mappings: Record<string, string>,
  acceptSpelling: boolean,
): ConversionTargets {
  const targets = new Map<string, string>();
  const unresolved: string[] = [];
  for (const row of rows) {
    const chosen = mappings[row.value]?.trim();
    if (chosen) targets.set(row.value, chosen);
    else if (row.itemId && (row.kind !== 'spelling' || acceptSpelling)) {
      targets.set(row.value, row.itemId);
    } else unresolved.push(row.value);
  }
  return { targets, unresolved };
}

/** The question as a lookup that picks from the master (typed options dropped). */
export function toMasterLookup(
  field: OpsFieldDefinition,
  master: { id: string; nameKey: string },
  fillMap?: Record<string, string>,
): OpsFieldDefinition {
  const { options: _options, optionUnits: _units, ...rest } = field;
  const out: OpsFieldDefinition = {
    ...rest,
    type: 'lookup',
    referenceFormId: master.id,
    pullAnswerFromKey: master.nameKey,
    lookupLabelKeys: [master.nameKey],
    lookupSearch: true,
  };
  if (fillMap && Object.keys(fillMap).length) {
    out.lookupFillMap = { ...(field.lookupFillMap ?? {}), ...fillMap };
  }
  return out;
}

export interface RewriteResult {
  payload: Record<string, unknown>;
  /** Old value of every key that changed (null = the key did not exist). */
  before: Record<string, unknown>;
}

/** One slip's answers turned into master links (and filled details). Null = nothing to change. */
export function rewriteSlip(
  payload: Record<string, unknown>,
  slotKeys: string[],
  targets: Map<string, string>,
  itemsById: Map<string, { name: string; payload: Record<string, unknown> }>,
  opts: { storeName: boolean; fillMap?: Record<string, string>; overwriteFill?: boolean },
): RewriteResult | null {
  const next = { ...payload };
  const before: Record<string, unknown> = {};
  const keep = (k: string) => {
    if (!(k in before)) before[k] = k in payload ? payload[k] : null;
  };
  let fillFrom: { payload: Record<string, unknown> } | null = null;
  for (const k of slotKeys) {
    const id = targets.get(String(payload[k]).trim());
    const item = id ? itemsById.get(id) : undefined;
    if (!id || !item) continue;
    keep(k);
    next[k] = opts.storeName
      ? { submissionId: id, value: item.name, pullStatus: 'ok' }
      : id;
    if (!fillFrom) fillFrom = item;
  }
  if (!Object.keys(before).length) return null;
  if (fillFrom && opts.fillMap) {
    for (const [formKey, masterKey] of Object.entries(opts.fillMap)) {
      const value = fillFrom.payload[masterKey];
      if (value == null || value === '') continue;
      const current = payload[formKey];
      if (!opts.overwriteFill && current != null && current !== '') continue;
      keep(formKey);
      next[formKey] = value;
    }
  }
  return { payload: next, before };
}
