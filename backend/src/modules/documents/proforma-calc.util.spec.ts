import {
  convertPackingRows,
  unitsForLength,
  addDaysIso,
  amountInWords,
  approvalReasons,
  computePackingTotals,
  computeProformaTotals,
  fillTerms,
  financialYear,
  formatDocumentNumber,
  numberPeriod,
  validateGstin,
  packingUnitsFor,
} from './proforma-calc.util.js';
import type { ProformaData } from './document.types.js';

const defaults = {
  validityDays: 7,
  advancePct: 30,
  tolerancePct: 10,
  deliveryDays: 15,
  taxRatePct: 18,
  unit: 'SQFT',
  roundTotal: true,
  variables: {},
};

const data = (over: Partial<ProformaData> = {}): ProformaData => ({
  buyer: { name: 'ELDECO INFRACON REALTORS LIMITED' },
  blocks: {},
  placeOfSupplyStateCode: '06',
  items: [
    { id: 'a', description: 'Egypt Pyramid Marble', hsn: '68029100', qty: 50000, unit: 'SQFT', rate: 175 },
  ],
  charges: [],
  terms: { advancePct: 30, tolerancePct: 10, deliveryDays: 15, validityDays: 7 },
  ...over,
});

describe('proforma calc', () => {
  it('matches the Stone Expert domestic PI (other state → IGST)', () => {
    const t = computeProformaTotals(data(), { taxMode: 'india_gst', currency: 'INR', defaults }, '08');
    expect(t.taxableValue).toBe(8750000);
    expect(t.taxLines).toEqual([{ label: 'IGST @ 18%', ratePct: 18, amount: 1575000 }]);
    expect(t.grandTotal).toBe(10325000);
    expect(t.amountInWords).toBe('Rupees One Crore Three Lakh Twenty-Five Thousand Only');
    expect(t.toleranceNote).toContain('45,000 to 55,000 SQFT');
    expect(t.toleranceNote).toContain('₹92,92,500.00 to ₹1,13,57,500.00');
  });

  it('splits CGST + SGST inside the same state and taxes taxable freight', () => {
    const t = computeProformaTotals(
      data({
        placeOfSupplyStateCode: '08',
        items: [{ id: 'a', description: 'x', qty: 10, unit: 'SQFT', rate: 100, discountPct: 10 }],
        charges: [
          { key: 'freight', label: 'Freight', amount: 100, taxable: true },
          { key: 'misc', label: 'Misc', amount: 50, taxable: false },
        ],
      }),
      { taxMode: 'india_gst', currency: 'INR', defaults: { ...defaults, roundTotal: false } },
      '08',
    );
    expect(t.discountTotal).toBe(100);
    expect(t.taxableValue).toBe(1000);
    expect(t.taxLines.map((l) => [l.label, l.amount])).toEqual([
      ['CGST @ 9%', 90],
      ['SGST @ 9%', 90],
    ]);
    expect(t.grandTotal).toBe(1230);
  });

  it('groups lines by their own GST rate', () => {
    const t = computeProformaTotals(
      data({
        items: [
          { id: 'a', description: 'a', qty: 1, unit: 'pcs', rate: 100, taxRatePct: 5 },
          { id: 'b', description: 'b', qty: 1, unit: 'pcs', rate: 200 },
        ],
      }),
      { taxMode: 'india_gst', currency: 'INR', defaults },
      '08',
    );
    expect(t.taxLines.map((l) => l.label)).toEqual(['IGST @ 5%', 'IGST @ 18%']);
    expect(t.taxTotal).toBe(41);
  });

  it('export under LUT has no tax and words in US dollars', () => {
    const t = computeProformaTotals(
      data({ items: [{ id: 'a', description: 'Granite', qty: 430, unit: 'SQM', rate: 13 }] }),
      { taxMode: 'export_lut', currency: 'USD', defaults },
      '08',
    );
    expect(t.taxLines).toEqual([]);
    expect(t.grandTotal).toBe(5590);
    expect(t.amountInWords).toBe('US Dollars Five Thousand Five Hundred Ninety Only');
  });

  it('rounds the total and keeps the round off', () => {
    const t = computeProformaTotals(
      data({ items: [{ id: 'a', description: 'a', qty: 3, unit: 'pcs', rate: 33.33 }] }),
      { taxMode: 'none', currency: 'INR', defaults },
    );
    expect(t.grandTotal).toBe(100);
    expect(t.roundOff).toBe(0.01);
    expect(amountInWords(1234.5, 'INR')).toBe('Rupees One Thousand Two Hundred Thirty-Four and Fifty Paise Only');
  });

  it('numbers by financial year', () => {
    const d = new Date('2026-10-29T00:00:00Z');
    expect(financialYear(d)).toBe('26-27');
    expect(financialYear(new Date('2027-03-31T00:00:00Z'))).toBe('26-27');
    expect(formatDocumentNumber('SRS/PI/{FY}/{SEQ:4}', 96, d)).toBe('SRS/PI/26-27/0096');
    expect(numberPeriod('SRS/PI/{FY}/{SEQ:4}', d)).toBe('FY26-27');
    expect(numberPeriod('INV-{SEQ}', d)).toBe('all');
  });

  it('checks GSTIN format and check digit', () => {
    expect(validateGstin('27AAPFU0939F1ZV')).toEqual({ valid: true, stateCode: '27' });
    expect(validateGstin('27AAPFU0939F1ZA').reason).toBe('checksum');
    expect(validateGstin('hello').reason).toBe('format');
  });

  it('fills terms variables and drops empty lines', () => {
    expect(fillTerms('1. {{advancePct}}% advance\n\n2. {{unknown}} stays', { advancePct: 30 })).toEqual([
      '1. 30% advance',
      '2. {{unknown}} stays',
    ]);
  });

  it('flags lines that need approval', () => {
    const reasons = approvalReasons(
      [
        { id: 'a', productId: 'p1', description: 'A', qty: 1, unit: 'pcs', rate: 80 },
        { id: 'b', description: 'B', qty: 1, unit: 'pcs', rate: 100, discountPct: 20 },
      ],
      new Map([['p1', 100]]),
      { maxDiscountPct: 10, belowListPricePct: 10 },
    );
    expect(reasons).toHaveLength(2);
    expect(approvalReasons([], new Map(), { maxDiscountPct: null, belowListPricePct: null })).toEqual([]);
  });

  it('computes packing list areas with less cuts and lot totals', () => {
    const t = computePackingTotals(
      [
        { id: '1', lot: 'LOT-18', length: 120, width: 72, less: [{ length: 12, width: 12 }] },
        { id: '2', lot: 'LOT-18', length: 120, width: 72, less: [] },
        { id: '3', lot: 'LOT-19', length: 100, width: 60, less: [] },
      ],
      { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] },
    );
    expect(t.rows[0]).toEqual({ id: '1', gross: 60, less: 1, net: 59 });
    expect(t.lots).toEqual([
      { lot: 'LOT-18', pieces: 2, gross: 120, less: 1, net: 119 },
      { lot: 'LOT-19', pieces: 1, gross: 41.67, less: 0, net: 41.67 },
    ]);
    expect(t.net).toBe(160.67);
  });

  it('multiplies identical pieces and reads per-list units', () => {
    const units = packingUnitsFor(
      { packingUnits: { lengthUnit: 'cm', areaUnit: 'SQM', divisor: 10000 } },
      { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] },
    );
    expect(units).toMatchObject({ lengthUnit: 'cm', areaUnit: 'SQM', divisor: 10000, lessCuts: 3 });
    const t = computePackingTotals(
      [{ id: '1', lot: '3/2055', length: 109, width: 80, pieces: 92, less: [] }],
      { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] },
    );
    expect(t.pieces).toBe(92);
    expect(t.net).toBe(5571.11);
    expect(t.lots[0].pieces).toBe(92);
  });

  it('adds validity days', () => {
    expect(addDaysIso('2026-10-29', 7)).toBe('2026-11-05');
  });
});

describe('packing units from the sheet', () => {
  it('converts rows and less cuts between inch and cm', () => {
    const [r] = convertPackingRows([{ length: 103, width: 59, less: [{ length: 11, width: 3 }] }], 'inch', 'cm');
    expect(r).toEqual({ length: 261.62, width: 149.86, less: [{ length: 27.94, width: 7.62 }] });
    const rows = [{ length: 1, width: 2, less: [] }];
    expect(convertPackingRows(rows, 'inch', 'inch')).toBe(rows);
    expect(convertPackingRows(rows, 'pcs', 'cm')).toBe(rows);
  });

  it('picks the units a sheet is measured in', () => {
    expect(unitsForLength('cm')).toEqual({ lengthUnit: 'cm', areaUnit: 'SQM', divisor: 10000 });
    expect(unitsForLength('inch')).toEqual({ lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144 });
    expect(unitsForLength('inch', { lengthUnit: 'inch', areaUnit: 'SQM', divisor: 1550.0031 })).toEqual({ lengthUnit: 'inch', areaUnit: 'SQM', divisor: 1550.0031 });
    expect(unitsForLength('pcs')).toBeNull();
  });
});

describe('packing area rounding (format setting)', () => {
  // 17 slabs of 103 × 60 inch: 42.9166… SQFT each, exact 729.5833…
  const rows = Array.from({ length: 17 }, (_, i) => ({ id: String(i), lot: 'A', length: 103, width: 60, pieces: 1, less: [] }));
  const base = { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] };
  it('rounds each row by default', () => {
    expect(computePackingTotals(rows, base).net).toBe(729.64);
  });
  it('rounds only the total', () => {
    expect(computePackingTotals(rows, { ...base, rounding: 'total' }).net).toBe(729.58);
  });
  it('cuts each row off, never rounding up', () => {
    const t = computePackingTotals(rows, { ...base, rounding: 'truncate' });
    expect(t.rows[0].net).toBe(42.91);
    expect(t.net).toBe(729.47);
  });
  it('uses the decimals asked for', () => {
    expect(computePackingTotals(rows, { ...base, rounding: 'total', decimals: 1 }).net).toBe(729.6);
  });
});
