import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { numericUnitAnswerKey } from './numeric-units.util.js';

const DISPLAY = new Set(['heading', 'description', 'divider']);

export function opsRepeatSlotKey(templateKey: string, index: number): string {
  if (templateKey.includes('__n__')) {
    return templateKey.replace('__n__', String(index));
  }
  if (templateKey.includes('__slot__')) {
    return templateKey.replace('__slot__', String(index));
  }
  if (templateKey.endsWith('_')) return `${templateKey}${index}`;
  return `${templateKey}_${index}`;
}

function filled(raw: unknown): boolean {
  return raw !== undefined && raw !== null && raw !== '';
}

function isRepeatGroup(field: OpsFieldDefinition): boolean {
  return (
    field.type === 'group' &&
    Boolean(field.repeatFromField || field.repeatMode === 'manual')
  );
}

function groupHasRowPayload(field: OpsFieldDefinition, payload: Record<string, unknown>): boolean {
  return Boolean(rowsFromGroupValue(payload[field.key]));
}

function asRowObject(item: unknown): Record<string, unknown> | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  return item as Record<string, unknown>;
}

function rowsFromGroupValue(raw: unknown): Record<string, unknown>[] | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        raw = JSON.parse(trimmed);
      } catch {
        return null;
      }
    } else {
      return null;
    }
  }
  if (Array.isArray(raw)) {
    const rows = raw.map(asRowObject).filter(Boolean) as Record<string, unknown>[];
    return rows.length ? rows : null;
  }
  const obj = asRowObject(raw);
  if (!obj) return null;
  if (Array.isArray(obj.rows)) {
    const rows = obj.rows.map(asRowObject).filter(Boolean) as Record<string, unknown>[];
    return rows.length ? rows : null;
  }
  if (Array.isArray(obj.items)) {
    const rows = obj.items.map(asRowObject).filter(Boolean) as Record<string, unknown>[];
    return rows.length ? rows : null;
  }
  const numeric = Object.keys(obj)
    .filter((k) => /^\d+$/.test(k))
    .sort((a, b) => Number(a) - Number(b));
  if (!numeric.length) return null;
  const rows = numeric
    .map((k) => asRowObject(obj[k]))
    .filter(Boolean) as Record<string, unknown>[];
  return rows.length ? rows : null;
}

/** Nested form rows for type=subform (array, {rows}, or stored {submissionId, payload}). */
export function extractSubformRows(raw: unknown): Record<string, unknown>[] {
  if (raw == null || raw === '') return [];
  if (Array.isArray(raw) && raw.length === 0) return [];
  if (Array.isArray(raw) && raw.every((item) => typeof item === 'string')) {
    return raw
      .map((id) => String(id).trim())
      .filter(Boolean)
      .map((submissionId) => ({ submissionId }));
  }
  const rows = rowsFromGroupValue(raw);
  if (!rows) return [];
  return rows.map((row) => {
    const inner = asRowObject(row.payload);
    if (!inner) return row;
    const submissionId =
      typeof row.submissionId === 'string' ? row.submissionId : undefined;
    return submissionId ? { ...inner, submissionId } : { ...inner };
  });
}

/**
 * The answers one row of a repeat group holds: its own questions plus their
 * follow-up questions, which are saved in the same slot (`length_2`). A nested
 * repeat group or subform keeps its own rows, so we do not walk into those.
 */
function inputChildren(field: OpsFieldDefinition): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const child of list ?? []) {
      if (!child?.key || DISPLAY.has(child.type)) continue;
      out.push(child);
      if (child.type === 'group' || child.type === 'subform') continue;
      walk(child.fields);
    }
  };
  walk(field.fields);
  return out;
}

function writeSlotUnit(
  out: Record<string, unknown>,
  child: OpsFieldDefinition,
  index: number,
  row: Record<string, unknown>,
) {
  if (child.type !== 'number' && child.type !== 'integer') return;
  const slotUnit = numericUnitAnswerKey(opsRepeatSlotKey(child.key, index));
  if (filled(out[slotUnit])) return;
  const fromSlot = numericUnitAnswerKey(opsRepeatSlotKey(child.key, index));
  const fromTemplate = numericUnitAnswerKey(child.key);
  if (filled(row[fromSlot])) {
    out[slotUnit] = row[fromSlot];
    return;
  }
  if (filled(row[fromTemplate])) {
    out[slotUnit] = row[fromTemplate];
  }
}

function writeSlot(
  out: Record<string, unknown>,
  child: OpsFieldDefinition,
  index: number,
  row: Record<string, unknown>,
) {
  const slot = opsRepeatSlotKey(child.key, index);
  if (!filled(out[slot])) {
    if (filled(row[slot])) {
      out[slot] = row[slot];
    } else if (filled(row[child.key])) {
      out[slot] = row[child.key];
    } else {
      const labelKey = child.label?.trim();
      if (labelKey && filled(row[labelKey])) {
        out[slot] = row[labelKey];
      } else {
        const want = [child.key, labelKey].filter(Boolean).map((s) => s!.toLowerCase());
        for (const [k, v] of Object.entries(row)) {
          if (want.includes(k.toLowerCase()) && filled(v)) {
            out[slot] = v;
            break;
          }
        }
      }
    }
  }
  writeSlotUnit(out, child, index, row);
}

function applyCount(
  field: OpsFieldDefinition,
  out: Record<string, unknown>,
  n: number,
) {
  if (n <= 0) return;
  if (field.repeatMode === 'manual' || !field.repeatFromField) {
    const k = `__repeat_${field.key}`;
    if (!filled(out[k])) out[k] = n;
  }
  if (field.repeatFromField && !filled(out[field.repeatFromField])) {
    out[field.repeatFromField] = n;
  } else if (field.repeatFromField) {
    const existing = Number(out[field.repeatFromField]) || 0;
    if (existing < n) out[field.repeatFromField] = n;
  }
}

function flattenRepeatGroup(
  field: OpsFieldDefinition,
  out: Record<string, unknown>,
) {
  const children = inputChildren(field);
  if (!children.length) return;
  const cap = field.repeatMax ?? 50;
  const rows = rowsFromGroupValue(out[field.key]);
  if (rows?.length) {
    const n = Math.min(rows.length, cap);
    for (let i = 1; i <= n; i++) {
      for (const child of children) {
        writeSlot(out, child, i, rows[i - 1]);
      }
    }
    applyCount(field, out, n);
    delete out[field.key];
    return;
  }

  let hasSlot = false;
  let hasTemplate = false;
  for (const child of children) {
    if (filled(out[opsRepeatSlotKey(child.key, 1)])) hasSlot = true;
    if (child.key !== opsRepeatSlotKey(child.key, 1) && filled(out[child.key])) {
      hasTemplate = true;
    }
  }
  if (hasTemplate && !hasSlot) {
    for (const child of children) {
      const slot = opsRepeatSlotKey(child.key, 1);
      if (!filled(out[slot]) && filled(out[child.key])) {
        out[slot] = out[child.key];
        if (slot !== child.key) delete out[child.key];
      }
    }
    applyCount(field, out, 1);
  }
}

/**
 * MCP / API clients often send repeat groups as arrays under the group key.
 * Validation only accepts flat slotted keys (length_1). Expand here so those
 * answers are not silently dropped.
 */
export function flattenRepeatGroupsInPayload(
  fields: OpsFieldDefinition[] | undefined,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...payload };
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'group' && (isRepeatGroup(field) || groupHasRowPayload(field, out))) {
        flattenRepeatGroup(field, out);
        continue;
      }
      if (field.type === 'subform') continue;
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

function inheritSourceForChild(
  group: OpsFieldDefinition,
  child: OpsFieldDefinition,
): string | undefined {
  if (child.inheritFromKey?.trim()) return child.inheritFromKey.trim();
  const src = group.inheritFromKey?.trim();
  if (!src) return undefined;
  if (child.key === src) return src;
  const hasNamedChild = (group.fields ?? []).some((c) => c.key === src);
  if (hasNamedChild) return undefined;
  const first = (group.fields ?? []).find(
    (c) => c?.key && (c.type === 'select' || c.type === 'text'),
  );
  if (first?.key === child.key) return src;
  return undefined;
}

function repeatCountFromPayload(field: OpsFieldDefinition, payload: Record<string, unknown>): number {
  const cap = field.repeatMax ?? 50;
  const isManual = field.repeatMode === 'manual';
  if (field.repeatFromField && !isManual) {
    return Math.min(Math.max(Number(payload[field.repeatFromField]) || 0, 0), cap);
  }
  let count = Number(payload[`__repeat_${field.key}`]) || 0;
  if (field.repeatFromField) {
    count = Math.max(count, Number(payload[field.repeatFromField]) || 0);
  }
  for (const child of field.fields ?? []) {
    for (let i = 1; i <= cap; i++) {
      const v = payload[opsRepeatSlotKey(child.key, i)];
      if (filled(v)) count = Math.max(count, i);
    }
  }
  return Math.min(Math.max(count, 0), cap);
}

/**
 * Copy parent-field values into empty slots of new repeat rows.
 * Never overwrites a slot that already has a value.
 */
export function applyGroupInheritDefaults(
  fields: OpsFieldDefinition[] | undefined,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...payload };
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'group') {
        const n = repeatCountFromPayload(field, out);
        if (n > 0) {
          for (let i = 1; i <= n; i++) {
            for (const child of inputChildren(field)) {
              const src = inheritSourceForChild(field, child);
              if (!src) continue;
              const slot = opsRepeatSlotKey(child.key, i);
              if (!filled(out[slot]) && filled(out[src])) out[slot] = out[src];
            }
          }
        }
        walk(field.fields);
        continue;
      }
      if (field.type === 'subform') continue;
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}
