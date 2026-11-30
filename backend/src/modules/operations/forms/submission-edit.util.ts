import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';

export interface StoredSubformRow {
  submissionId: string;
  payload: Record<string, unknown>;
}

/** What saving subform rows did, so the caller can tell listeners and keep history. */
export interface SubformRowsResult {
  patch: Record<string, unknown>;
  ids: string[];
  /** Rows added by this edit (empty on a first submit). */
  created: Array<{ formId: string; submissionId: string }>;
  /** Existing rows whose answers changed. */
  changed: Array<{ formId: string; submissionId: string; previousPayload: Record<string, unknown> }>;
  /** Rows the edit took out of the list (soft-deleted). */
  removed: Array<{ formId: string; submissionId: string }>;
}

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

/** A parent's saved subform answer: [{submissionId, payload}]. */
export function storedSubformRows(raw: unknown): StoredSubformRow[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredSubformRow[] = [];
  for (const item of raw) {
    const row = asRecord(item);
    const id = typeof row?.submissionId === 'string' ? row.submissionId.trim() : '';
    if (!id) continue;
    out.push({ submissionId: id, payload: asRecord(row?.payload) ?? {} });
  }
  return out;
}

/**
 * Answers for an edited row: start from what the row holds now and take only the
 * answers the editor changed (edited vs. what the parent showed before). Without a
 * "before", the edited answers win.
 */
export function mergeEditedAnswers(
  current: Record<string, unknown>,
  before: Record<string, unknown> | undefined,
  edited: Record<string, unknown>,
): Record<string, unknown> {
  if (!before) return { ...current, ...edited };
  const out = { ...current };
  for (const key of new Set([...Object.keys(before), ...Object.keys(edited)])) {
    if (JSON.stringify(before[key] ?? null) !== JSON.stringify(edited[key] ?? null)) {
      out[key] = edited[key] ?? null;
    }
  }
  return out;
}

const LABEL_TYPES = new Set(['text', 'number', 'integer', 'select', 'lookup', 'phone']);

/** A short name for a row in an error message: its first filled plain answer. */
export function subformRowLabel(
  fields: OpsFieldDefinition[] | undefined,
  payload: Record<string, unknown>,
): string {
  for (const field of fields ?? []) {
    if (!LABEL_TYPES.has(field.type)) continue;
    const raw = payload[field.key];
    const value = asRecord(raw)?.value ?? raw;
    if ((typeof value === 'string' && value.trim()) || typeof value === 'number') {
      return `${field.label || field.key}: ${String(value).trim()}`;
    }
  }
  return 'Ye row';
}

/**
 * Stock an edited slip still has to book per item: what the slip wants now less what
 * its own "out" moves already took (edit returns are negative "out" moves; imports
 * are not the slip's use). Only items in `linked` are looked at.
 */
export function stockUseEditDiff(
  moves: Array<{ itemId: string; direction: string; qty: unknown; note?: string | null }>,
  wanted: Map<string, number>,
  linked: Iterable<string>,
): Map<string, number> {
  const taken = new Map<string, number>();
  for (const m of moves) {
    if (m.note?.startsWith('imp:')) continue;
    if (m.direction !== 'out') continue;
    const qty = Number(m.qty);
    taken.set(m.itemId, (taken.get(m.itemId) ?? 0) + (Number.isFinite(qty) ? qty : 0));
  }
  const out = new Map<string, number>();
  for (const itemId of new Set(linked)) {
    const diff = (wanted.get(itemId) ?? 0) - (taken.get(itemId) ?? 0);
    if (Math.abs(diff) >= 0.0005) out.set(itemId, diff);
  }
  return out;
}
