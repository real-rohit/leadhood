import { textOf } from '../../../shared/utils/text-of.util.js';

/** One answer as CSV text. A lookup answer is saved as { value, ... }: show only the value. */
export function formatExportValue(raw: unknown): string {
  if (raw == null) return '';
  if (Array.isArray(raw)) return raw.map(formatExportValue).join('; ');
  if (typeof raw === 'object') {
    const value = (raw as { value?: unknown }).value;
    if (value != null && typeof value !== 'object') return textOf(value);
    try {
      return JSON.stringify(raw);
    } catch {
      return textOf(raw);
    }
  }
  return textOf(raw);
}

/**
 * The CSV cell for one question. Answers inside a repeat group are saved per row
 * as `<key>_1`, `<key>_2`: they are joined with "; ", and a blank row stays in
 * its place so the group's columns still line up.
 */
export function exportCellValue(
  payload: Record<string, unknown>,
  leaf: { key: string; slotted?: boolean },
): string {
  if (!leaf.slotted) return formatExportValue(payload[leaf.key]);
  const prefix = `${leaf.key}_`;
  let lastRow = 0;
  for (const key of Object.keys(payload)) {
    if (!key.startsWith(prefix)) continue;
    const suffix = key.slice(prefix.length);
    if (/^\d+$/.test(suffix)) lastRow = Math.max(lastRow, Number(suffix));
  }
  if (lastRow === 0) return formatExportValue(payload[leaf.key]);
  const cells: string[] = [];
  for (let row = 1; row <= lastRow; row += 1) {
    cells.push(formatExportValue(payload[`${prefix}${row}`]));
  }
  return cells.join('; ');
}

/**
 * Questions that share a label (e.g. two "Block / Lot No" questions where only one
 * shows per entry) become one CSV column; the cell takes the first answer that is filled.
 */
export function mergeSameLabelColumns(
  columns: { key: string; label: string }[],
): { keys: string[]; label: string }[] {
  const merged: { keys: string[]; label: string }[] = [];
  const byLabel = new Map<string, { keys: string[]; label: string }>();
  for (const column of columns) {
    const existing = byLabel.get(column.label);
    if (existing) {
      existing.keys.push(column.key);
      continue;
    }
    const entry = { keys: [column.key], label: column.label };
    byLabel.set(column.label, entry);
    merged.push(entry);
  }
  return merged;
}

/** The first filled answer among the keys of a merged column. */
export function firstFilledExportValue(
  payload: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const text = formatExportValue(payload[key]);
    if (text.trim()) return text;
  }
  return '';
}
