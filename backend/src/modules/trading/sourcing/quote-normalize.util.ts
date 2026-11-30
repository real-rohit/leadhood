/**
 * Vendor quote → numbers per deal unit (spec section 8). The AI reads the vendor's words into a raw
 * quote; this pure code turns the rate into the deal unit (sqft by default), checks it against the
 * Rate Index (±25 %) and sets the flags. An unclear unit is never guessed: the vendor gets one question.
 */

export const SQFT_PER_SQM = 10.7639;

export type QuoteFlag = 'unusual_rate' | 'unit_unclear' | 'watermark' | 'contact_in_photo' | 'low_photo_match';

export interface RawQuote {
  rate?: number | null;
  /** As the vendor wrote it: "sqft", "sq ft", "sqm", "per piece", "ton", "cbm", "slab", … */
  unit?: string | null;
  stockQty?: number | null;
  stockUnit?: string | null;
  size?: string | null;
  thicknessMm?: number | null;
  finish?: string | null;
  lotNo?: string | null;
  freightRate?: number | null;
  validDays?: number | null;
  photoFlags?: string[];
  confidence?: number | null;
}

export type CanonicalUnit = 'sqft' | 'sqm' | 'piece' | 'ton' | 'cbm' | 'rft';

/** "sq ft", "sft", "per square feet" → sqft; unknown → null. */
export function canonicalUnit(u: string | null | undefined): CanonicalUnit | null {
  const s = String(u ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  if (!s) return null;
  if (/^(per)?(sqft|sft|sqfeet|squarefeet|squarefoot|sqfoot|ft2|feet2)$/.test(s)) return 'sqft';
  if (/^(per)?(sqm|sqmt|sqmtr|sqmeter|sqmetre|squaremeter|squaremetre|m2|mtr2)$/.test(s)) return 'sqm';
  if (/^(per)?(pc|pcs|piece|pieces|nos|no|slab|slabs|tile|tiles)$/.test(s)) return 'piece';
  if (/^(per)?(ton|tons|tonne|tonnes|mt)$/.test(s)) return 'ton';
  if (/^(per)?(cbm|cubicmeter|cubicmetre|m3)$/.test(s)) return 'cbm';
  if (/^(per)?(rft|runningfeet|runningft)$/.test(s)) return 'rft';
  return null;
}

/** "600x1200" mm / "2x4 ft" / "8 x 4" → area of one piece in sqft, or null. */
export function pieceAreaSqft(size: string | null | undefined): number | null {
  const m = String(size ?? '')
    .toLowerCase()
    .match(/(\d+(?:\.\d+)?)\s*(mm|cm|m|ft|feet|'|")?\s*[x×*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|ft|feet|'|")?/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[3]);
  const unit = m[2] || m[4] || (a > 30 || b > 30 ? 'mm' : 'ft');
  const toFt: Record<string, number> = { mm: 1 / 304.8, cm: 1 / 30.48, m: 3.28084, ft: 1, feet: 1, "'": 1, '"': 1 / 12 };
  const f = toFt[unit] ?? null;
  if (!f) return null;
  const area = a * f * (b * f);
  return area > 0 ? Math.round(area * 10000) / 10000 : null;
}

export interface NormalizedRate {
  rate: number | null;
  unitUnclear: boolean;
}

/** A rate in the vendor's unit → the deal unit. Block units (ton, cbm) stay as they are. */
export function normalizeRate(rate: number | null | undefined, rawUnit: string | null | undefined, dealUnit: string, size?: string | null): NormalizedRate {
  if (rate == null || !(rate > 0)) return { rate: null, unitUnclear: false };
  const want = canonicalUnit(dealUnit) ?? 'sqft';
  const have = canonicalUnit(rawUnit);
  if (!have) return { rate: null, unitUnclear: true };
  if (have === want) return { rate: Math.round(rate * 100) / 100, unitUnclear: false };
  const round = (v: number) => Math.round(v * 100) / 100;
  if (have === 'sqm' && want === 'sqft') return { rate: round(rate / SQFT_PER_SQM), unitUnclear: false };
  if (have === 'sqft' && want === 'sqm') return { rate: round(rate * SQFT_PER_SQM), unitUnclear: false };
  if (have === 'piece' && (want === 'sqft' || want === 'sqm')) {
    const area = pieceAreaSqft(size);
    if (!area) return { rate: null, unitUnclear: true };
    const perSqft = rate / area;
    return { rate: round(want === 'sqft' ? perSqft : perSqft * SQFT_PER_SQM), unitUnclear: false };
  }
  return { rate: null, unitUnclear: true };
}

/** Outside ±deviationPct of the Rate Index median → unusual. No index → never unusual. */
export function isUnusualRate(rate: number, range: { median: number } | null | undefined, deviationPct: number): boolean {
  if (!range || !(range.median > 0)) return false;
  return Math.abs(rate - range.median) / range.median > deviationPct / 100;
}

export function quoteFlags(input: {
  rate: number | null;
  unitUnclear: boolean;
  rateRange?: { median: number } | null;
  deviationPct: number;
  photoMatchPct?: number | null;
  photoMatchMin: number;
  photoFlags?: string[];
}): QuoteFlag[] {
  const flags = new Set<QuoteFlag>();
  if (input.unitUnclear) flags.add('unit_unclear');
  if (input.rate != null && isUnusualRate(input.rate, input.rateRange, input.deviationPct)) flags.add('unusual_rate');
  if (input.photoMatchPct != null && input.photoMatchPct < input.photoMatchMin) flags.add('low_photo_match');
  for (const f of input.photoFlags ?? []) if (f === 'watermark' || f === 'contact_in_photo') flags.add(f);
  return [...flags];
}

/** The one question the vendor gets when the unit was unclear (English; the AI rewrites in the chat's language). */
export const UNIT_QUESTION_TEXT = 'Thank you. Is this rate per sqft, per sqm or per piece?';

/** No-AI fallback: "150 sqft", "₹150/sqm", "rate 150 per sq ft" → { rate, unit }. */
export function quickParseRate(text: string): { rate: number; unit: string | null } | null {
  const t = String(text ?? '');
  const withUnit = t.match(/(?:rs\.?|₹|inr)?\s*(\d{2,6}(?:\.\d+)?)\s*(?:\/-)?\s*(?:rs\.?|₹)?\s*(?:per|\/|a|ka|pr)?\s*(sq\.?\s*ft|sqft|sft|sq\.?\s*m(?:tr|eter|etre)?|sqm|m2|piece|pcs|pc|slab|ton|cbm)\b/i);
  if (withUnit) return { rate: Number(withUnit[1]), unit: withUnit[2].replace(/\s|\./g, '') };
  const bare = t.match(/^\s*(?:rs\.?|₹|rate)?\s*(\d{2,6}(?:\.\d+)?)\s*(?:\/-)?\s*(?:rs|₹|final|only|net)?\s*$/i);
  if (bare) return { rate: Number(bare[1]), unit: null };
  return null;
}

/** A vendor STOP / unsubscribe reply. */
export function isVendorStop(text: string): boolean {
  return /^\s*(stop|unsubscribe|band karo|mat bhejo|don'?t message|no more messages?)\s*[.!]*\s*$/i.test(String(text ?? ''));
}
