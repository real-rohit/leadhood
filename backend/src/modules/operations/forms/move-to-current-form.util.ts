import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { opsRepeatSlotKey } from '../utils/flatten-repeat-payload.util.js';
import { numericUnitAnswerKey } from '../utils/numeric-units.util.js';

const UNIT = '__unit';

/** Keys whose answers now live one slot per row (they sit inside a repeat group). */
export function repeatedKeys(fields: OpsFieldDefinition[]): Set<string> {
  const out = new Set<string>();
  const collect = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f?.key) out.add(f.key);
      if (f?.fields?.length) collect(f.fields);
    }
  };
  const walk = (list: OpsFieldDefinition[] | undefined, inside: boolean) => {
    for (const f of list ?? []) {
      const repeats =
        f?.type === 'group' &&
        Boolean(f.repeatFromField || f.repeatMode === 'manual' || f.repeatMode === 'count_field');
      if (inside && f?.key) out.add(f.key);
      if (repeats) collect(f.fields);
      else if (f?.fields?.length) walk(f.fields, inside);
    }
  };
  walk(fields, false);
  return out;
}

/**
 * One old entry's answers written the way today's form expects them: a renamed question's
 * answer under its new key, and a question that now sits in a repeat group under its first
 * row's slot. An answer whose question is unknown to the map is left exactly as it is, so
 * nothing is lost by accident — `useCurrentForm` is what finally drops it.
 */
export function movedPayload(
  payload: Record<string, unknown>,
  keyMap: Record<string, string>,
  repeated: Set<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload ?? {})) {
    const isUnit = key.endsWith(UNIT);
    const base = isUnit ? key.slice(0, -UNIT.length) : key;
    const renamed = keyMap[base] ?? base;
    // Already slotted (block_number_1) or a question the form never had: leave it.
    const target = repeated.has(renamed) ? opsRepeatSlotKey(renamed, 1) : renamed;
    out[isUnit ? numericUnitAnswerKey(target) : target] = value;
  }
  return out;
}

/** How many rows today's form will ask for, so a trolley of two is not half-written. */
export function rowsWanted(
  payload: Record<string, unknown>,
  fields: OpsFieldDefinition[],
): number {
  for (const f of fields ?? []) {
    if (f?.type === 'group' && f.repeatFromField) {
      const n = Number(payload?.[f.repeatFromField]);
      return Number.isFinite(n) && n > 0 ? n : 1;
    }
  }
  return 1;
}
