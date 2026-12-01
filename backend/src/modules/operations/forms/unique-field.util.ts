import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

export const OPS_UNIQUE_FIELD_TYPES = new Set([
  'text',
  'number',
  'integer',
  'phone',
  'select',
  'textarea',
  'date',
  'datetime',
  'lookup',
]);

export function fieldSupportsUnique(type: string | undefined): boolean {
  return !!type && OPS_UNIQUE_FIELD_TYPES.has(type);
}

export function normalizeUniqueValue(raw: unknown): string | null {
  if (raw === undefined || raw === null || raw === '') return null;
  if (Array.isArray(raw)) return null;
  if (typeof raw === 'boolean') return null;
  if (typeof raw === 'object') {
    const id = (raw as { submissionId?: unknown }).submissionId;
    if (typeof id === 'string' && id.trim()) return id.trim().toLowerCase();
    return null;
  }
  const s = String(raw).trim().toLowerCase();
  return s || null;
}

export function collectDefinedFieldKeys(
  fields: OpsFieldDefinition[] | undefined,
): Set<string> {
  const used = new Set<string>();
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.key) used.add(field.key);
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return used;
}

export function uniqueSlotKeyMatches(
  templateKey: string,
  payloadKey: string,
  definedKeys?: Set<string>,
): boolean {
  if (payloadKey === templateKey) return true;
  return uniquePayloadKeyIsSlot(templateKey, payloadKey, definedKeys);
}

export function uniquePayloadKeyIsSlot(
  templateKey: string,
  payloadKey: string,
  definedKeys?: Set<string>,
): boolean {
  if (payloadKey !== templateKey && definedKeys?.has(payloadKey)) return false;
  const prefix = `${templateKey}_`;
  if (!payloadKey.startsWith(prefix)) return false;
  return /^\d+$/.test(payloadKey.slice(prefix.length));
}

export type UniqueFieldDef = OpsFieldDefinition & { uniqueMode: 'bare' | 'slotted' };

export function collectUniqueFieldDefs(
  fields: OpsFieldDefinition[] | undefined,
): UniqueFieldDef[] {
  const out: UniqueFieldDef[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined, slotted: boolean) => {
    for (const field of list ?? []) {
      if (field.type === 'group') {
        const repeat = Boolean(field.repeatFromField || field.repeatMode === 'manual');
        walk(field.fields, slotted || repeat);
        continue;
      }
      if (field.type === 'subform') continue;
      if (field.unique && fieldSupportsUnique(field.type) && field.key) {
        out.push({ ...field, uniqueMode: slotted ? 'slotted' : 'bare' });
      }
      if (field.fields?.length) walk(field.fields, slotted);
    }
  };
  walk(fields, false);
  return out;
}

export function valuesForUniqueField(
  payload: Record<string, unknown> | null | undefined,
  templateKey: string,
  mode: 'bare' | 'slotted' | 'both' = 'both',
  definedKeys?: Set<string>,
): string[] {
  const out: string[] = [];
  for (const [key, raw] of Object.entries(payload ?? {})) {
    const isBare = key === templateKey;
    const isSlot = uniquePayloadKeyIsSlot(templateKey, key, definedKeys);
    if (mode === 'bare' && !isBare) continue;
    if (mode === 'slotted' && !isSlot) continue;
    if (mode === 'both' && !isBare && !isSlot) continue;
    const norm = normalizeUniqueValue(raw);
    if (norm) out.push(norm);
  }
  return out;
}

/** Same slip pe unique field repeat ho to pehle yahin pakdo. */
export function duplicateUniqueInPayload(
  fields: OpsFieldDefinition[] | undefined,
  payload: Record<string, unknown>,
): { label: string; value: string; type: string } | null {
  const definedKeys = collectDefinedFieldKeys(fields);
  for (const field of collectUniqueFieldDefs(fields)) {
    const seen = new Set<string>();
    for (const value of valuesForUniqueField(payload, field.key, field.uniqueMode, definedKeys)) {
      if (seen.has(value)) {
        return { label: field.label || field.key, value, type: field.type };
      }
      seen.add(value);
    }
  }
  return null;
}

export function uniqueClashAcrossPayloads(
  fields: OpsFieldDefinition[] | undefined,
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): { label: string; value: string; type: string } | null {
  const definedKeys = collectDefinedFieldKeys(fields);
  for (const field of collectUniqueFieldDefs(fields)) {
    const left = new Set(valuesForUniqueField(a, field.key, field.uniqueMode, definedKeys));
    for (const value of valuesForUniqueField(b, field.key, field.uniqueMode, definedKeys)) {
      if (left.has(value)) {
        return { label: field.label || field.key, value, type: field.type };
      }
    }
  }
  return null;
}

export function uniqueKeyRegex(templateKey: string, mode: 'bare' | 'slotted' | 'both' = 'both'): string {
  const escaped = templateKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (mode === 'bare') return `^(${escaped})$`;
  if (mode === 'slotted') return `^(${escaped}_[0-9]+)$`;
  return `^(${escaped}|${escaped}_[0-9]+)$`;
}
