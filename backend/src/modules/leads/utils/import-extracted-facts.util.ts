import {
  buildHumanConfirmedFactsPatch,
  HUMAN_CONFIRMED_FACTS_KEY,
} from './human-confirmed-facts.util.js';

export type ImportCustomerSegment =
  | 'unclassified'
  | 'Home buyer'
  | 'Builder / Project client'
  | 'Marble Dealer / Reseller'
  | 'Export (Indian)';

export interface ImportFactInput {
  name?: string | null;
  city?: string | null;
  state?: string | null;
  product?: string | null;
  leadType?: string | null;
  businessType?: string | null;
}

const EMPTY_VALUES = new Set([
  '',
  '-',
  'na',
  'n/a',
  'n.a.',
  'null',
  'undefined',
  'none',
  'nil',
  'default',
  'pata nahi',
  'pata nhi',
  'pata ni',
]);

export function cleanImportText(
  raw: string | null | undefined,
): string | null {
  if (raw == null) return null;
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return null;
  if (EMPTY_VALUES.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

export function mapLeadTypeToCustomerSegment(
  leadType: string | null,
): ImportCustomerSegment {
  if (!leadType) return 'unclassified';
  const key = leadType.toLowerCase();
  if (key.includes('personal')) return 'Home buyer';
  if (key.includes('builder') || key === 'project') {
    return 'Builder / Project client';
  }
  if (
    key.includes('dukandar') ||
    key.includes('local marker') ||
    key.includes('dealer') ||
    key.includes('reseller')
  ) {
    return 'Marble Dealer / Reseller';
  }
  if (key.includes('export') || key.includes('import')) {
    return 'Export (Indian)';
  }
  return 'unclassified';
}

function foldLocation(city: string | null, state: string | null): string | null {
  if (city && state) return `${city}, ${state}`;
  return city || state;
}

/**
 * Canonical extractedData for CSV/customer import.
 * Confirmed keys are locked so later AI extraction cannot overwrite them.
 */
export function buildImportExtractedData(
  input: ImportFactInput,
): Record<string, unknown> | null {
  const name = cleanImportText(input.name);
  const city = cleanImportText(input.city);
  const state = cleanImportText(input.state);
  const product = cleanImportText(input.product);
  const leadType = cleanImportText(input.leadType);
  const businessType = cleanImportText(input.businessType);
  const location = foldLocation(city, state);

  if (!name && !city && !state && !product && !leadType && !businessType) {
    return null;
  }

  const patch = buildHumanConfirmedFactsPatch(
    {},
    {
      ...(name ? { contact_name: name } : {}),
      ...(location ? { location } : {}),
    },
  );

  const confirmed = new Set(
    Array.isArray(patch[HUMAN_CONFIRMED_FACTS_KEY])
      ? (patch[HUMAN_CONFIRMED_FACTS_KEY] as string[])
      : [],
  );

  const extracted: Record<string, unknown> = { ...patch };

  if (city) {
    extracted.city = city;
    confirmed.add('city');
  }
  if (state) {
    extracted.state = state;
    confirmed.add('state');
  }
  if (product) {
    extracted.productTypeInterest = product;
    confirmed.add('productTypeInterest');
  }
  if (leadType) {
    const segment = mapLeadTypeToCustomerSegment(leadType);
    extracted.customerSegment = segment;
    confirmed.add('customerSegment');
  }
  if (businessType) {
    extracted.business_type = businessType;
    confirmed.add('business_type');
  }

  extracted[HUMAN_CONFIRMED_FACTS_KEY] = Array.from(confirmed);
  return extracted;
}

const MAX_UNMAPPED_KEYS = 40;
const MAX_UNMAPPED_KEY_LEN = 80;
const MAX_UNMAPPED_VAL_LEN = 2000;

/**
 * Leftover CSV columns (GST, Source, notes, …) live under extractedData.unmapped
 * so they never overwrite canonical facts.
 */
export function mergeUnmappedImportFields(
  extracted: Record<string, unknown> | null,
  extraFields: Record<string, unknown> | null | undefined,
): Record<string, unknown> | null {
  if (!extraFields || typeof extraFields !== 'object' || Array.isArray(extraFields)) {
    return extracted;
  }

  const unmapped: Record<string, string> = {};
  for (const [rawKey, rawVal] of Object.entries(extraFields)) {
    if (Object.keys(unmapped).length >= MAX_UNMAPPED_KEYS) break;
    const key = cleanImportText(String(rawKey))?.slice(0, MAX_UNMAPPED_KEY_LEN);
    if (!key) continue;
    if (rawVal == null) continue;
    const val = cleanImportText(String(rawVal))?.slice(0, MAX_UNMAPPED_VAL_LEN);
    if (!val) continue;
    unmapped[key] = val;
  }

  if (Object.keys(unmapped).length === 0) return extracted;

  const next: Record<string, unknown> = { ...(extracted || {}) };
  next.unmapped = unmapped;
  const confirmed = new Set(
    Array.isArray(next[HUMAN_CONFIRMED_FACTS_KEY])
      ? (next[HUMAN_CONFIRMED_FACTS_KEY] as string[])
      : [],
  );
  confirmed.add('unmapped');
  next[HUMAN_CONFIRMED_FACTS_KEY] = Array.from(confirmed);
  return next;
}
