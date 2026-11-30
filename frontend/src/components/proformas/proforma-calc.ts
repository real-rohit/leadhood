/**
 * Live totals while editing. Mirrors backend modules/documents/proforma-calc.util.ts; the totals the
 * server saves are the ones printed.
 */
import type {
  DocumentTemplateConfig,
  PackingConfig,
  PackingRow,
  PackingUnits,
  ProformaData,
  ProformaItem,
} from '@/services/documents.service';

export const round2 = (n: number) => Math.round((Number(n) || 0) * 100 + Number.EPSILON) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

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

export const GST_STATE_OPTIONS = Object.entries(GST_STATES).map(([code, name]) => ({
  value: code,
  label: `${name} (${code})`,
}));

export function lineAmounts(item: ProformaItem) {
  const gross = round2(num(item.qty) * num(item.rate));
  const discount = round2((gross * Math.min(Math.max(num(item.discountPct), 0), 100)) / 100);
  return { gross, discount, net: round2(gross - discount) };
}

export function computeTotals(
  data: ProformaData,
  config: Pick<DocumentTemplateConfig, 'taxMode' | 'defaults'>,
  sellerStateCode?: string | null,
) {
  const defaultRate = num(config.defaults?.taxRatePct);
  const taxes = config.taxMode !== 'none' && config.taxMode !== 'export_lut';
  const lines = (data.items || []).map((item) => {
    const a = lineAmounts(item);
    const r = item.taxRatePct === null || item.taxRatePct === undefined ? defaultRate : num(item.taxRatePct);
    return { ...a, rate: taxes ? r : 0 };
  });
  const charges = data.charges || [];
  const principal = [...lines].sort((a, b) => b.net - a.net)[0];
  const chargeRate = principal ? principal.rate : taxes ? defaultRate : 0;
  const base = new Map<number, number>();
  for (const l of lines) base.set(l.rate, round2((base.get(l.rate) || 0) + l.net));
  for (const c of charges) if (c.taxable) base.set(chargeRate, round2((base.get(chargeRate) || 0) + num(c.amount)));
  const taxableValue = round2(
    lines.reduce((s, l) => s + l.net, 0) + charges.filter((c) => c.taxable).reduce((s, c) => s + num(c.amount), 0),
  );
  const taxLines: { label: string; amount: number }[] = [];
  const rates = [...base.keys()].filter((r) => r > 0).sort((a, b) => a - b);
  const sameState =
    !!sellerStateCode &&
    !!data.placeOfSupplyStateCode &&
    sellerStateCode.padStart(2, '0') === data.placeOfSupplyStateCode.padStart(2, '0');
  for (const r of rates) {
    const b = base.get(r) || 0;
    if (config.taxMode === 'india_gst' && sameState) {
      const half = round2((b * r) / 200);
      taxLines.push({ label: `CGST @ ${r / 2}%`, amount: half }, { label: `SGST @ ${r / 2}%`, amount: half });
    } else if (config.taxMode === 'india_gst' || config.taxMode === 'export_igst') {
      taxLines.push({ label: `IGST @ ${r}%`, amount: round2((b * r) / 100) });
    } else if (config.taxMode === 'simple') {
      taxLines.push({ label: `Tax @ ${r}%`, amount: round2((b * r) / 100) });
    }
  }
  const taxTotal = round2(taxLines.reduce((s, t) => s + t.amount, 0));
  const nonTaxable = round2(charges.filter((c) => !c.taxable).reduce((s, c) => s + num(c.amount), 0));
  const before = round2(taxableValue + nonTaxable + taxTotal);
  const grandTotal = config.defaults?.roundTotal ? Math.round(before) : before;
  return {
    itemsNet: round2(lines.reduce((s, l) => s + l.net, 0)),
    taxableValue,
    taxLines,
    taxTotal,
    roundOff: round2(grandTotal - before),
    grandTotal,
    lines: lines.map((l) => l.net),
  };
}

/** Ready unit pairs for packing lists: L × W in the length unit ÷ divisor = area. */
export const PACKING_UNIT_PRESETS: (PackingUnits & { key: string })[] = [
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

/** Preset key for these units, or 'custom'. */
export function unitPresetKey(u?: Partial<PackingUnits> | null): string {
  if (!u) return 'custom';
  const hit = PACKING_UNIT_PRESETS.find(
    (p) => p.lengthUnit === u.lengthUnit && p.areaUnit === u.areaUnit && Math.abs(p.divisor - num(u.divisor)) < 1e-6,
  );
  return hit ? hit.key : 'custom';
}

/** Millimetres per length unit, to convert packing rows between units. */
const MM_PER: Record<string, number> = { mm: 1, cm: 10, inch: 25.4, in: 25.4, ft: 304.8, m: 1000 };

/** Rows re-measured from one length unit into another (L, W, less cuts; 2 decimals). Same / unknown units = unchanged. */
export function convertPackingRows(rows: PackingRow[], fromUnit: string, toUnit: string): PackingRow[] {
  const a = MM_PER[String(fromUnit || '').toLowerCase()];
  const b = MM_PER[String(toUnit || '').toLowerCase()];
  if (!a || !b || a === b) return rows;
  const f = (v: number) => Math.round(((Number(v) || 0) * a * 100) / b) / 100;
  return rows.map((r) => ({ ...r, length: f(r.length), width: f(r.width), less: (r.less || []).map((c) => ({ length: f(c.length), width: f(c.width) })) }));
}

/** Units a packing list measures in: its own pick, else the template's. */
export function packingUnitsFor(units: PackingUnits | null | undefined, packing: PackingConfig | undefined): PackingConfig {
  const base: PackingConfig = packing || { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] };
  return units && num(units.divisor) > 0
    ? { ...base, lengthUnit: units.lengthUnit, areaUnit: units.areaUnit, divisor: num(units.divisor) }
    : base;
}

export const rowPieces = (row: PackingRow) => Math.max(1, Math.round(num(row.pieces) || 1));

/** Area rounding of the format (same rules as the backend's packingAreaFix). */
export function packingAreaFix(packing?: Pick<PackingConfig, 'rounding' | 'decimals'> | null) {
  const decimals = Math.min(Math.max(Math.round(num(packing?.decimals ?? 2)), 0), 3);
  const f = 10 ** decimals;
  const rounding = packing?.rounding === 'total' || packing?.rounding === 'truncate' ? packing.rounding : 'row';
  const fix = (v: number) => (rounding === 'truncate' ? Math.trunc(v * f + 1e-9) / f : Math.round((v + Number.EPSILON) * f) / f);
  return { rounding, decimals, fix };
}

function rowExact(row: PackingRow, packing: PackingConfig) {
  const div = num(packing?.divisor) || 1;
  const g = ((num(row.length) * num(row.width)) / div) * rowPieces(row);
  const l = (row.less || []).reduce((s, c) => s + (num(c.length) * num(c.width)) / div, 0);
  return { g, l };
}

export function packingRowArea(row: PackingRow, packing: PackingConfig) {
  const { rounding, fix } = packingAreaFix(packing);
  const { g, l } = rowExact(row, packing);
  const gross = fix(g);
  const less = fix(l);
  return { gross, less, net: rounding === 'total' ? fix(g - l) : fix(gross - less) };
}

export function packingSummary(rows: PackingRow[], packing: PackingConfig) {
  const { rounding, fix } = packingAreaFix(packing);
  const exact = rounding === 'total';
  type Acc = { lot: string; pieces: number; gross: number; less: number; net: number };
  const add = (a: Acc, r: PackingRow) => {
    const e = rowExact(r, packing);
    const s = packingRowArea(r, packing);
    a.pieces += rowPieces(r);
    a.gross += exact ? e.g : s.gross;
    a.less += exact ? e.l : s.less;
    a.net += exact ? e.g - e.l : s.net;
  };
  const done = (a: Acc): Acc => ({
    ...a,
    gross: exact ? fix(a.gross) : Math.round(a.gross * 1e6) / 1e6,
    less: exact ? fix(a.less) : Math.round(a.less * 1e6) / 1e6,
    net: exact ? fix(a.net) : Math.round(a.net * 1e6) / 1e6,
  });
  const lots = new Map<string, Acc>();
  const all: Acc = { lot: '', pieces: 0, gross: 0, less: 0, net: 0 };
  for (const r of rows) {
    const k = (r.lot || '').trim() || '-';
    const l = lots.get(k) || { lot: k, pieces: 0, gross: 0, less: 0, net: 0 };
    add(l, r);
    add(all, r);
    lots.set(k, l);
  }
  const t = done(all);
  return { pieces: t.pieces, gross: t.gross, less: t.less, net: t.net, lots: [...lots.values()].map(done) };
}
