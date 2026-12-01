import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

/**
 * Appends submitted select values that are not already in the option list.
 * Case-insensitive match skips duplicates. Does not remove existing options.
 * Returns a new tree when something was added.
 */
export function appendSelectOptions(
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
): { fields: OpsFieldDefinition[]; changed: boolean } {
  let changed = false;

  const definedKeys = new Set<string>();
  const walk = (list: OpsFieldDefinition[]) => {
    for (const field of list ?? []) {
      if (field.key) definedKeys.add(field.key);
      if (field.fields?.length) walk(field.fields);
    }
  };
  walk(fields ?? []);

  const valuesForKey = (key: string): string[] => {
    const out: string[] = [];
    const push = (raw: unknown) => {
      if (typeof raw !== 'string') return;
      const value = raw.trim();
      if (value) out.push(value);
    };
    push(payload[key]);
    const prefix = `${key}_`;
    for (const [k, v] of Object.entries(payload)) {
      if (!k.startsWith(prefix)) continue;
      if (!/^\d+$/.test(k.slice(prefix.length))) continue;
      if (definedKeys.has(k)) continue;
      push(v);
    }
    return out;
  };

  const cloneList = (list: OpsFieldDefinition[]): OpsFieldDefinition[] =>
    list.map((field) => {
      const next: OpsFieldDefinition = {
        ...field,
        options: field.options ? [...field.options] : field.options,
        fields: field.fields?.length ? cloneList(field.fields) : field.fields,
      };
      if (next.type !== 'select' || !next.allowAddOption || !next.key) return next;
      const options = next.options ?? [];
      for (const value of valuesForKey(next.key)) {
        const exists = options.some((opt) => opt.trim().toLowerCase() === value.toLowerCase());
        if (exists) continue;
        changed = true;
        options.push(value);
        next.options = options;
      }
      return next;
    });

  return { fields: cloneList(fields ?? []), changed };
}
