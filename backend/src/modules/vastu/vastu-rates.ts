/**
 * Local market rates for the Builder cost estimate: the plot's lat/lng is reverse-geocoded to city / district /
 * state, then one Gemini call with Google Search grounding looks up today's retail prices there. The answer is
 * free text (grounding cannot use JSON mode), so `parseLocalRates` pulls the JSON out and keeps only numbers inside
 * sane India ranges, in the frontend `Rates` units (builder-tools.ts). Prompt, place and parsing live here (pure).
 */

export interface RatesPlace {
  city: string;
  district: string | null;
  state: string;
  country: string | null;
}

/** Fields of the frontend `Rates` this lookup can fill, in its units. */
export interface LocalRates {
  /** ₹ per brick. */ brick?: number;
  /** ₹ per 50 kg bag. */ cement?: number;
  /** ₹ per m³. */ sand?: number;
  /** ₹ per m³ (20 mm). */ aggregate?: number;
  /** ₹ per kg (TMT Fe500). */ steel?: number;
  /** ₹ per sq ft applied (cement plaster, material + labour). */ plaster?: number;
  /** ₹ per sq ft applied (putty + emulsion). */ paint?: number;
  /** ₹ per sq ft built-up (civil labour). */ labour?: number;
}

export interface LocalRatesParsed {
  rates: LocalRates;
  /** Shown only (no `Rates` field): vitrified tile ₹/sq ft, FR wire 1.5 sq mm ₹ per 90 m coil. */
  extras: { tile?: number; wire?: number };
  perSqft: { basic: number | null; standard: number | null; premium: number | null };
  /** Brand the cement price is for, when named. */
  cementBrand: string | null;
}

/** 1 brass = 100 cu ft = 2.83 m³; loose sand / aggregate ≈ 1.6 t per m³. */
export const M3_PER_BRASS = 2.83;
export const TON_PER_M3 = 1.6;

/** Accepted ranges (₹, in the units above); anything outside is dropped so the default stays. */
export const RATE_RANGES: Record<keyof LocalRates | 'tile' | 'wire' | 'turnkey', [number, number]> = {
  brick: [4, 20],
  cement: [250, 700],
  sand: [600, 6000],
  aggregate: [600, 5000],
  steel: [45, 110],
  plaster: [12, 90],
  paint: [8, 80],
  labour: [150, 900],
  tile: [25, 300],
  wire: [900, 4000],
  turnkey: [900, 9000],
};

/** Google Geocoding results → city / district / state (India-style admin levels). Null when no state. */
export function placeFromGeocode(results: unknown): RatesPlace | null {
  const list = Array.isArray(results) ? (results as Array<{ address_components?: unknown }>) : [];
  const find = (type: string): string | null => {
    for (const r of list) {
      const comps = Array.isArray(r?.address_components) ? (r.address_components as Array<{ long_name?: unknown; types?: unknown }>) : [];
      const c = comps.find((x) => Array.isArray(x?.types) && (x.types as unknown[]).includes(type) && typeof x.long_name === 'string');
      if (c) return String(c.long_name).trim().slice(0, 80);
    }
    return null;
  };
  const state = find('administrative_area_level_1');
  if (!state) return null;
  const district = find('administrative_area_level_2') || find('administrative_area_level_3');
  const city = find('locality') || find('administrative_area_level_3') || district || state;
  return { city, district, state, country: find('country') };
}

export const ratesCacheKey = (p: RatesPlace) =>
  `vastu:rates:v1:${[p.country, p.state, p.district, p.city].map((s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')).join(':')}`;

export const localRatesPrompt = (p: RatesPlace, today: string) => {
  const where = [p.city, p.district && p.district !== p.city ? `${p.district} district` : null, p.state, p.country || 'India'].filter(Boolean).join(', ');
  return (
    `Search the web for current (${today}) retail building material and construction prices in ${where}. ` +
    'Prefer prices from local dealers, news or price lists of the last 3 months for this city; if a city price is not ' +
    'found use the nearest big city in the same state. Give one typical number per item (no ranges), in Indian rupees, ' +
    'in EXACTLY these units:\n' +
    '- cement: OPC/PPC 50 kg bag, ₹ per bag; cement_brand: the common brand you priced\n' +
    '- steel: TMT Fe500 bars, ₹ per kg\n' +
    '- sand: river sand or M-sand, ₹ per cubic metre (if sold per brass divide by 2.83; per ton multiply by 1.6)\n' +
    '- aggregate: 20 mm crushed stone, ₹ per cubic metre (same conversions)\n' +
    '- brick: red clay or fly-ash brick, ₹ per brick\n' +
    '- labour: civil labour contract (mason + helper) for a house, ₹ per sq ft of built-up area\n' +
    '- plaster: cement plaster, material + labour, ₹ per sq ft of wall\n' +
    '- paint: wall putty + primer + 2 coats emulsion applied, ₹ per sq ft of wall\n' +
    '- tile: mid-range vitrified floor tile, ₹ per sq ft (material only)\n' +
    '- wire: FR copper house wire 1.5 sq mm, ₹ per 90 m coil\n' +
    '- turnkey_basic, turnkey_standard, turnkey_premium: complete house construction cost by local builders, ₹ per sq ft built-up\n' +
    'Reply with ONLY one JSON object with these keys (numbers, or null when unknown), no other text:\n' +
    '{"cement":0,"cement_brand":"","steel":0,"sand":0,"aggregate":0,"brick":0,"labour":0,"plaster":0,"paint":0,"tile":0,"wire":0,' +
    '"turnkey_basic":0,"turnkey_standard":0,"turnkey_premium":0}'
  );
};

/** "₹ 1,250", "380-420" (→ midpoint), 395 → number; anything else → null. */
export function rateNumber(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string') return null;
  const nums = v.replace(/,/g, '').match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length > 2) return null;
  const n = nums.map(Number);
  return n.length === 2 ? (n[0] + n[1]) / 2 : n[0];
}

/** The JSON object inside Gemini's text (code fences, prose around it). Null when there is none. */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const o = JSON.parse(s.slice(a, b + 1));
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Gemini's text → rates in `Rates` units, each one range-checked (outside → left out). Null when no JSON. */
export function parseLocalRates(text: string): LocalRatesParsed | null {
  const o = extractJsonObject(text);
  if (!o) return null;
  const ok = (v: unknown, key: keyof typeof RATE_RANGES): number | null => {
    const n = rateNumber(v);
    const [lo, hi] = RATE_RANGES[key];
    return n != null && n >= lo && n <= hi ? Math.round(n * 100) / 100 : null;
  };
  // Per-brass / per-ton answers some models give despite the prompt.
  const perM3 = (k: 'sand' | 'aggregate') =>
    ok(o[k], k) ?? ok((rateNumber(o[`${k}_per_brass`]) ?? NaN) / M3_PER_BRASS, k) ?? ok((rateNumber(o[`${k}_per_ton`]) ?? NaN) * TON_PER_M3, k);
  const rates: LocalRates = {};
  const put = (k: keyof LocalRates, v: number | null) => { if (v != null) rates[k] = v; };
  for (const k of ['brick', 'cement', 'steel', 'labour', 'plaster', 'paint'] as const) put(k, ok(o[k], k));
  put('sand', perM3('sand'));
  put('aggregate', perM3('aggregate'));
  const extras: LocalRatesParsed['extras'] = {};
  const tile = ok(o.tile, 'tile'), wire = ok(o.wire, 'wire');
  if (tile != null) extras.tile = tile;
  if (wire != null) extras.wire = wire;
  const t = (k: string) => { const n = ok(o[k], 'turnkey'); return n == null ? null : Math.round(n); };
  const perSqft = { basic: t('turnkey_basic'), standard: t('turnkey_standard'), premium: t('turnkey_premium') };
  const brand = typeof o.cement_brand === 'string' ? o.cement_brand.trim().slice(0, 40) : '';
  return { rates, extras, perSqft, cementBrand: brand || null };
}
