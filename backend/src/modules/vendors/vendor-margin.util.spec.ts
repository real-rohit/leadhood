import { catalogDescription, catalogState, marginNumber, resolveMargin, sellingPrice } from './vendor-margin.util.js';

describe('vendor margin', () => {
  it('parses margin input', () => {
    expect(marginNumber('20%')).toBe(20);
    expect(marginNumber('₹1,500')).toBe(1500);
    expect(marginNumber(-1)).toBeNull();
    expect(marginNumber('abc')).toBeNull();
    expect(marginNumber(1001, 1000)).toBeNull();
    expect(marginNumber('')).toBeNull();
  });

  it('prices: rate x (1 + pct) + fixed, rounded to a whole number', () => {
    expect(sellingPrice(100, { pct: 20, fixed: 0 })).toBe(120);
    expect(sellingPrice('120', { pct: 15, fixed: 5 })).toBe(143);
    expect(sellingPrice(33.33, { pct: 10, fixed: 0 })).toBe(37);
    expect(sellingPrice(119, { pct: 20, fixed: 0 })).toBe(143);
    expect(sellingPrice(110, { pct: 12.5, fixed: 0.4 })).toBe(124);
    expect(sellingPrice(0.2, { pct: 10, fixed: 0 })).toBe(0.22);
    expect(sellingPrice(100, { pct: 0, fixed: 0 })).toBe(100);
  });

  it('no price without a rate above zero', () => {
    expect(sellingPrice(null, { pct: 20, fixed: 0 })).toBeNull();
    expect(sellingPrice('0', { pct: 20, fixed: 0 })).toBeNull();
    expect(sellingPrice('abc', { pct: 20, fixed: 0 })).toBeNull();
  });

  it('margin order: item, request, org default, none', () => {
    const org = { pct: 10, fixed: 0 };
    expect(resolveMargin({ item: { pct: 30 }, request: { pct: 20 }, orgDefault: org })).toMatchObject({ pct: 30, fixed: 0, source: 'item' });
    expect(resolveMargin({ item: {}, request: { pct: 20, fixed: 5 }, orgDefault: org })).toMatchObject({ pct: 20, fixed: 5, source: 'request' });
    expect(resolveMargin({ request: {}, orgDefault: org })).toMatchObject({ pct: 10, source: 'org_default' });
    expect(resolveMargin({ orgDefault: { pct: 0, fixed: 0 } })).toMatchObject({ source: 'org_default' });
    expect(resolveMargin({})).toEqual({ pct: 0, fixed: 0, source: 'none' });
  });

  const base = { status: 'confirmed', rate: '100', catalogProductId: null, linkedIsOurs: false, catalogCost: null, catalogPublishedAt: null };
  it('catalog state', () => {
    expect(catalogState(base)).toBe('ready');
    expect(catalogState({ ...base, rate: null })).toBe('no_rate');
    expect(catalogState({ ...base, status: 'ai_draft' })).toBe('needs_confirm');
    expect(catalogState({ ...base, catalogProductId: 'p1' })).toBe('in_catalog');
    const pub = { ...base, catalogProductId: 'p1', linkedIsOurs: true, catalogCost: '100', catalogPublishedAt: new Date() };
    expect(catalogState(pub)).toBe('published');
    expect(catalogState({ ...pub, rate: '110' })).toBe('price_changed');
  });

  it('description has specs only, never vendor details', () => {
    expect(catalogDescription({ grade: 'A', sizes: '600x600', thickness: '18mm' })).toBe('Grade: A. Size: 600x600. Thickness: 18mm');
    expect(catalogDescription({})).toBe('');
  });
});
