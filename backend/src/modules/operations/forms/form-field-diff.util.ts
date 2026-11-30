import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

/** One question of a form tree (sections, sub-fields and grid columns included). */
export interface FlatField {
  key: string;
  label: string;
}

export function flattenFields(
  fields: OpsFieldDefinition[] | undefined,
): FlatField[] {
  const out: FlatField[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f?.key) out.push({ key: f.key, label: String(f.label || f.key) });
      walk(f.fields);
      walk(f.gridColumns);
    }
  };
  walk(fields);
  return out;
}

export interface FormFieldDiff {
  /** Keys that are gone: old answers under them stop showing in lists, rules and lookups. */
  removed: FlatField[];
  /** Same label, new key: old answers stay under the old key. Breaking like a remove. */
  keyChanged: { label: string; from: string; to: string }[];
  /** Same key, new label: only the text changes; safe. */
  relabeled: { key: string; from: string; to: string }[];
  breaking: boolean;
}

/** What a field edit changes, by question key. Pure; no DB. */
export function diffFormFields(
  oldFields: OpsFieldDefinition[] | undefined,
  newFields: OpsFieldDefinition[] | undefined,
): FormFieldDiff {
  const before = flattenFields(oldFields);
  const after = flattenFields(newFields);
  const afterByKey = new Map(after.map((f) => [f.key, f]));
  const beforeKeys = new Set(before.map((f) => f.key));
  const relabeled: FormFieldDiff['relabeled'] = [];
  const keyChanged: FormFieldDiff['keyChanged'] = [];
  const removed: FlatField[] = [];
  for (const f of before) {
    const now = afterByKey.get(f.key);
    if (now) {
      if (now.label !== f.label)
        relabeled.push({ key: f.key, from: f.label, to: now.label });
      continue;
    }
    const sameLabel = after.find(
      (a) => a.label === f.label && !beforeKeys.has(a.key),
    );
    if (sameLabel)
      keyChanged.push({ label: f.label, from: f.key, to: sameLabel.key });
    else removed.push(f);
  }
  return {
    removed,
    keyChanged,
    relabeled,
    breaking: removed.length > 0 || keyChanged.length > 0,
  };
}
