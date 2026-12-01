import { canonicalUnit, isUnusualRate, isVendorStop, normalizeRate, pieceAreaSqft, quickParseRate, quoteFlags } from './quote-normalize.util.js';

describe('quote normalisation', () => {
  it('reads unit spellings', () => {
    expect(canonicalUnit('sq ft')).toBe('sqft');
    expect(canonicalUnit('Per Sq.Ft')).toBe('sqft');
    expect(canonicalUnit('sft')).toBe('sqft');
    expect(canonicalUnit('sq mtr')).toBe('sqm');
    expect(canonicalUnit('m2')).toBe('sqm');
    expect(canonicalUnit('pcs')).toBe('piece');
    expect(canonicalUnit('cbm')).toBe('cbm');
    expect(canonicalUnit('box')).toBeNull();
    expect(canonicalUnit('')).toBeNull();
  });

  it('converts sqm → sqft and pieces with a size', () => {
    expect(normalizeRate(1615, 'sqm', 'sqft')).toEqual({ rate: 150.04, unitUnclear: false });
    expect(normalizeRate(150, 'sqft', 'sqft')).toEqual({ rate: 150, unitUnclear: false });
    expect(pieceAreaSqft('600x1200 mm')).toBeCloseTo(7.7500, 3);
    expect(pieceAreaSqft('2x4 ft')).toBe(8);
    expect(pieceAreaSqft('8 x 4')).toBe(32);
    expect(normalizeRate(1200, 'piece', 'sqft', '2x4 ft')).toEqual({ rate: 150, unitUnclear: false });
  });

  it('never guesses an unclear unit', () => {
    expect(normalizeRate(150, null, 'sqft')).toEqual({ rate: null, unitUnclear: true });
    expect(normalizeRate(150, 'box', 'sqft')).toEqual({ rate: null, unitUnclear: true });
    expect(normalizeRate(1200, 'piece', 'sqft')).toEqual({ rate: null, unitUnclear: true });
    expect(normalizeRate(9000, 'ton', 'sqft')).toEqual({ rate: null, unitUnclear: true });
    expect(normalizeRate(9000, 'cbm', 'cbm')).toEqual({ rate: 9000, unitUnclear: false });
  });

  it('flags rates outside ±25 % of the Rate Index, low photo match and watermarks', () => {
    expect(isUnusualRate(150, { median: 160 }, 25)).toBe(false);
    expect(isUnusualRate(100, { median: 160 }, 25)).toBe(true);
    expect(isUnusualRate(100, null, 25)).toBe(false);
    expect(
      quoteFlags({ rate: 100, unitUnclear: false, rateRange: { median: 160 }, deviationPct: 25, photoMatchPct: 70, photoMatchMin: 80, photoFlags: ['watermark'] }),
    ).toEqual(['unusual_rate', 'low_photo_match', 'watermark']);
    expect(quoteFlags({ rate: null, unitUnclear: true, deviationPct: 25, photoMatchMin: 80 })).toEqual(['unit_unclear']);
  });

  it('parses a rate without AI as a fallback', () => {
    expect(quickParseRate('150 sqft')).toEqual({ rate: 150, unit: 'sqft' });
    expect(quickParseRate('Rs 1600/sq mtr')).toEqual({ rate: 1600, unit: 'sqmtr' });
    expect(quickParseRate('₹140')).toEqual({ rate: 140, unit: null });
    expect(quickParseRate('140 final')).toEqual({ rate: 140, unit: null });
    expect(quickParseRate('stock nahi hai')).toBeNull();
  });

  it('spots a STOP reply', () => {
    expect(isVendorStop('STOP')).toBe(true);
    expect(isVendorStop('stop.')).toBe(true);
    expect(isVendorStop('stop kar do bhai, 150 final')).toBe(false);
  });
});
