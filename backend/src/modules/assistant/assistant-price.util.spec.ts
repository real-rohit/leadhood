import {
  configuredFor,
  mergeObserved,
  observedFromMessages,
  observedFromProformas,
  observedLine,
  priceCheck,
  ratesInText,
  sameProduct,
} from './assistant-price.util.js';

const now = new Date('2026-11-03T10:00:00Z');

describe('ratesInText', () => {
  it('reads ₹ / Rs / rate figures with units', () => {
    expect(ratesInText('Makrana ₹120/sqft, Black Galaxy Rs. 1,250 per sq ft')).toEqual([
      { rate: 120, unit: 'sqft' },
      { rate: 1250, unit: 'sqft' },
    ]);
    expect(ratesInText('rate 95 hai bhai')).toEqual([{ rate: 95, unit: null }]);
  });
  it('ignores noise numbers', () => {
    expect(ratesInText('₹2 only')).toEqual([]);
    expect(ratesInText('visit on 12 Oct')).toEqual([]);
  });
});

describe('observed tier', () => {
  it('from outbound messages, grouped by unit', () => {
    const obs = observedFromMessages(
      [
        { text: 'Makrana ₹110/sqft', at: '2026-10-10T10:00:00Z' },
        { text: 'best ₹120 per sqft', at: '2026-10-12T10:00:00Z' },
      ],
      'Makrana White',
    );
    expect(obs).toEqual([{ name: 'Makrana White', unit: 'sqft', source: 'message', min: 110, max: 120, count: 2, lastAt: '2026-10-12T10:00:00.000Z' }]);
  });

  it('from sent / accepted proformas of the same product in the last 60 days', () => {
    const lines = [
      { productId: 'p1', name: 'Makrana White', unit: 'sqft', rate: 115, at: '2026-10-20T10:00:00Z', status: 'sent' },
      { productId: 'p1', name: 'Makrana White', unit: 'sqft', rate: 125, at: '2026-10-25T10:00:00Z', status: 'accepted' },
      { productId: 'p1', name: 'Makrana White', unit: 'sqft', rate: 90, at: '2026-07-01T10:00:00Z', status: 'sent' },
      { productId: 'p1', name: 'Makrana White', unit: 'sqft', rate: 50, at: '2026-10-25T10:00:00Z', status: 'draft' },
      { productId: 'p2', name: 'Black Galaxy', unit: 'sqft', rate: 300, at: '2026-10-25T10:00:00Z', status: 'sent' },
    ];
    const o = observedFromProformas(lines, { productId: 'p1', name: 'Makrana White' }, now);
    expect(o).toMatchObject({ min: 115, max: 125, count: 2, source: 'proforma', unit: 'sqft' });
    expect(observedFromProformas(lines, { name: 'Statuario' }, now)).toBeNull();
  });

  it('merges both sources', () => {
    const m = observedFromMessages([{ text: '₹100/sqft', at: '2026-10-01T00:00:00Z' }], 'X')[0];
    const p = { productId: 'p', name: 'X', unit: 'sqft', min: 110, max: 120, count: 2, lastAt: '2026-10-20T00:00:00.000Z', source: 'proforma' as const };
    expect(mergeObserved(m, p)).toMatchObject({ min: 100, max: 120, count: 3, source: 'proforma', lastAt: '2026-10-20T00:00:00.000Z' });
  });

  it('renders the line', () => {
    const o = { name: 'X', unit: 'sqft', min: 110, max: 120, count: 3, lastAt: '2026-10-12T00:00:00.000Z', source: 'proforma' as const };
    expect(observedLine(o, 'english')).toBe('Recently quoted ₹110–120 /sqft (3 quotes, last 12 Oct)');
  });
});

describe('sameProduct / configuredFor', () => {
  it('matches by id, else by name words', () => {
    expect(sameProduct({ productId: 'a' }, { productId: 'a' })).toBe(true);
    expect(sameProduct({ name: 'Makrana White Marble' }, { name: 'makrana white' })).toBe(true);
    expect(sameProduct({ name: 'Makrana' }, { name: 'Black Galaxy' })).toBe(false);
  });
  it('floor and volume rules', () => {
    const rules = [
      { productId: 'p1', ruleType: 'minimum_price_floor', minimumPrice: '100' },
      { productId: null, ruleType: 'volume_discount', discountPercentage: '5', condition: { minQuantity: 500 } },
    ];
    expect(configuredFor(rules, 'p1', 1000)).toEqual({ floorPrice: 100, volumeDiscountPct: 5, rule: 'floor, volume 5%' });
    expect(configuredFor(rules, 'p1', 100)).toEqual({ floorPrice: 100, volumeDiscountPct: null, rule: 'floor' });
    expect(configuredFor(rules, 'p2', 100)).toEqual({ floorPrice: null, volumeDiscountPct: null, rule: null });
  });
});

describe('priceCheck verdict matrix', () => {
  const item = { productId: 'p1', name: 'Makrana White', qty: 1000, unit: 'sqft' };
  const observed = { productId: 'p1', name: 'Makrana White', unit: 'sqft', min: 110, max: 120, count: 3, lastAt: '2026-10-12T00:00:00.000Z', source: 'proforma' as const };

  it('observed-only org: inside the range → ok, below → needs_approval, note muted', () => {
    const ok = priceCheck({ items: [item], listed: [], rules: [], authority: null, observed: [observed], askedPrice: 115 });
    expect(ok.verdict).toBe('ok');
    expect(ok.configured).toBe(false);
    expect(ok.authorityNote).toBe('Floors not set — ask the boss to set them');
    const low = priceCheck({ items: [item], listed: [], rules: [], authority: null, observed: [observed], askedPrice: 100 });
    expect(low.verdict).toBe('needs_approval');
  });

  it('nothing anywhere → no_data', () => {
    const r = priceCheck({ items: [item], listed: [], rules: [], authority: null, observed: [null], askedPrice: 100 });
    expect(r.verdict).toBe('no_data');
    expect(r.note).toBe('No rate on record');
  });

  it('configured floor: below → below_floor, never ok', () => {
    const listed = [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', listPrice: 140, currency: 'INR' }];
    const rules = [{ productId: 'p1', ruleType: 'minimum_price_floor', minimumPrice: 105 }];
    const r = priceCheck({ items: [item], listed, rules, authority: null, observed: [null], askedPrice: 100 });
    expect(r.verdict).toBe('below_floor');
    expect(r.configured).toBe(true);
    expect(r.authorityNote).toBeNull();
    expect(r.rows[0]).toMatchObject({ listPrice: 140, floorPrice: 105, rule: 'floor' });
    expect(priceCheck({ items: [item], listed, rules, authority: null, observed: [null], askedPrice: 110 }).verdict).toBe('ok');
  });

  it('authority: discount above the max → needs_approval; asked price below list × (1 − max) too', () => {
    const listed = [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', listPrice: 100, currency: 'INR' }];
    const authority = { maxDiscountPercent: 10, autoApprovalDiscountPercent: 5, approvalRequiredAmount: null };
    expect(priceCheck({ items: [item], listed, rules: [], authority, observed: [null], discountPercent: 15 }).verdict).toBe('needs_approval');
    expect(priceCheck({ items: [item], listed, rules: [], authority, observed: [null], discountPercent: 8 }).verdict).toBe('ok');
    expect(priceCheck({ items: [item], listed, rules: [], authority, observed: [null], askedPrice: 85 }).verdict).toBe('needs_approval');
  });

  it('export branch: FOB carried on the row', () => {
    const listed = [{ productId: 'p1', name: 'Makrana White', unit: 'sqft', listPrice: 100, currency: 'INR', exportFob: 14 }];
    const r = priceCheck({ items: [item], listed, rules: [], authority: null, observed: [null] });
    expect(r.rows[0].exportFob).toBe(14);
    expect(r.verdict).toBe('ok');
  });
});
