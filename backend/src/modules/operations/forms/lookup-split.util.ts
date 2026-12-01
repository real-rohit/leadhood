import type { OpsFieldDefinition, OpsFieldShowIf } from '../../../core/database/schema/operations.js';
import { opsRepeatSlotKey } from '../utils/flatten-repeat-payload.util.js';
import { evaluateShowIf, isOpsYesLike } from '../utils/stage-graph.util.js';

function filled(raw: unknown): boolean {
  return raw !== undefined && raw !== null && raw !== '';
}

export function pieceLetter(slot: number): string {
  if (slot < 1 || slot > 26) return String(slot);
  return String.fromCharCode(64 + slot);
}

/**
 * Number for the slot-th piece split off a parent item: "<parent>-A", "-B"… (a
 * trailing "-X" on the parent is replaced, so pieces of a piece stay one level).
 * Generic naming only — works for any item number.
 */
export function presetPieceSubjectKey(parentNumber: string, slot: number): string {
  const base = parentNumber.trim().replace(/-[A-Za-z]$/g, '').trim();
  if (!base) return '';
  return `${base}-${pieceLetter(slot)}`;
}

/** Old name, kept for existing callers. */
export const presetPieceBlockNumber = presetPieceSubjectKey;

export function findFieldByKey(
  fields: OpsFieldDefinition[] | undefined,
  key: string,
): OpsFieldDefinition | undefined {
  for (const field of fields ?? []) {
    if (field.key === key) return field;
    const nested = findFieldByKey(field.fields, key);
    if (nested) return nested;
  }
  return undefined;
}

export function collectRepeatGroupRows(
  group: OpsFieldDefinition | undefined,
  payload: Record<string, unknown>,
): Record<string, unknown>[] {
  if (!group || group.type !== 'group') return [];
  const children = (group.fields ?? []).filter((c) => c?.key && c.type !== 'heading' && c.type !== 'description' && c.type !== 'divider');
  if (!children.length) return [];
  const cap = group.repeatMax ?? 50;
  let n = 0;
  if (group.repeatFromField) n = Number(payload[group.repeatFromField]) || 0;
  n = Math.max(n, Number(payload[`__repeat_${group.key}`]) || 0);
  n = Math.min(Math.max(n, 0), cap);
  if (n <= 0) {
    for (const child of children) {
      for (let i = 1; i <= cap; i++) {
        if (filled(payload[opsRepeatSlotKey(child.key, i)])) n = Math.max(n, i);
      }
    }
  }
  const rows: Record<string, unknown>[] = [];
  for (let i = 1; i <= n; i++) {
    const row: Record<string, unknown> = {};
    for (const child of children) {
      const v = payload[opsRepeatSlotKey(child.key, i)];
      if (filled(v)) row[child.key] = v;
    }
    if (Object.keys(row).length) rows.push(row);
  }
  return rows;
}

/**
 * A piece row's questions line up with the register's questions of the same name
 * (Length, Width…), so the owner need not map each one by hand. The owner's own map
 * wins; the piece number is handled separately.
 */
export function autoSpawnFieldMap(
  rowFields: OpsFieldDefinition[] | undefined,
  registerFields: OpsFieldDefinition[] | undefined,
  skipKeys: string[],
): Record<string, string> {
  const skip = new Set(skipKeys.filter(Boolean));
  const out: Record<string, string> = {};
  for (const child of rowFields ?? []) {
    if (!child?.key || skip.has(child.key)) continue;
    if (['heading', 'description', 'divider', 'group', 'subform'].includes(child.type)) continue;
    const label = (child.label ?? '').trim();
    if (!label) continue;
    const dest = findFieldByKeyOrLabel(registerFields, label);
    if (!dest?.key || skip.has(dest.key)) continue;
    out[child.key] = dest.key;
  }
  return out;
}

export function overlaySpawnPayload(
  parentPayload: Record<string, unknown>,
  row: Record<string, unknown>,
  opts: {
    numberFromKey: string;
    numberToKey: string;
    fieldMap?: Record<string, string>;
    /** Register size keys (length/width/height…) — never keep the parent's cut dimensions. */
    clearKeys?: string[];
  },
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...parentPayload };
  const mappedDests = new Set<string>();
  const number = row[opts.numberFromKey];
  if (filled(number) && opts.numberToKey) out[opts.numberToKey] = number;
  for (const [fromKey, toKey] of Object.entries(opts.fieldMap ?? {})) {
    if (!fromKey || !toKey) continue;
    mappedDests.add(toKey);
    if (filled(row[fromKey])) out[toKey] = row[fromKey];
    else delete out[toKey];
  }
  for (const key of opts.clearKeys ?? []) {
    if (!key || key === opts.numberToKey || mappedDests.has(key)) continue;
    delete out[key];
  }
  return out;
}

function findFieldByKeyOrLabel(
  fields: OpsFieldDefinition[] | undefined,
  ref: string,
): OpsFieldDefinition | undefined {
  const needle = ref.trim().toLowerCase();
  if (!needle) return undefined;
  for (const field of fields ?? []) {
    if (field.key === ref || field.key?.toLowerCase() === needle) return field;
    if ((field.label ?? '').trim().toLowerCase() === needle) return field;
    const nested = findFieldByKeyOrLabel(field.fields, ref);
    if (nested) return nested;
  }
  return undefined;
}

function readSplitIfActual(
  ref: string,
  payload: Record<string, unknown>,
  formFields?: OpsFieldDefinition[],
): unknown {
  if (Object.prototype.hasOwnProperty.call(payload, ref)) return payload[ref];
  const hit = findFieldByKeyOrLabel(formFields, ref);
  if (hit && Object.prototype.hasOwnProperty.call(payload, hit.key)) return payload[hit.key];
  return payload[ref];
}

/** Hide/spawn: no `lookupSplitIf` → always. Otherwise the what-if must match. */
export function lookupSplitShouldRun(
  field: OpsFieldDefinition,
  payload: Record<string, unknown>,
  formFields?: OpsFieldDefinition[],
): boolean {
  const when = field.lookupSplitIf as OpsFieldShowIf | undefined;
  if (!when?.field) return true;
  const actual = readSplitIfActual(when.field, payload, formFields);
  const op = when.op ?? 'eq';
  // Boolean Center Cut / "Is answered / Yes": only true/Yes/Haan — not width numbers or "No".
  if (op === 'truthy') return isOpsYesLike(actual);
  if (op === 'falsy') return !isOpsYesLike(actual);
  return evaluateShowIf(when, { ...payload, [when.field]: actual });
}
