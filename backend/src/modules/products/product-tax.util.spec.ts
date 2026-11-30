import { normalizeHsnCode, normalizeTaxRatePct, taxFieldValues } from './product-tax.util.js';

describe('product tax fields', () => {
  it('cleans HSN codes', () => {
    expect(normalizeHsnCode(' 6802 91 00 ')).toBe('68029100');
    expect(normalizeHsnCode('')).toBeNull();
    expect(normalizeHsnCode(null)).toBeNull();
    expect(normalizeHsnCode(undefined)).toBeUndefined();
    expect(() => normalizeHsnCode('68A')).toThrow();
    expect(() => normalizeHsnCode('123456789')).toThrow();
  });

  it('checks GST %', () => {
    expect(normalizeTaxRatePct(18)).toBe('18');
    expect(normalizeTaxRatePct('12.5')).toBe('12.5');
    expect(normalizeTaxRatePct('')).toBeNull();
    expect(() => normalizeTaxRatePct(101)).toThrow();
  });

  it('only returns fields that were sent', () => {
    expect(taxFieldValues({})).toEqual({});
    expect(taxFieldValues({ hsnCode: '6802', taxRatePct: null })).toEqual({ hsnCode: '6802', taxRatePct: null });
  });
});
