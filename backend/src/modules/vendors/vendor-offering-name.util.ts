/**
 * Pure helpers for vendor offerings. Industry-neutral: nothing here knows what a product is — the
 * catalog hybrid search (VendorsService) decides that.
 */

export interface NormalizedOfferingName {
  rawName: string;
  /** Lowercased, punctuation-free form — the unique key per vendor. */
  normalizedKey: string;
}

export function normalizeOfferingName(raw: string | null | undefined): NormalizedOfferingName | null {
  const rawName = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!rawName) return null;
  const normalizedKey = rawName
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  if (normalizedKey.length < 2) return null;
  return { rawName: rawName.slice(0, 200), normalizedKey };
}

/**
 * Vendors list several products in one breath ("A, B and C"; "x aur y"). One offering per item, at
 * most `max`.
 */
export function splitOfferingNames(raw: string | null | undefined, max = 10): string[] {
  const text = String(raw ?? '').trim();
  if (!text) return [];
  const parts = text
    .split(/\s*(?:,|;|\/|\||\n|\band\b|\baur\b|&)\s*/i)
    .map((p) => p.replace(/^\s*(?:-|•|\d+[.)])\s*/, '').trim())
    .filter((p) => p.length >= 2);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const key = normalizeOfferingName(p)?.normalizedKey;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(p);
    if (out.length >= max) break;
  }
  return out;
}

/** Unit spellings → one canonical token. Add here when an industry needs another unit. */
const UNIT_ALIASES: Array<[RegExp, string]> = [
  [/^(sq\.?\s*ft|sqft|square\s*feet|sft)$/i, 'sqft'],
  [/^(sq\.?\s*m|sqm|square\s*met(?:er|re)s?)$/i, 'sqm'],
  [/^(rft|running\s*feet|rfeet)$/i, 'rft'],
  [/^(ton|tonne|tons|mt)$/i, 'ton'],
  [/^(cbm|m3|cubic\s*met(?:er|re)s?)$/i, 'cbm'],
  [/^(kg|kgs|kilo|kilogram)$/i, 'kg'],
  [/^(gm|gram|grams|g)$/i, 'g'],
  [/^(l|ltr|litre|liter|litres|liters)$/i, 'litre'],
  [/^(m|mtr|metre|meter|metres|meters)$/i, 'metre'],
  [/^(ft|feet|foot)$/i, 'ft'],
  [/^(pc|pcs|piece|pieces|nos|no|unit|units|each)$/i, 'piece'],
  [/^(box|boxes|carton|cartons|ctn)$/i, 'box'],
  [/^(bag|bags|sack|sacks)$/i, 'bag'],
  [/^(set|sets|kit|kits)$/i, 'set'],
  [/^(dozen|dz)$/i, 'dozen'],
  [/^(pack|packet|packets|pkt)$/i, 'pack'],
  [/^(roll|rolls)$/i, 'roll'],
  [/^(slab|slabs|sheet|sheets|panel|panels)$/i, 'piece'],
  [/^(hour|hr|hrs|hours)$/i, 'hour'],
  [/^(day|days)$/i, 'day'],
  [/^(month|months|mo)$/i, 'month'],
];

export function normalizeRateUnit(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const hit = UNIT_ALIASES.find(([re]) => re.test(s));
  return hit ? hit[1] : s.toLowerCase().replace(/\s+/g, '').slice(0, 32);
}

/** "₹110 per sqft", "110/box", "Rs 2,500 per ton", "$18 / kg" → { rate, rateUnit, currency }. */
export function parseOfferedRate(raw: unknown): {
  rate: number | null;
  rateUnit: string | null;
  currency: string | null;
} {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { rate: raw, rateUnit: null, currency: null };
  }
  const s = String(raw ?? '').trim();
  if (!s) return { rate: null, rateUnit: null, currency: null };
  const currency = /usd|\$|dollar/i.test(s)
    ? 'USD'
    : /eur|€|euro/i.test(s)
      ? 'EUR'
      : /gbp|£|pound/i.test(s)
        ? 'GBP'
        : /aed|dirham/i.test(s)
          ? 'AED'
          : /inr|₹|rs\.?\b|rupee/i.test(s)
            ? 'INR'
            : null;
  const num = s.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  const rate = num ? Number(num[1]) : null;
  const unitMatch = s.match(/(?:per|\/|\ba\b|\beach\b)\s*([\p{L}.]+(?:\s*[\p{L}.]+)?)\s*$/iu);
  const rateUnit = unitMatch ? normalizeRateUnit(unitMatch[1]) : null;
  return { rate: rate !== null && Number.isFinite(rate) ? rate : null, rateUnit, currency };
}

/** Text the offering is embedded from — same shape idea as buildProductSearchText for products. */
export function buildOfferingEmbedText(o: {
  rawName: string;
  categoryLabel?: string | null;
  grade?: string | null;
  sizes?: string | null;
  thickness?: string | null;
  notes?: string | null;
}): string {
  return [o.rawName, o.categoryLabel, o.grade, o.sizes, o.thickness, o.notes]
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
    .join(' | ')
    .slice(0, 2000);
}

// ── Catalog-link grounding ──────────────────────────────────────────────────────────────────────

/** Universal fillers + the org vocabulary (category / colour / qualifier words) carry no identity. */
const GROUNDING_FILLERS = new Set([
  'the', 'and', 'with', 'for', 'per', 'slab', 'slabs', 'block', 'blocks', 'tile', 'tiles', 'sheet',
  'sheets', 'piece', 'pieces', 'pcs', 'nos', 'sqft', 'sqm', 'mm', 'cm', 'inch', 'thick', 'size',
]);

export function distinctiveWords(
  text: string,
  vocab?: { categoryWords: Set<string>; genericWords: Set<string> } | null,
): string[] {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter(
      (w) =>
        w.length >= 4 &&
        !/^\d+$/.test(w) &&
        !GROUNDING_FILLERS.has(w) &&
        !(vocab?.categoryWords.has(w) ?? false) &&
        !(vocab?.genericWords.has(w) ?? false),
    );
}

/**
 * A hybrid-search hit may come from trigram similarity ("tent" ~ "Ten Brown") or from words in a
 * variety's description ("kitchen", "stone"). Before treating a product as THE catalog item an
 * offering (or a customer ask) denotes, require a shared distinctive word — whole word, or a 5+ char
 * prefix so singular/plural and small spelling drift still count — that is not a category, colour,
 * qualifier or filler word for this org.
 */
export function lexicallyGrounded(
  offeringText: string,
  productText: string,
  vocab?: { categoryWords: Set<string>; genericWords: Set<string> } | null,
): boolean {
  const a = distinctiveWords(offeringText, vocab);
  const b = distinctiveWords(productText, vocab);
  if (!a.length || !b.length) return false;
  return a.some((wa) =>
    b.some((wb) => {
      if (wa === wb) return true;
      const n = Math.min(wa.length, wb.length);
      return n >= 5 && wa.slice(0, n) === wb.slice(0, n) && Math.abs(wa.length - wb.length) <= 2;
    }),
  );
}

// ── Vendor phone guard (buyer-side replies must never carry a vendor's number) ─────────────────

/** Last 10 digits of every phone-looking run in `text` (8+ digits, allowing spaces/dashes/+). */
export function phoneDigitRunsIn(text: string): string[] {
  const out = new Set<string>();
  const re = /(?:\+?\d[\d\s\-().]{6,}\d)/g;
  for (const m of String(text ?? '').matchAll(re)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 8) out.add(digits.slice(-10));
  }
  return [...out];
}

/** Normalised key for a stored vendor phone: last 10 digits. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 8 ? digits.slice(-10) : null;
}

/** The first vendor phone (as written in the text) that appears in a draft reply, or null. */
export function findVendorPhoneInText(text: string, vendorPhoneKeys: Set<string>): string | null {
  if (!vendorPhoneKeys.size) return null;
  const re = /(?:\+?\d[\d\s\-().]{6,}\d)/g;
  for (const m of String(text ?? '').matchAll(re)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 8 && vendorPhoneKeys.has(digits.slice(-10))) return m[0].trim();
  }
  return null;
}
