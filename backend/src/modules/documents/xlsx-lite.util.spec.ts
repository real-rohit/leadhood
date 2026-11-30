import { existsSync, readFileSync } from 'fs';
import { extractHsnRows, readCsvRows, readXlsxRows } from './xlsx-lite.util.js';

describe('xlsx-lite', () => {
  it('reads csv with quotes', () => {
    expect(readCsvRows('code,description\n6802,"Worked stone, marble"\n')).toEqual([
      ['code', 'description'],
      ['6802', 'Worked stone, marble'],
    ]);
  });

  it('pulls HSN pairs whatever the column order', () => {
    const rows = extractHsnRows([
      [['HSN Code', 'Description'], ['68029100', 'Marble, travertine and alabaster'], ['x', 'y']],
      [['SAC Code', 'Description'], ['998314', 'IT design services']],
    ]);
    expect(rows).toEqual([
      { code: '68029100', description: 'Marble, travertine and alabaster', kind: 'hsn' },
      { code: '998314', description: 'IT design services', kind: 'sac' },
    ]);
  });

  const sample = process.env.XLSX_SAMPLE;
  (sample && existsSync(sample) ? it : it.skip)('reads a real workbook', () => {
    const sheets = readXlsxRows(readFileSync(sample!));
    expect(sheets.length).toBeGreaterThan(0);
    expect(sheets.flat().some((r) => r.some((c) => c.includes('PROFORMA')))).toBe(true);
  });
});
