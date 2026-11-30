import type {
  OpsFieldDefinition,
  OpsFileRef,
} from '../../../core/database/schema/operations.js';

/**
 * G2.3: turn an operations form submission (e.g. "Block arrival") into what the post writer
 * may use. Internal details — what the business paid, who supplied it, vehicles, phone
 * numbers, invoices — never reach the AI, whatever the form calls them.
 */
const INTERNAL_LABEL =
  /(cost|price|rate|amount|paid|payment|purchase|margin|profit|supplier|vendor|party|vehicle|truck|lorry|driver|transporter|phone|mobile|contact|gst|invoice|bill|challan|account|bank|upi|salary|wage|labou?r|bhav|kimat|keemat|किराया|भाव|कीमत|मूल्य)/i;
const SKIP_TYPES = new Set([
  'file',
  'heading',
  'description',
  'divider',
  'assignee',
  'phone',
  'lookup',
  'subform',
  'group',
  'formula',
]);

export interface OpsUpdate {
  /** "Label: value" lines the writer may cite (internal fields left out). */
  lines: string[];
  /** Photos attached to the submission, in field order. */
  photos: OpsFileRef[];
  /** Labels left out as internal (shown to the owner, never to the AI). */
  skipped: string[];
}

function valueText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value))
    return value.map(valueText).filter(Boolean).join(', ');
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return String(value).replace(/\s+/g, ' ').trim().slice(0, 200);
}

export function opsUpdate(
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
): OpsUpdate {
  const lines: string[] = [];
  const photos: OpsFileRef[] = [];
  const skipped: string[] = [];
  for (const field of fields) {
    const value = payload[field.key];
    if (field.type === 'file') {
      for (const ref of Array.isArray(value) ? (value as OpsFileRef[]) : []) {
        if (ref?.storageKey && /^image\//i.test(ref.mimeType || ''))
          photos.push(ref);
      }
      continue;
    }
    if (SKIP_TYPES.has(field.type)) continue;
    if (INTERNAL_LABEL.test(`${field.label} ${field.key}`)) {
      if (valueText(value)) skipped.push(field.label);
      continue;
    }
    const text = valueText(value);
    if (!text) continue;
    lines.push(
      `${field.label}: ${text}${field.unit && /^[\d.]+$/.test(text) ? ` ${field.unit}` : ''}`,
    );
  }
  return { lines: lines.slice(0, 20), photos, skipped };
}

/** At most this many operations drafts per org per rolling day, so a busy yard can't flood approvals. */
export const OPS_DRAFTS_PER_DAY = 3;
/** Photos taken from one update into the post. */
export const OPS_PHOTOS_PER_POST = 4;
