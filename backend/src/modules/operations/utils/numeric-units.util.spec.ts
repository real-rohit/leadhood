import { parseFormNumber, parseNumericUnits, pickNumericUnit } from './numeric-units.util.js';

describe('parseNumericUnits', () => {
  it('splits comma-separated units and drops duplicates', () => {
    expect(parseNumericUnits('kg, ton, KG')).toEqual(['kg', 'ton']);
  });

  it('treats a single unit as one option (no picker)', () => {
    expect(parseNumericUnits('sqft')).toEqual(['sqft']);
  });
});

describe('pickNumericUnit', () => {
  it('defaults to the first option when the worker did not pick', () => {
    expect(pickNumericUnit(['kg', 'ton'], '')).toBe('kg');
  });

  it('keeps the only unit for a single-unit field', () => {
    expect(pickNumericUnit(['sqft'], '')).toBe('sqft');
  });

  it('falls back to the first option for an unknown pick', () => {
    expect(pickNumericUnit(['kg', 'ton'], 'litre')).toBe('kg');
  });
});

describe('parseFormNumber', () => {
  it('reads numbers as people type them', () => {
    expect(parseFormNumber(12)).toBe(12);
    expect(parseFormNumber('1,23,456')).toBe(123456);
    expect(parseFormNumber('19.24 ')).toBe(19.24);
    expect(parseFormNumber('-3.5')).toBe(-3.5);
    expect(parseFormNumber('१९२४०')).toBe(19240);
    expect(parseFormNumber('1e3')).toBe(1000);
  });

  it('rejects anything else', () => {
    for (const bad of ['', 'abc', '12kg', '1.2.3', 'Infinity', '0x10', true, null]) {
      expect(parseFormNumber(bad)).toBeNaN();
    }
  });
});
