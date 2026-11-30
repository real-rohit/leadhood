import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { opsRepeatSlotKey } from '../utils/flatten-repeat-payload.util.js';

export const PUSH_TO_SUBFORM_SOURCE_TYPES = new Set([
  'text',
  'number',
  'integer',
  'phone',
  'boolean',
  'date',
  'datetime',
  'select',
  'textarea',
  'lookup',
]);

export function fieldSupportsPushToSubform(type: string | undefined): boolean {
  return !!type && PUSH_TO_SUBFORM_SOURCE_TYPES.has(type);
}

export interface PushToSubformLink {
  sourceKey: string;
  subformKey: string;
  childFieldKey: string;
}

function displayPushValue(raw: unknown): unknown {
  if (raw == null || raw === '') return raw;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as { value?: unknown; label?: unknown };
    if (rec.value != null && rec.value !== '') return rec.value;
    if (typeof rec.label === 'string' && rec.label.trim()) return rec.label;
  }
  return raw;
}

function findFieldByKey(
  fields: OpsFieldDefinition[] | undefined,
  key: string,
): OpsFieldDefinition | undefined {
  for (const field of fields ?? []) {
    if (field.key === key) return field;
    const inner = findFieldByKey(field.fields, key);
    if (inner) return inner;
  }
  return undefined;
}

function followUpPushPairs(
  sourceField: OpsFieldDefinition | undefined,
  childField: OpsFieldDefinition | undefined,
): Array<{ sourceKey: string; childKey: string }> {
  const srcFollows = (sourceField?.fields ?? []).filter(
    (f) => f?.key && f.type !== 'heading' && f.type !== 'description' && f.type !== 'divider',
  );
  const childFollows = (childField?.fields ?? []).filter(
    (f) => f?.key && f.type !== 'heading' && f.type !== 'description' && f.type !== 'divider',
  );
  if (!srcFollows.length || !childFollows.length) return [];
  const pairs: Array<{ sourceKey: string; childKey: string }> = [];
  const used = new Set<string>();
  for (const sf of srcFollows) {
    const byKey = childFollows.find((c) => c.key === sf.key);
    if (byKey) {
      pairs.push({ sourceKey: sf.key, childKey: byKey.key });
      used.add(byKey.key);
      continue;
    }
    const byShow = childFollows.find(
      (c) =>
        !used.has(c.key) &&
        (c.type === 'text' || c.type === 'textarea') &&
        (sf.type === 'text' || sf.type === 'textarea') &&
        String(c.showIf?.value ?? '') === String(sf.showIf?.value ?? ''),
    );
    if (byShow) {
      pairs.push({ sourceKey: sf.key, childKey: byShow.key });
      used.add(byShow.key);
    }
  }
  if (!pairs.length) {
    const sText = srcFollows.find((c) => c.type === 'text' || c.type === 'textarea');
    const cText = childFollows.find((c) => c.type === 'text' || c.type === 'textarea');
    if (sText && cText) pairs.push({ sourceKey: sText.key, childKey: cText.key });
  }
  return pairs;
}

function isEmpty(raw: unknown): boolean {
  return (
    raw === undefined ||
    raw === null ||
    raw === '' ||
    (Array.isArray(raw) && raw.length === 0)
  );
}

export function collectPushToSubform(
  fields: OpsFieldDefinition[] | undefined,
): PushToSubformLink[] {
  const out: PushToSubformLink[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'group') {
        walk(field.fields);
        continue;
      }
      const link = field.pushToSubform;
      if (
        fieldSupportsPushToSubform(field.type) &&
        field.key &&
        link?.subformKey &&
        link?.childFieldKey
      ) {
        out.push({
          sourceKey: field.key,
          subformKey: link.subformKey,
          childFieldKey: link.childFieldKey,
        });
      }
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}

/** Empty child keys pick up the parent value. Filled keys (overrides / MCP) stay. */
export function applyPushToSubformRows(
  parentFields: OpsFieldDefinition[] | undefined,
  parentPayload: Record<string, unknown>,
  subformKey: string,
  rows: Record<string, unknown>[],
): Record<string, unknown>[] {
  const links = collectPushToSubform(parentFields).filter((l) => l.subformKey === subformKey);
  if (!links.length) return rows;
  return rows.map((row) => {
    const next = { ...row };
    for (const link of links) {
      if (!isEmpty(next[link.childFieldKey])) continue;
      const src = displayPushValue(parentPayload[link.sourceKey]);
      if (isEmpty(src)) continue;
      next[link.childFieldKey] = src;
    }
    return next;
  });
}

export function applyPushToRepeatGroupSlots(
  fields: OpsFieldDefinition[] | undefined,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const links = collectPushToSubform(fields);
  if (!links.length) return payload;
  const out = { ...payload };
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const field of list ?? []) {
      if (field.type === 'group' && field.key) {
        const mine = links.filter((l) => l.subformKey === field.key);
        if (mine.length) {
          const cap = field.repeatMax ?? 50;
          let n = Number(out[`__repeat_${field.key}`]) || 0;
          if (field.repeatFromField) {
            n = Math.max(n, Number(out[field.repeatFromField]) || 0);
          }
          for (const child of field.fields ?? []) {
            for (let i = 1; i <= cap; i++) {
              const v = out[opsRepeatSlotKey(child.key, i)];
              if (!isEmpty(v)) n = Math.max(n, i);
            }
          }
          n = Math.min(Math.max(n, 0), cap);
          for (let i = 1; i <= n; i++) {
            for (const link of mine) {
              const slot = opsRepeatSlotKey(link.childFieldKey, i);
              const src = displayPushValue(out[link.sourceKey]);
              if (isEmpty(out[slot]) && !isEmpty(src)) out[slot] = src;
              const sourceField = findFieldByKey(fields, link.sourceKey);
              const childField = (field.fields ?? []).find((item) => item.key === link.childFieldKey);
              for (const pair of followUpPushPairs(sourceField, childField)) {
                const fuSlot = opsRepeatSlotKey(pair.childKey, i);
                const fuSrc = displayPushValue(out[pair.sourceKey]);
                if (isEmpty(out[fuSlot]) && !isEmpty(fuSrc)) out[fuSlot] = fuSrc;
              }
            }
          }
        }
      }
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields);
  return out;
}
