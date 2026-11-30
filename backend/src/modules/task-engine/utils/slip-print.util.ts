import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import { answerText } from './work-history.util.js';

/**
 * A slip as a printer-neutral list of lines. The app draws it as one picture for a
 * pocket Bluetooth printer (58 / 80 mm), so any language, a logo and a QR print the
 * same. Labels are the form's own words; values are what people typed (never translated).
 */
export type SlipPrintLine =
  | { t: 'title'; text: string }
  | { t: 'text'; text: string; align?: 'left' | 'center' }
  | { t: 'small'; text: string; align?: 'left' | 'center' }
  | { t: 'rule' }
  | { t: 'kv'; label: string; value: string }
  | { t: 'rows'; label: string; rows: string[] }
  | { t: 'qr'; data: string };

export interface SlipPrintDoc {
  /** Short slip number printed at the bottom (first 6 of the id). */
  slipNo: string;
  lines: SlipPrintLine[];
}

/** Answers that never print: layout, files, people pickers. */
const NO_PRINT = new Set(['heading', 'description', 'divider', 'file', 'assignee']);

function cellText(raw: unknown): string {
  if (raw == null) return '';
  if (typeof raw === 'boolean') return raw ? '✓' : '✗';
  if (Array.isArray(raw)) return raw.map(cellText).filter(Boolean).join(', ');
  if (typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    for (const k of ['label', 'value', 'name']) {
      if (typeof r[k] === 'string' || typeof r[k] === 'number') return String(r[k]).trim();
    }
    return '';
  }
  return String(raw).trim();
}

/** One repeat-group / subform row as "Label value, Label value". */
function rowText(row: unknown, fields: OpsFieldDefinition[] | undefined): string {
  if (!row || typeof row !== 'object') return cellText(row);
  const r = row as Record<string, unknown>;
  const known = (fields ?? []).filter((f) => f.key && !NO_PRINT.has(f.type));
  if (known.length) {
    return known
      .map((f) => {
        const v = answerText(r, f.key);
        return v ? `${(f.label || f.key).trim()} ${v}` : '';
      })
      .filter(Boolean)
      .join(', ');
  }
  return Object.entries(r)
    .filter(([k]) => !k.startsWith('_') && !k.endsWith('__unit'))
    .map(([, v]) => cellText(v))
    .filter(Boolean)
    .join(' · ');
}

/**
 * The answer lines of one slip, in form order. `pickedKeys` (owner's chosen
 * questions) limits them; empty = every filled answer.
 */
export function slipAnswerLines(
  fields: OpsFieldDefinition[] | null | undefined,
  payload: Record<string, unknown>,
  pickedKeys?: string[] | null,
): SlipPrintLine[] {
  const only = pickedKeys?.length ? new Set(pickedKeys) : null;
  const out: SlipPrintLine[] = [];
  const walk = (list: OpsFieldDefinition[]) => {
    for (const f of list) {
      if (!f?.key || NO_PRINT.has(f.type)) continue;
      const raw = payload[f.key];
      if (f.type === 'group') {
        // A repeating group keeps its rows under its own key; a layout group's
        // questions sit at the top level.
        if (Array.isArray(raw)) {
          if (only && !only.has(f.key)) continue;
          const rows = raw.map((r) => rowText(r, f.fields)).filter(Boolean);
          if (rows.length) out.push({ t: 'rows', label: (f.label || f.key).trim(), rows });
        } else if (Array.isArray(f.fields)) {
          walk(f.fields);
        }
        continue;
      }
      if (only && !only.has(f.key)) continue;
      if (f.type === 'subform') {
        if (!Array.isArray(raw)) continue;
        const rows = raw.map((r) => rowText(r, undefined)).filter(Boolean);
        if (rows.length) out.push({ t: 'rows', label: (f.label || f.key).trim(), rows });
        continue;
      }
      if (f.type === 'grid') {
        const rows: string[] = [];
        for (const gr of f.gridRows ?? []) {
          const bits = (f.gridColumns ?? [])
            .map((c) => {
              const v = answerText(payload, `${f.key}__${gr.key}__${c.key}`);
              return v ? `${(c.label || c.key).trim()} ${v}` : '';
            })
            .filter(Boolean);
          if (bits.length) rows.push(`${(gr.label || gr.key).trim()}: ${bits.join(', ')}`);
        }
        if (rows.length) out.push({ t: 'rows', label: (f.label || f.key).trim(), rows });
        continue;
      }
      const value = answerText(payload, f.key);
      if (value) out.push({ t: 'kv', label: (f.label || f.key).trim(), value });
    }
  };
  walk(fields ?? []);
  return out;
}

export interface SlipPrintContext {
  id: string;
  businessName?: string | null;
  headerLine?: string | null;
  footerLine?: string | null;
  /** Big line under the header: the step or form name. */
  heading: string;
  /** Item / block / order the slip is about, with the chain's word for it. */
  item?: { label: string; value: string } | null;
  /** Extra label/value lines before the answers (step, due …). */
  extra?: { label: string; value: string }[];
  answers: SlipPrintLine[];
  /** "Ravi · 20 Nov 14:05". */
  byLine?: string | null;
  qr?: string | null;
}

/** Puts header, item, answers, who/when and QR together. */
export function buildSlipPrintDoc(c: SlipPrintContext): SlipPrintDoc {
  const slipNo = c.id.replace(/-/g, '').slice(0, 6).toUpperCase();
  const lines: SlipPrintLine[] = [];
  const name = c.businessName?.trim();
  if (name) lines.push({ t: 'title', text: name });
  const header = c.headerLine?.trim();
  if (header) lines.push({ t: 'small', text: header, align: 'center' });
  if (lines.length) lines.push({ t: 'rule' });
  lines.push({ t: 'text', text: c.heading.trim() || '-', align: 'center' });
  if (c.item?.value) lines.push({ t: 'kv', label: c.item.label, value: c.item.value });
  for (const e of c.extra ?? []) if (e.value) lines.push({ t: 'kv', label: e.label, value: e.value });
  lines.push({ t: 'rule' });
  lines.push(...c.answers);
  if (c.answers.length) lines.push({ t: 'rule' });
  lines.push({ t: 'small', text: [c.byLine?.trim(), `#${slipNo}`].filter(Boolean).join(' · '), align: 'center' });
  if (c.qr) lines.push({ t: 'qr', data: c.qr });
  const footer = c.footerLine?.trim();
  if (footer) lines.push({ t: 'small', text: footer, align: 'center' });
  return { slipNo, lines };
}

/** The same slip as plain text (MCP, share), wrapped for a narrow printer. */
export function slipPrintText(doc: SlipPrintDoc): string {
  const out: string[] = [];
  for (const l of doc.lines) {
    if (l.t === 'rule') out.push('--------------------------------');
    else if (l.t === 'kv') out.push(`${l.label}: ${l.value}`);
    else if (l.t === 'rows') {
      out.push(`${l.label}:`);
      l.rows.forEach((r, i) => out.push(`  ${i + 1}. ${r}`));
    } else if (l.t === 'qr') out.push(l.data);
    else out.push(l.text);
  }
  return out.join('\n');
}
