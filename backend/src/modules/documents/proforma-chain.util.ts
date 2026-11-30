import type { OpsFieldDefinition } from '../../core/database/schema/operations.js';

/** Values a PI can put into a chain's start form. */
export type ChainValues = Record<
  | 'number'
  | 'buyerName'
  | 'buyerPhone'
  | 'buyerGstin'
  | 'grandTotal'
  | 'advanceAmount'
  | 'currency'
  | 'itemsSummary'
  | 'totalQty'
  | 'poRef'
  | 'leadName',
  string | number | null
>;

export const CHAIN_TOKENS: (keyof ChainValues)[] = [
  'number',
  'buyerName',
  'buyerPhone',
  'buyerGstin',
  'grandTotal',
  'advanceAmount',
  'currency',
  'itemsSummary',
  'totalQty',
  'poRef',
  'leadName',
];

const NUMERIC = new Set(['number', 'integer', 'formula']);

/** Best guess when the owner has not mapped a field (label/key words, field type). */
function guessToken(f: OpsFieldDefinition, subjectKeyField?: string | null): keyof ChainValues | null {
  const t = `${f.key} ${f.label}`.toLowerCase();
  if (subjectKeyField && f.key === subjectKeyField) return 'number';
  if (f.type === 'phone') return 'buyerPhone';
  if (!NUMERIC.has(f.type) && /\b(pi|proforma|invoice|order)\b.*\b(no|number|#)|\bpi\b/.test(t)) return 'number';
  if (/advance/.test(t) && NUMERIC.has(f.type)) return 'advanceAmount';
  if (/(amount|value|total)/.test(t) && NUMERIC.has(f.type)) return 'grandTotal';
  if (/(qty|quantity|sqft|sqm)/.test(t) && NUMERIC.has(f.type)) return 'totalQty';
  if (/gst/.test(t)) return 'buyerGstin';
  if (/\bpo\b/.test(t)) return 'poRef';
  if (/(customer|party|buyer|client|name)/.test(t) && (f.type === 'text' || f.type === 'textarea')) return 'buyerName';
  if (/(item|material|product|detail)/.test(t) && (f.type === 'text' || f.type === 'textarea')) return 'itemsSummary';
  return null;
}

/**
 * Start-form payload for a chain run, from the template's field map plus guesses. Returns the
 * required fields it could not fill so the caller can say why the chain did not start.
 */
export function buildChainPayload(
  fields: OpsFieldDefinition[],
  fieldMap: Record<string, string> | undefined,
  values: ChainValues,
  subjectKeyField?: string | null,
): { payload: Record<string, unknown>; missing: string[] } {
  const payload: Record<string, unknown> = {};
  const missing: string[] = [];
  for (const f of fields || []) {
    if (!f?.key || f.type === 'subform' || f.type === 'formula') continue;
    const mapped = fieldMap?.[f.key];
    const token = (mapped && (CHAIN_TOKENS as string[]).includes(mapped) ? mapped : guessToken(f, subjectKeyField)) as
      | keyof ChainValues
      | null;
    let v = token ? values[token] : null;
    if (v !== null && v !== undefined && v !== '') {
      if (NUMERIC.has(f.type)) v = Number(v);
      if (f.type === 'integer') v = Math.round(Number(v));
      if (f.type === 'phone') v = String(v).replace(/\D/g, '').slice(-10);
      if (f.type === 'select' && f.options?.length && !f.options.includes(String(v))) v = null;
    }
    if (v !== null && v !== undefined && v !== '' && !(typeof v === 'number' && !Number.isFinite(v))) {
      payload[f.key] = v;
    } else if (f.required) {
      missing.push(f.label || f.key);
    }
  }
  return { payload, missing };
}
