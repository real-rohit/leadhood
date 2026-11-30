import {
  applyPriceFilter,
  excludeRejectedProducts,
  expandKeywordQuery,
  hasExactNameMatch,
  mergeDistinctProducts,
  normalizeExcludeList,
  normalizePriceFilter,
} from './product-search-filter.util.js';

// Prices and names as on Stone eXpert's catalog (prod, 2026-11-04).
const catalog = [
  { id: 'aw', name: 'Alaska white (Alaska Granite - Block SRS KL)', basePrice: '170.00' },
  { id: 'ap', name: 'alaska white pink (Alaska Granite - Block 1/1330)', basePrice: '171.00' },
  { id: 'sw', name: 'Spain white (Alaska Granite - Block 10/1039)', basePrice: '125.00' },
  { id: 'gg', name: 'Grey Granite', basePrice: '110.00' },
  { id: 'pw', name: 'P White (Normal Granite - Block SRS 1/02)', basePrice: '60.00' },
  { id: 'kr', name: 'K RED GRANITE (Normal Granite - Block sample)', basePrice: '0.00' },
];

describe('normalizePriceFilter', () => {
  it('is null when the ask has no price part', () => {
    expect(normalizePriceFilter({})).toBeNull();
    expect(normalizePriceFilter({ maxPrice: 0, minPrice: 'abc' })).toBeNull();
  });

  it('reads numbers and "₹150" strings, and fixes swapped bounds', () => {
    expect(normalizePriceFilter({ maxPrice: '₹150' })).toEqual({ maxPrice: 150 });
    expect(normalizePriceFilter({ minPrice: 150, maxPrice: 100 })).toEqual({ minPrice: 100, maxPrice: 150 });
    expect(normalizePriceFilter({ cheapest: true })).toEqual({ cheapest: true });
  });
});

describe('applyPriceFilter', () => {
  it('keeps only priced products inside the budget, in the given order', () => {
    expect(applyPriceFilter(catalog, { minPrice: 100, maxPrice: 150 }).map((p) => p.id)).toEqual(['sw', 'gg']);
  });

  it('never keeps Price on Request for a budget ask', () => {
    expect(applyPriceFilter(catalog, { maxPrice: 1000 }).map((p) => p.id)).not.toContain('kr');
  });

  it('sorts cheapest first when asked', () => {
    expect(applyPriceFilter(catalog, { maxPrice: 169, cheapest: true }).map((p) => p.id)).toEqual(['pw', 'gg', 'sw']);
  });

  it('returns the list unchanged without a filter', () => {
    expect(applyPriceFilter(catalog, null)).toBe(catalog);
  });

  it('with a unit, drops products priced in another unit (a product with no unit is kept)', () => {
    const mixed = [
      { id: 'sq', basePrice: '120', unit: 'sqft' },
      { id: 'pc', basePrice: '120', unit: 'pcs' },
      { id: 'sl', basePrice: '140', unit: 'Slab' },
      { id: 'nu', basePrice: '130' },
    ];
    expect(applyPriceFilter(mixed, { maxPrice: 150, unit: 'SQFT' }).map((p) => p.id)).toEqual(['sq', 'nu']);
    expect(applyPriceFilter(mixed, { maxPrice: 150 }).map((p) => p.id)).toEqual(['sq', 'pc', 'sl', 'nu']);
  });
});

describe('excludeRejectedProducts', () => {
  it('drops every lot of a variety the customer turned down, typo-tolerant', () => {
    expect(excludeRejectedProducts(catalog, ['Alaska White']).map((p) => p.id)).toEqual(['sw', 'gg', 'pw', 'kr']);
    expect(excludeRejectedProducts(catalog, ['alaska whit']).map((p) => p.id)).not.toContain('aw');
  });

  it('ignores blank / very short names', () => {
    expect(excludeRejectedProducts(catalog, ['', 'a'])).toEqual(catalog);
  });
});

describe('normalizeExcludeList', () => {
  it('keeps trimmed strings only', () => {
    expect(normalizeExcludeList([' Alaska White ', 3, ''])).toEqual(['Alaska White']);
    expect(normalizeExcludeList('Alaska White')).toEqual(['Alaska White']);
    expect(normalizeExcludeList(undefined)).toEqual([]);
  });
});

describe('hasExactNameMatch', () => {
  const blacks = [
    { name: 'absolute black (Normal Granite - Block SRS-06)' },
    { name: 'web black (Normal Granite - Block 3/2024)' },
  ];

  it('is true when a result is the named variety', () => {
    expect(hasExactNameMatch(blacks, ['absolute black'])).toBe(true);
    expect(hasExactNameMatch(blacks, ['absolut black'])).toBe(true);
  });

  it('is false for generic words or other names', () => {
    expect(hasExactNameMatch(blacks, ['black'])).toBe(false);
    expect(hasExactNameMatch(blacks, ['K Red'])).toBe(false);
    expect(hasExactNameMatch(blacks, [''])).toBe(false);
  });
});

describe('expandKeywordQuery', () => {
  it('adds the English catalog word for Hindi / Hinglish colour and material words', () => {
    expect(expandKeywordQuery('kala granite')).toBe('kala granite black');
    expect(expandKeywordQuery('safed marble')).toBe('safed marble white');
    expect(expandKeywordQuery('काला ग्रेनाइट')).toBe('काला ग्रेनाइट black granite');
    expect(expandKeywordQuery('tails')).toBe('tails tiles');
  });

  it('leaves English queries alone', () => {
    expect(expandKeywordQuery('absolute black')).toBe('absolute black');
    expect(expandKeywordQuery('  ')).toBe('');
  });
});

describe('mergeDistinctProducts', () => {
  const a = (id: string, categoryName: string) => ({ id, categoryName });
  const hits = [a('sw', 'Alaska granite'), a('cw', 'Alaska granite')];
  const listing = [a('sw', 'Alaska granite'), a('gg', 'Normal Granite'), a('sb', 'Normal Granite')];

  it('keeps search hits first and drops repeats', () => {
    expect(mergeDistinctProducts(hits, listing).map((p) => p.id)).toEqual(['sw', 'cw', 'gg', 'sb']);
  });

  it('alternates the preferred (ad) category with other categories', () => {
    expect(mergeDistinctProducts(hits, listing, 'Alaska granite').map((p) => p.id)).toEqual([
      'sw', 'gg', 'cw', 'sb',
    ]);
  });
});
