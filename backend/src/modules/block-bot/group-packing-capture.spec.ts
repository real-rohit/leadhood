import { cleanHeader, cleanUnit, phoneFromText, totalMismatch, cleanRows, looksLikeRows, piFromText, rowChecks, offRows } from './group-packing-capture.service.js';

describe('group packing list capture', () => {
  it('finds the PI number in short texts', () => {
    expect(piFromText('PI 0012')).toBe('0012');
    expect(piFromText('0012')).toBe('0012');
    expect(piFromText('SRS/PI/26-27/0012 ka packing')).toBe('SRS/PI/26-27/0012');
    expect(piFromText('pi no: 45')).toBe('45');
    expect(piFromText('kal gaadi aayegi')).toBeNull();
  });

  it('tells typed rows apart from a PI number', () => {
    expect(looksLikeRows('203x152 5 pcs\n199 × 148')).toBe(true);
    expect(looksLikeRows('PI 0012')).toBe(false);
  });

  it('keeps only rows with a length and width', () => {
    const rows = cleanRows(
      JSON.stringify([
        { lot: '3/2055', length: '203', width: 152, pieces: 5, less: [{ length: 15, width: 8 }], extra: { finish: 'Polish', x: '' } },
        { lot: '', length: 0, width: 10 },
        { length: 70, width: 70 },
      ]),
    );
    expect(rows).toEqual([
      { lot: '3/2055', length: 203, width: 152, pieces: 5, less: [{ length: 15, width: 8 }], extra: { finish: 'Polish' } },
      { lot: '', length: 70, width: 70, pieces: 1, less: [] },
    ]);
    expect(cleanRows('not json')).toEqual([]);
  });

  it('finds lines whose size does not give the area written on them', () => {
    const units = { lengthUnit: 'inch', areaUnit: 'SQFT', divisor: 144, lessCuts: 3, columns: [] };
    const raw = JSON.stringify([
      { sn: '28', length: 112, width: 71, less: [{ length: 7, width: 7 }], area: 54.88 },
      // A dot taken for a 7×7 ditto: the line says 57.55 (no deduction).
      { sn: '29', length: 112, width: 74, less: [{ length: 7, width: 7 }], area: 57.55 },
      { sn: '30', length: 0, width: 74, area: 57.55 },
      // 113 read for 112.
      { sn: '49', length: 113, width: 74, area: 57.55 },
      { sn: '50', length: 60, width: 40, area: null },
      { length: 98, width: 74, area: '50.36' },
    ]);
    const rows = cleanRows(raw);
    const checks = rowChecks(raw);
    expect(checks.map((c) => c.sn)).toEqual(['28', '29', '49', '50', '5']);
    expect(offRows(rows, checks, units)).toEqual([
      { sn: '29', read: '112×74 − 7×7', net: 57.22, written: 57.55 },
      { sn: '49', read: '113×74', net: 58.07, written: 57.55 },
    ]);
  });

  it('keeps short header labels with values', () => {
    expect(cleanHeader('{"Stone No.":"6/2183","Truck No.":"","Total Pcs":43}')).toEqual({ 'Stone No.': '6/2183', 'Total Pcs': '43' });
    expect(cleanHeader('not json')).toEqual({});
    expect(cleanHeader(['x'])).toEqual({});
  });

  it('flags a sheet total that differs from the rows', () => {
    expect(totalMismatch(1789.92, 1788.96, true)).toBe(true);
    expect(totalMismatch(1789.92, 1789.92, true)).toBe(false);
    expect(totalMismatch(undefined, 10, true)).toBe(false);
    expect(totalMismatch(100, 50, false)).toBe(false);
  });

  it('finds a customer mobile number in a caption', () => {
    expect(phoneFromText('party 98290 12345 ka maal')).toBe('9829012345');
    expect(phoneFromText('+91 9829012345')).toBe('+919829012345');
    expect(phoneFromText('stone 6/2183 truck RJ14')).toBeNull();
  });

  it('reads the sheet unit in any spelling', () => {
    expect([cleanUnit('Inches'), cleanUnit('CM'), cleanUnit('mm'), cleanUnit(''), cleanUnit('sqft')]).toEqual(['inch', 'cm', 'mm', '', '']);
  });
});
