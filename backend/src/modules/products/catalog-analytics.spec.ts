import {
  cleanCatalogBeacon,
  computeProductInterest,
  dailySeries,
  formatDuration,
  forwardedLinkIds,
  productsCsv,
  rankProducts,
  summarizeCatalogSessions,
  timelineLine,
  topProductIds,
  type SessionLite,
} from './catalog-analytics.js';
import { resolveRange } from './catalog-analytics.service.js';

const SID = '6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const P3 = '33333333-3333-4333-8333-333333333333';
const CAT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const session = (over: Partial<SessionLite> = {}): SessionLite => ({
  id: SID,
  catalogId: CAT,
  shareLinkId: null,
  leadId: null,
  visitorId: 'v_visitor1',
  device: 'mobile',
  activeMs: 60_000,
  products: {},
  searches: [],
  categories: [],
  actions: {},
  startedAt: new Date('2026-11-01T10:00:00Z'),
  lastSeenAt: new Date('2026-11-01T10:01:00Z'),
  ...over,
});

describe('cleanCatalogBeacon', () => {
  it('rejects bad session, visitor and token ids', () => {
    expect(cleanCatalogBeacon(null)).toBeNull();
    expect(cleanCatalogBeacon({ sessionId: 'x', visitorId: 'v_abcdefgh' })).toBeNull();
    expect(cleanCatalogBeacon({ sessionId: SID, visitorId: 'short' })).toBeNull();
    expect(cleanCatalogBeacon({ sessionId: SID, visitorId: 'v_abcdefgh', token: 'bad token!' })).toBeNull();
    expect(cleanCatalogBeacon({ sessionId: SID, visitorId: 'v_abcdefgh', token: 'short' })).toBeNull();
    expect(cleanCatalogBeacon({ sessionId: SID, visitorId: 'v_abcdefgh', token: 'abc123XYZ_-q' })!.token).toBe(
      'abc123XYZ_-q',
    );
    expect(cleanCatalogBeacon({ sessionId: SID, visitorId: 'v_abcdefgh', token: '' })!.token).toBeNull();
  });

  it('clamps numbers, drops bad product ids and dedupes terms', () => {
    const b = cleanCatalogBeacon({
      sessionId: SID,
      visitorId: 'v_abcdefgh',
      device: 'toaster',
      activeMs: 99 * 60 * 60 * 1000,
      products: { [P1]: { ms: -5, opens: 5000, media: 3 }, 'not-a-uuid': { ms: 1 }, [P2]: 'x' },
      searches: ['Statuario', ' statuario ', 'carrara', '', 5],
      categories: ['Italian Marble', 'italian marble'],
      actions: { share: 500, print: 0 },
    })!;
    expect(b.device).toBeNull();
    expect(b.activeMs).toBe(6 * 60 * 60 * 1000);
    expect(Object.keys(b.products)).toEqual([P1]);
    expect(b.products[P1]).toEqual({ ms: 0, opens: 999, media: 3 });
    expect(b.searches).toEqual(['statuario', 'carrara']);
    expect(b.categories).toEqual(['italian marble']);
    expect(b.actions).toEqual({ share: 99 });
  });

  it('keeps at most 30 terms and 500 products', () => {
    const searches = Array.from({ length: 50 }, (_, i) => `term${i}`);
    const products = Object.fromEntries(
      Array.from({ length: 600 }, (_, i) => [`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, { ms: 1, opens: 0, media: 0 }]),
    );
    const b = cleanCatalogBeacon({ sessionId: SID, visitorId: 'v_abcdefgh', searches, products })!;
    expect(b.searches).toHaveLength(30);
    expect(Object.keys(b.products)).toHaveLength(500);
  });
});

describe('timeline text and top products', () => {
  it('formats durations', () => {
    expect(formatDuration(45_000)).toBe('45s');
    expect(formatDuration(125_000)).toBe('2m 05s');
    expect(formatDuration(3_720_000)).toBe('1h 02m');
  });

  it('ranks products by ms + opens × 10 s and keeps only seen ones', () => {
    const top = topProductIds(
      {
        [P1]: { ms: 5000, opens: 0, media: 0 },
        [P2]: { ms: 1000, opens: 1, media: 0 }, // opened = seen, 11 s
        [P3]: { ms: 1500, opens: 0, media: 0 }, // not seen
      },
      3,
    );
    expect(top).toEqual([P2, P1]);
  });

  it('builds the timeline line', () => {
    expect(timelineLine('Italian Marble', 125_000, ['Statuario', 'Carrara'])).toBe(
      'Opened catalogue "Italian Marble" · 2m 05s · looked at Statuario, Carrara',
    );
    expect(timelineLine('Italian Marble', 4000, [])).toBe('Opened catalogue "Italian Marble" · 4s');
  });
});

describe('summarizeCatalogSessions', () => {
  const meta = [
    { id: P1, name: 'Statuario' },
    { id: P2, name: 'Carrara' },
    { id: P3, name: 'Botticino' },
  ];
  const rows = [
    session({
      id: 'a',
      leadId: 'lead-1',
      shareLinkId: 'link-1',
      visitorId: 'v_one11111',
      activeMs: 120_000,
      products: { [P1]: { ms: 20_000, opens: 1, media: 2 }, [P2]: { ms: 1000, opens: 0, media: 0 } },
      searches: ['statuario'],
      actions: { share: 1 },
    }),
    session({
      id: 'b',
      shareLinkId: 'link-1',
      visitorId: 'v_two22222',
      activeMs: 60_000,
      products: { [P1]: { ms: 4000, opens: 0, media: 0 } },
      searches: ['statuario', 'onyx'],
      actions: { print: 2 },
    }),
  ];
  const s = summarizeCatalogSessions(rows, meta, { sent: 4, opened: 1 });

  it('adds up totals', () => {
    expect(s.totals).toMatchObject({
      linksSent: 4,
      linksOpened: 1,
      openRatePct: 25,
      visits: 2,
      visitors: 2,
      leadsReached: 1,
      avgActiveMs: 90_000,
      shares: 1,
      prints: 2,
    });
  });

  it('counts seen %, averages and lists unseen products', () => {
    const p1 = s.products.find((p) => p.id === P1)!;
    expect(p1).toMatchObject({ visits: 2, visitsPct: 100, avgMs: 12_000, opens: 1, media: 2 });
    expect(s.products[0].id).toBe(P1);
    // P2 had 1 s only: not seen. P3 never appeared.
    expect(s.unseenProducts.map((p) => p.id).sort()).toEqual([P2, P3].sort());
  });

  it('counts searches and flags a forwarded link', () => {
    expect(s.searches[0]).toEqual({ term: 'statuario', count: 2 });
    expect(forwardedLinkIds(rows).has('link-1')).toBe(true);
    expect(s.visits.every((v) => v.anotherDevice)).toBe(true);
  });
});

describe('product interest', () => {
  it('scores seen, time, opens, media, lead multiplier and repeat days', () => {
    const anon = computeProductInterest([
      session({ products: { [P1]: { ms: 35_000, opens: 1, media: 9 } } }),
    ]).get(P1)!;
    // seen 1 + min(6, 3) + opened 3 + min(5, 9) = 12
    expect(anon.score).toBe(12);

    const lead = computeProductInterest([
      session({ leadId: 'l1', products: { [P1]: { ms: 35_000, opens: 1, media: 9 } } }),
    ]).get(P1)!;
    expect(lead.score).toBe(18);

    const repeat = computeProductInterest([
      session({ id: 'a', startedAt: new Date('2026-11-01T10:00:00Z'), products: { [P1]: { ms: 2000, opens: 0, media: 0 } } }),
      session({ id: 'b', startedAt: new Date('2026-11-02T10:00:00Z'), products: { [P1]: { ms: 2000, opens: 0, media: 0 } } }),
    ]).get(P1)!;
    expect(repeat.score).toBe(1 + 1 + 3); // two seen visits + one repeat-day bonus

    // Same day does not earn the bonus.
    const sameDay = computeProductInterest([
      session({ id: 'a', products: { [P1]: { ms: 2000, opens: 0, media: 0 } } }),
      session({ id: 'b', products: { [P1]: { ms: 2000, opens: 0, media: 0 } } }),
    ]).get(P1)!;
    expect(sameDay.score).toBe(2);
  });

  it('ranks, shows trend, and finds skipped and ignored products', () => {
    const meta = [
      { id: P1, name: 'Statuario' },
      { id: P2, name: 'Carrara' },
      { id: P3, name: 'Botticino' },
    ];
    const cur: SessionLite[] = Array.from({ length: 10 }, (_, i) =>
      session({
        id: `c${i}`,
        visitorId: `v_visitor${i}`,
        products: {
          [P1]: { ms: 12_000, opens: 1, media: 0 },
          [P2]: { ms: 3000, opens: 0, media: 0 },
        },
      }),
    );
    const prev: SessionLite[] = [session({ id: 'p0', products: { [P1]: { ms: 12_000, opens: 1, media: 0 } } })];
    const inCatalog = new Set([P1, P2, P3]);

    const ranked = rankProducts(cur, prev, meta, inCatalog, 'score');
    expect(ranked.map((r) => r.id)).toEqual([P1, P2]);
    expect(ranked[0]).toMatchObject({ rank: 1, visits: 10, viewRatePct: 100 });
    expect(ranked[0].trendPct).toBe(900); // 10 visits × 5 vs 1 visit × 5
    expect(ranked[1].trendPct).toBeNull(); // nothing to compare with

    expect(rankProducts(cur, prev, meta, inCatalog, 'skipped').map((r) => r.id)).toEqual([P2]);
    expect(rankProducts(cur, prev, meta, inCatalog, 'ignored').map((r) => r.id)).toEqual([P3]);
    expect(rankProducts(cur, prev, meta, inCatalog, 'rising')[0].id).toBe(P2); // new = unbounded growth
  });

  it('does not call products ignored while there are too few visits', () => {
    const meta = [{ id: P3, name: 'Botticino' }];
    expect(rankProducts([session()], [], meta, new Set([P3]), 'ignored')).toEqual([]);
  });
});

describe('ranges, series and csv', () => {
  it('resolves days, custom ranges and all time', () => {
    const now = new Date('2026-11-04T00:00:00Z');
    const r = resolveRange({ days: '7' }, now);
    expect(r.days).toBe(7);
    expect(r.prevTo).toEqual(r.from);
    expect(resolveRange({ days: '9999' }, now).days).toBe(365);
    expect(resolveRange({}, now)).toMatchObject({ from: null, days: null });
    expect(resolveRange({ from: '2026-10-01', to: '2026-10-10' }, now).days).toBe(10);
  });

  it('fills a daily series with zero days', () => {
    const now = new Date('2026-11-04T12:00:00Z');
    const s = dailySeries(
      [{ at: new Date('2026-11-04T01:00:00Z') }, { at: new Date('2026-11-02T01:00:00Z') }],
      [{ at: new Date('2026-11-04T05:00:00Z') }],
      3,
      now,
    );
    expect(s).toEqual([
      { day: '2026-11-02', visits: 1, linksSent: 0 },
      { day: '2026-11-03', visits: 0, linksSent: 0 },
      { day: '2026-11-04', visits: 1, linksSent: 1 },
    ]);
  });

  it('quotes csv cells and guards formulas', () => {
    const csv = productsCsv([
      { id: P1, name: '=cmd("x"), "big"', image: null, score: 1, rank: 1, trendPct: null, visits: 1, viewRatePct: 10, leads: 0, avgMs: 2500, opens: 0, media: 0, catalogIds: [] },
    ]);
    expect(csv.split('\n')[1]).toBe('1,"\'=cmd(""x""), ""big""",1,,1,10,0,3,0,0');
  });
});
