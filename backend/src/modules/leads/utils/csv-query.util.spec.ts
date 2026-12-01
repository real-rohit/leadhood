import {
  hasLeadQueryFilters,
  parseCsvQueryParam,
} from './csv-query.util.js';

describe('parseCsvQueryParam', () => {
  it('splits comma-separated values and trims', () => {
    expect(parseCsvQueryParam('International Buyer,Dukandar')).toEqual([
      'International Buyer',
      'Dukandar',
    ]);
  });

  it('returns empty for blank input', () => {
    expect(parseCsvQueryParam(undefined)).toEqual([]);
    expect(parseCsvQueryParam('')).toEqual([]);
    expect(parseCsvQueryParam('  ,  ')).toEqual([]);
  });
});

describe('hasLeadQueryFilters', () => {
  it('detects lead type and phone country filters', () => {
    expect(hasLeadQueryFilters({ leadType: 'International Buyer' })).toBe(true);
    expect(hasLeadQueryFilters({ phoneCountryCode: '91' })).toBe(true);
    expect(hasLeadQueryFilters({ page: 1, limit: 20 })).toBe(false);
  });
});
