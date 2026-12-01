import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { answerText } from '../../operations/forms/item-progress.util.js';

export interface SlipChange {
  key: string;
  label: string;
  from: string;
  to: string;
}

export interface SlipEdit {
  at: Date;
  byUserId: string | null;
  changes: SlipChange[];
}

/** Every question label by key (follow-ups and group children too). */
export function fieldLabels(fields: OpsFieldDefinition[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f.key) out.set(f.key, (f.label || f.key).trim());
      walk(f.fields as OpsFieldDefinition[] | undefined);
    }
  };
  walk(fields);
  return out;
}

/** "Length (2)" for a repeat-row key length_2; the key itself when nothing matches. */
export function labelForKey(key: string, labels: Map<string, string>): string {
  const direct = labels.get(key);
  if (direct) return direct;
  const m = /^(.*)_(\d+)$/.exec(key);
  if (m && labels.has(m[1])) return `${labels.get(m[1])} (${m[2]})`;
  return key;
}

/**
 * Who changed which answer from what to what, oldest edit first. `versions` are the
 * saved earlier answers (oldest first); each was replaced by the next one, the last by
 * the slip's current answers.
 */
export function slipEdits(
  versions: { payload: Record<string, unknown>; replacedBy: string | null; replacedAt: Date }[],
  current: Record<string, unknown>,
  labels: Map<string, string>,
): SlipEdit[] {
  const out: SlipEdit[] = [];
  for (let i = 0; i < versions.length; i++) {
    const before = versions[i].payload ?? {};
    const after = i + 1 < versions.length ? versions[i + 1].payload ?? {} : current ?? {};
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (k) => !k.startsWith('__'),
    );
    const changes: SlipChange[] = [];
    for (const key of keys) {
      const from = answerText(before[key]);
      const to = answerText(after[key]);
      if (from === to) continue;
      changes.push({ key, label: labelForKey(key, labels), from, to });
    }
    if (changes.length)
      out.push({ at: versions[i].replacedAt, byUserId: versions[i].replacedBy, changes });
  }
  return out;
}
