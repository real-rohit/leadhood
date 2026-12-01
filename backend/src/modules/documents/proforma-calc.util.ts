import type {
  ApprovalRules,
  DocumentTemplateConfig,
  PackingConfig,
  PackingRow,
  PackingTotals,
  ProformaData,
  ProformaItem,
  ProformaTotals,
  TaxLine,
} from './document.types.js';

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** Indian financial year label (Apr–Mar), e.g. 2026-10-29 → "26-27". */
export function financialYear(d: Date): string {
  const y = d.getUTCFullYear();
  const start = d.getUTCMonth() >= 3 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}

/** Counter period for a pattern: FY when it uses {FY}, calendar year for {YYYY}/{YY}, else "all". */
export function numberPeriod(pattern: string, d: Date): string {
  if (/\{FY\}/.test(pattern)) return `FY${financialYear(d)}`;
  if (/\{(YYYY|YY)\}/.test(pattern)) return String(d.getUTCFullYear());
  return 'all';
}

/** "SRS/PI/{FY}/{SEQ:4}" + 96 → "SRS/PI/26-27/0096". */
export function formatDocumentNumber(pattern: string, seq: number, d: Date, firmCode = ''): string {
  const p = pattern?.trim() || 'PI/{FY}/{SEQ:4}';
  return p
    .replace(/\{FIRM\}/g, firmCode)
    .replace(/\{FY\}/g, financialYear(d))
    .replace(/\{YYYY\}/g, String(d.getUTCFullYear()))
    .replace(/\{YY\}/g, String(d.getUTCFullYear()).slice(2))
    .replace(/\{MM\}/g, String(d.getUTCMonth() + 1).padStart(2, '0'))
    .replace(/\{SEQ(?::(\d+))?\}/g, (_m, w) => String(seq).padStart(Number(w || 1), '0'));
}

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** GSTIN format + check digit (offline). The first 2 digits are the state code. */
export function validateGstin(raw: string | null | undefined): {
  valid: boolean;
  stateCode: string | null;
  reason?: string;
} {
  const g = String(raw || '').trim().toUpperCase();
  if (!g) return { valid: false, stateCode: null, reason: 'empty' };
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) {
    return { valid: false, stateCode: null, reason: 'format' };
  }
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const prod = GSTIN_CHARS.indexOf(g[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  const check = GSTIN_CHARS[(36 - (sum % 36)) % 36];
  if (check !== g[14]) return { valid: false, stateCode: g.slice(0, 2), reason: 'checksum' };
  return { valid: true, stateCode: g.slice(0, 2) };
}

/** GST state codes → names, for "Place of supply: Haryana (06)". */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
  '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu',
  '34': 'Puducherry', '35': 'Andaman and Nicobar Islands', '36': 'Telangana',
  '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

export function stateLabel(code?: string | null): string {
  const c = String(code || '').padStart(2, '0');
  return GST_STATES[c] ? `${GST_STATES[c]} (${c})` : code ? `(${code})` : '';
}

export function lineAmounts(item: ProformaItem) {
  const gross = round2(num(item.qty) * num(item.rate));
  const discount = round2((gross * Math.min(Math.max(num(item.discountPct), 0), 100)) / 100);
  return { gross, discount, net: round2(gross - discount) };
}

/** Same-state supply under India GST → CGST + SGST; otherwise IGST. */
export function isIntraState(sellerState?: string | null, placeOfSupply?: string | null) {
  const a = String(sellerState || '').trim().padStart(2, '0');
  const b = String(placeOfSupply || '').trim().padStart(2, '0');
  return !!sellerState && !!placeOfSupply && a === b;
}

const fmtRate = (r: number) => `${Number.isInteger(r) ? r : round2(r)}%`;

export function computeProformaTotals(
  data: ProformaData,
  config: Pick<DocumentTemplateConfig, 'taxMode' | 'currency' | 'defaults'>,
  sellerStateCode?: string | null,
): ProformaTotals {
  const defaultRate = num(config.defaults?.taxRatePct);
  const taxes = config.taxMode !== 'none' && config.taxMode !== 'export_lut';
  const lines = (data.items || []).map((item) => {
    const a = lineAmounts(item);
    const rate =
      item.taxRatePct === null || item.taxRatePct === undefined || item.taxRatePct === ('' as any)
        ? defaultRate
        : num(item.taxRatePct);
    return { id: item.id, ...a, taxRatePct: taxes ? rate : 0 };
  });

  const itemsSubtotal = round2(lines.reduce((s, l) => s + l.gross, 0));
  const discountTotal = round2(lines.reduce((s, l) => s + l.discount, 0));
  const charges = data.charges || [];
  const chargesTotal = round2(charges.reduce((s, c) => s + num(c.amount), 0));

  // Taxable charges (freight, loading) follow the principal supply: the rate of the biggest line.
  const principal = [...lines].sort((a, b) => b.net - a.net)[0];
  const chargeRate = principal ? principal.taxRatePct : taxes ? defaultRate : 0;

  const base = new Map<number, number>();
  for (const l of lines) base.set(l.taxRatePct, round2((base.get(l.taxRatePct) || 0) + l.net));
  for (const c of charges) {
    if (!c.taxable) continue;
    base.set(chargeRate, round2((base.get(chargeRate) || 0) + num(c.amount)));
  }
  const taxableValue = round2(
    lines.reduce((s, l) => s + l.net, 0) +
      charges.filter((c) => c.taxable).reduce((s, c) => s + num(c.amount), 0),
  );

  const taxLines: TaxLine[] = [];
  const rates = [...base.keys()].filter((r) => r > 0).sort((a, b) => a - b);
  if (config.taxMode === 'india_gst') {
    const intra = isIntraState(sellerStateCode, data.placeOfSupplyStateCode);
    for (const r of rates) {
      const b = base.get(r) || 0;
      if (intra) {
        const half = round2((b * r) / 200);
        taxLines.push({ label: `CGST @ ${fmtRate(r / 2)}`, ratePct: r / 2, amount: half });
        taxLines.push({ label: `SGST @ ${fmtRate(r / 2)}`, ratePct: r / 2, amount: half });
      } else {
        taxLines.push({ label: `IGST @ ${fmtRate(r)}`, ratePct: r, amount: round2((b * r) / 100) });
      }
    }
  } else if (config.taxMode === 'export_igst') {
    for (const r of rates) {
      taxLines.push({ label: `IGST @ ${fmtRate(r)}`, ratePct: r, amount: round2(((base.get(r) || 0) * r) / 100) });
    }
  } else if (config.taxMode === 'simple') {
    for (const r of rates) {
      taxLines.push({ label: `Tax @ ${fmtRate(r)}`, ratePct: r, amount: round2(((base.get(r) || 0) * r) / 100) });
    }
  }
  const taxTotal = round2(taxLines.reduce((s, t) => s + t.amount, 0));
  const nonTaxableCharges = round2(
    charges.filter((c) => !c.taxable).reduce((s, c) => s + num(c.amount), 0),
  );
  const beforeRound = round2(taxableValue + nonTaxableCharges + taxTotal);
  const grandTotal = config.defaults?.roundTotal ? Math.round(beforeRound) : beforeRound;
  const roundOff = round2(grandTotal - beforeRound);
  const totalQty = round2((data.items || []).reduce((s, i) => s + num(i.qty), 0));

  return {
    itemsSubtotal,
    discountTotal,
    chargesTotal,
    taxableValue,
    taxLines,
    taxTotal,
    roundOff,
    grandTotal,
    totalQty,
    amountInWords: amountInWords(grandTotal, config.currency),
    toleranceNote: toleranceNote(data, config.currency, grandTotal, taxTotal > 0),
    lines,
  };
}

export function formatMoney(amount: number, currency: string): string {
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  const n = num(amount).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sym: Record<string, string> = { INR: '₹', USD: 'USD ', EUR: 'EUR ', GBP: 'GBP ', AED: 'AED ' };
  return `${sym[currency] ?? `${currency} `}${n}`;
}

export function formatQty(q: number, currency = 'INR'): string {
  return num(q).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { maximumFractionDigits: 3 });
}

function toleranceNote(data: ProformaData, currency: string, grandTotal: number, hasTax: boolean) {
  const t = num(data.terms?.tolerancePct);
  if (t <= 0 || !data.items?.length) return '';
  const qty = data.items.reduce((s, i) => s + num(i.qty), 0);
  const units = new Set(data.items.map((i) => i.unit));
  const unit = units.size === 1 ? ` ${[...units][0]}` : '';
  const lo = (x: number) => round2(x * (1 - t / 100));
  const hi = (x: number) => round2(x * (1 + t / 100));
  return (
    `Tolerance ±${t}% – Qty range: ${formatQty(lo(qty), currency)} to ${formatQty(hi(qty), currency)}${unit}. ` +
    `Value range${hasTax ? ' (incl. tax)' : ''}: ${formatMoney(lo(grandTotal), currency)} to ${formatMoney(hi(grandTotal), currency)}. ` +
    `Final invoice on actual quantity.`
  );
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below100(n: number): string {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : '');
}
function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', r ? below100(r) : ''].filter(Boolean).join(' ');
}

/** Indian system: crore, lakh, thousand. */
function indianWords(n: number): string {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  const crore = Math.floor(n / 1e7);
  const lakh = Math.floor((n % 1e7) / 1e5);
  const thousand = Math.floor((n % 1e5) / 1e3);
  const rest = n % 1e3;
  if (crore) parts.push(`${crore >= 1000 ? indianWords(crore) : below1000(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rest) parts.push(below1000(rest));
  return parts.join(' ');
}

/** International system: billion, million, thousand. */
function intlWords(n: number): string {
  if (n === 0) return 'Zero';
  const scales: [number, string][] = [[1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand']];
  const parts: string[] = [];
  let r = n;
  for (const [v, w] of scales) {
    const q = Math.floor(r / v);
    if (q) parts.push(`${below1000(q)} ${w}`);
    r %= v;
  }
  if (r) parts.push(below1000(r));
  return parts.join(' ');
}

const CURRENCY_WORDS: Record<string, [string, string]> = {
  INR: ['Rupees', 'Paise'],
  USD: ['US Dollars', 'Cents'],
  EUR: ['Euros', 'Cents'],
  GBP: ['Pounds Sterling', 'Pence'],
  AED: ['UAE Dirhams', 'Fils'],
  AUD: ['Australian Dollars', 'Cents'],
  CAD: ['Canadian Dollars', 'Cents'],
  SAR: ['Saudi Riyals', 'Halalas'],
};

export function amountInWords(amount: number, currency = 'INR'): string {
  const a = Math.abs(round2(amount));
  const whole = Math.floor(a);
  const fraction = Math.round((a - whole) * 100);
  const [major, minor] = CURRENCY_WORDS[currency] || [currency, 'Cents'];
  const words = currency === 'INR' ? indianWords : intlWords;
  const main = `${major} ${words(whole)}`;
  return fraction ? `${main} and ${below100(fraction)} ${minor} Only` : `${main} Only`;
}

/** Fill {{name}} in the template's terms; one non-empty line per term. */
export function fillTerms(terms: string, vars: Record<string, string | number>): string[] {
  return String(terms || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) =>
      l.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, k) =>
        vars[k] !== undefined && vars[k] !== null && vars[k] !== '' ? String(vars[k]) : m,
      ),
    );
}

export function termVariables(data: ProformaData, config: DocumentTemplateConfig) {
  return {
    ...(config.defaults?.variables || {}),
    advancePct: num(data.terms?.advancePct),
    tolerancePct: num(data.terms?.tolerancePct),
    deliveryDays: num(data.terms?.deliveryDays),
    validityDays: num(data.terms?.validityDays),
    currency: config.currency,
    termsVersion: config.termsVersion || '',
  };
}

/** Why a PI needs owner/admin approval before it can be sent (empty = no approval). */
export function approvalReasons(
  items: ProformaItem[],
  listPrices: Map<string, number>,
  rules: ApprovalRules | undefined,
): string[] {
  const out: string[] = [];
  if (!rules) return out;
  items.forEach((item, i) => {
    const label = item.description || `Line ${i + 1}`;
    const disc = num(item.discountPct);
    if (rules.maxDiscountPct !== null && rules.maxDiscountPct !== undefined && disc > rules.maxDiscountPct) {
      out.push(`${label}: discount ${disc}% is above the ${rules.maxDiscountPct}% limit`);
    }
    const list = item.productId ? listPrices.get(item.productId) : undefined;
    if (
      list &&
      list > 0 &&
      rules.belowListPricePct !== null &&
      rules.belowListPricePct !== undefined
    ) {
      const effective = num(item.rate) * (1 - disc / 100);
      const floor = list * (1 - rules.belowListPricePct / 100);
      if (effective + 1e-9 < floor) {
        out.push(
          `${label}: rate ${round2(effective)} is more than ${rules.belowListPricePct}% below the list price ${round2(list)}`,
        );
      }
    }
  });
  return out;
}

/**
 * How a packing list rounds areas (format setting): 'row' = each row to `decimals` and the totals
 * add those; 'total' = exact rows, only the totals rounded; 'truncate' = each row cut off (never
 * rounded up), like many hand calculators.
 */
export function packingAreaFix(packing?: { rounding?: string | null; decimals?: number | null } | null) {
  const decimals = Math.min(Math.max(Math.round(num(packing?.decimals ?? 2)), 0), 3);
  const f = 10 ** decimals;
  const rounding = packing?.rounding === 'total' || packing?.rounding === 'truncate' ? packing.rounding : 'row';
  const fix = (v: number) => (rounding === 'truncate' ? Math.trunc(v * f + 1e-9) / f : Math.round((v + Number.EPSILON) * f) / f);
  return { rounding, decimals, fix };
}

export function computePackingTotals(rows: PackingRow[], packing: PackingConfig): PackingTotals {
  const div = num(packing?.divisor) || 1;
  const { rounding, fix } = packingAreaFix(packing);
  const exactSums = rounding === 'total';
  const out = (rows || []).map((r) => {
    const pcs = Math.max(1, Math.round(num(r.pieces) || 1));
    const g = ((num(r.length) * num(r.width)) / div) * pcs;
    const l = (r.less || []).reduce((s, c) => s + (num(c.length) * num(c.width)) / div, 0);
    const gross = fix(g);
    const less = fix(l);
    // Totals add what each row shows, except 'total' (exact sums, rounded once).
    return { id: r.id, lot: (r.lot || '').trim(), pcs, gross, less, net: exactSums ? fix(g - l) : fix(gross - less), g, l };
  });
  const sum = (list: typeof out, k: 'gross' | 'less' | 'net') =>
    exactSums
      ? fix(list.reduce((s, r) => s + (k === 'gross' ? r.g : k === 'less' ? r.l : r.g - r.l), 0))
      : Math.round(list.reduce((s, r) => s + r[k], 0) * 1e6) / 1e6;
  const byLot = new Map<string, typeof out>();
  for (const r of out) byLot.set(r.lot || '-', [...(byLot.get(r.lot || '-') || []), r]);
  return {
    pieces: out.reduce((n, r) => n + r.pcs, 0),
    gross: sum(out, 'gross'),
    less: sum(out, 'less'),
    net: sum(out, 'net'),
    lots: [...byLot.entries()].map(([lot, list]) => ({
      lot,
      pieces: list.reduce((n, r) => n + r.pcs, 0),
      gross: sum(list, 'gross'),
      less: sum(list, 'less'),
      net: sum(list, 'net'),
    })),
    rows: out.map(({ id, gross, less, net }) => ({ id, gross, less, net })),
  };
}

/** Validity date = issue date + days, as YYYY-MM-DD. */
export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + Math.max(0, Math.floor(num(days))));
  return d.toISOString().slice(0, 10);
}

/** Today's date in India, YYYY-MM-DD. */
export function todayIst(now = new Date()): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/**
 * Ready unit pairs for packing lists (any industry): L × W in the length unit ÷ divisor = area.
 * Anything else can be typed as a custom pair with its own divisor.
 */
export const PACKING_UNIT_PRESETS: { key: string; lengthUnit: string; areaUnit: string; divisor: number }[] = [
  { key: 'inch_sqft', lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144 },
  { key: 'inch_sqm', lengthUnit: 'inch', areaUnit: 'SQM', divisor: 1550.0031 },
  { key: 'cm_sqm', lengthUnit: 'cm', areaUnit: 'SQM', divisor: 10000 },
  { key: 'cm_sqft', lengthUnit: 'cm', areaUnit: 'SQFT', divisor: 929.0304 },
  { key: 'mm_sqm', lengthUnit: 'mm', areaUnit: 'SQM', divisor: 1000000 },
  { key: 'mm_sqft', lengthUnit: 'mm', areaUnit: 'SQFT', divisor: 92903.04 },
  { key: 'ft_sqft', lengthUnit: 'ft', areaUnit: 'SQFT', divisor: 1 },
  { key: 'ft_sqm', lengthUnit: 'ft', areaUnit: 'SQM', divisor: 10.7639104 },
  { key: 'm_sqm', lengthUnit: 'm', areaUnit: 'SQM', divisor: 1 },
  { key: 'm_sqft', lengthUnit: 'm', areaUnit: 'SQFT', divisor: 0.09290304 },
];

/** Millimetres per length unit, to convert packing rows between units. */
const MM_PER: Record<string, number> = { mm: 1, cm: 10, inch: 25.4, in: 25.4, ft: 304.8, m: 1000 };

const unitKey = (u: string) => String(u || '').trim().toLowerCase().replace(/^inches$/, 'inch');

/**
 * Rows measured in one length unit, re-measured in another (L, W and less cuts; 2 decimals).
 * Unknown or equal units = rows unchanged.
 */
export function convertPackingRows<T extends { length: number; width: number; less?: { length: number; width: number }[] }>(
  rows: T[],
  fromUnit: string,
  toUnit: string,
): T[] {
  const a = MM_PER[unitKey(fromUnit)];
  const b = MM_PER[unitKey(toUnit)];
  if (!a || !b || a === b) return rows;
  const f = (v: number) => Math.round(((Number(v) || 0) * a * 100) / b) / 100;
  return rows.map((r) => ({ ...r, length: f(r.length), width: f(r.width), less: (r.less || []).map((c) => ({ length: f(c.length), width: f(c.width) })) }));
}

/** "Inches", "CM", "millimetre"… → inch / cm / mm / ft / m; anything else → ''. */
export function lengthUnitOf(raw: unknown): string {
  const v = String(raw ?? '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (/^(inch|inches|in)$/.test(v)) return 'inch';
  if (/^(cm|centimeters?|centimetres?)$/.test(v)) return 'cm';
  if (/^(mm|millimeters?|millimetres?)$/.test(v)) return 'mm';
  if (/^(ft|feet|foot)$/.test(v)) return 'ft';
  if (/^(m|meters?|metres?)$/.test(v)) return 'm';
  return '';
}

/**
 * Units for a list measured in this length unit: the format's own when they match, else the usual
 * pair (inch → SQFT, cm / mm / m → SQM, ft → SQFT). null = unknown unit.
 */
export function unitsForLength(lengthUnit: string, format?: { lengthUnit: string; areaUnit: string; divisor: number } | null) {
  const len = unitKey(lengthUnit);
  if (!MM_PER[len]) return null;
  if (format && unitKey(format.lengthUnit) === len) return { lengthUnit: format.lengthUnit, areaUnit: format.areaUnit, divisor: format.divisor };
  const key = { inch: 'inch_sqft', in: 'inch_sqft', cm: 'cm_sqm', mm: 'mm_sqm', ft: 'ft_sqft', m: 'm_sqm' }[len]!;
  const p = PACKING_UNIT_PRESETS.find((x) => x.key === key)!;
  return { lengthUnit: p.lengthUnit, areaUnit: p.areaUnit, divisor: p.divisor };
}

/** Units a packing list measures in: its own pick, else the template's. */
export function packingUnitsFor(
  data: { packingUnits?: { lengthUnit: string; areaUnit: string; divisor: number } | null },
  packing: PackingConfig | undefined,
): PackingConfig {
  const base: PackingConfig = packing || { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] };
  const u = data.packingUnits;
  return u && Number(u.divisor) > 0 ? { ...base, lengthUnit: u.lengthUnit, areaUnit: u.areaUnit, divisor: Number(u.divisor) } : base;
}
