import type { OpsFieldDefinition } from '@/components/operations/ops-field-types';
import { evaluateShowIf, isDisplayFieldType } from '@/components/operations/ops-field-types';
import type { TeT } from '@/i18n/task-engine';

/** The form without the answers the item card already shows (their values are still sent). */
export function withoutHidden(fields: OpsFieldDefinition[], hidden: string[] | undefined): OpsFieldDefinition[] {
  if (!hidden?.length) return fields;
  const skip = new Set(hidden);
  const walk = (list: OpsFieldDefinition[]): OpsFieldDefinition[] =>
    list
      .filter((f) => !skip.has(f.key))
      .map((f) => (f.fields?.length ? { ...f, fields: walk(f.fields) } : f));
  return walk(fields);
}

/** Field key → why it is read-only, for OpsDynamicForm's `lockedKeys`. */
export function lockedMap(locked: string[] | undefined, source: string): Record<string, string> {
  return Object.fromEntries((locked ?? []).map((k) => [k, source]));
}

/**
 * Required questions the worker still has to answer: shown ones only, not locked or
 * hidden, inside plain groups too (repeat rows and subforms are checked on send).
 */
export function requiredProgress(
  fields: OpsFieldDefinition[],
  values: Record<string, unknown>,
  skip: string[] = [],
): { filled: number; total: number } {
  const skipSet = new Set(skip);
  let filled = 0;
  let total = 0;
  const empty = (v: unknown) =>
    v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.length === 0);
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list) {
      if (isDisplayFieldType(f.type) || skipSet.has(f.key)) continue;
      if (!evaluateShowIf(f.showIf, values)) continue;
      if (f.type === 'group') {
        if (!f.repeatFromField && f.repeatMode !== 'manual') walk(f.fields ?? []);
        continue;
      }
      if (!f.required || ['formula', 'autonumber', 'rollup'].includes(f.type)) continue;
      total += 1;
      if (!empty(values[f.key])) filled += 1;
    }
  };
  walk(fields);
  return { filled, total };
}

/** "<name> form", unless the owner's name already says form. */
export function formTitle(t: TeT, name: string): string {
  const n = name.trim();
  return /\bform\s*$/i.test(n) || /फ़ॉर्म\s*$/.test(n) ? n : t('drawer.formOf', { name: n });
}
