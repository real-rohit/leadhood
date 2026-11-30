import {
  addDays,
  briefSearch,
  expectedCtr,
  searchOverview,
  searchTitle,
  syncRange,
  usableProperties,
  weeklyDrops,
  type StatRow,
} from './search-console.util.js';

const END = '2026-10-26';
/** One row a day for `days` days ending at END. */
const daily = (
  kind: 'page' | 'query',
  key: string,
  days: number,
  clicks: number,
  impressions: number,
  position: number,
  offset = 0,
): StatRow[] =>
  Array.from({ length: days }, (_, i) => ({
    date: addDays(END, -(i + offset)),
    kind,
    key,
    clicks,
    impressions,
    position,
  }));

describe('Google search numbers (G7.4)', () => {
  it('reads up to two days ago: 16 weeks the first time, the last 10 days after', () => {
    const now = new Date('2026-10-28T09:00:00Z');
    expect(syncRange(now, null)).toEqual({
      startDate: '2026-07-07',
      endDate: '2026-10-26',
    });
    expect(syncRange(now, new Date())).toEqual({
      startDate: '2026-10-17',
      endDate: '2026-10-26',
    });
  });

  it('compares the last 28 days with the 28 before, weighting position by impressions', () => {
    const rows = [
      ...daily('page', 'https://stone.test/', 28, 2, 40, 4),
      ...daily('page', 'https://stone.test/granite', 28, 1, 10, 9),
      ...daily('page', 'https://stone.test/', 28, 1, 40, 6, 28),
      ...daily('query', 'marble kishangarh', 28, 2, 30, 3),
    ];
    const o = searchOverview(rows);
    expect(o.endDate).toBe(END);
    expect(o.current).toEqual({
      clicks: 84,
      impressions: 1400,
      ctr: 0.06,
      position: 5,
    });
    expect(o.previous).toMatchObject({
      clicks: 28,
      impressions: 1120,
      position: 6,
    });
    expect(o.topPages.map((p) => p.key)).toEqual([
      'https://stone.test/',
      'https://stone.test/granite',
    ]);
    expect(o.topQueries[0]).toMatchObject({
      key: 'marble kishangarh',
      clicks: 56,
    });
    expect(o.daily).toHaveLength(90);
    expect(o.daily.at(-1)).toEqual({ date: END, clicks: 3, impressions: 50 });
  });

  it('finds pages Google shows high up that few people click', () => {
    const rows = [
      // Position 2, 600 impressions, 3 clicks: about 87 clicks missed.
      ...daily('page', 'https://stone.test/statuario', 20, 0, 30, 2),
      ...daily('page', 'https://stone.test/statuario', 3, 1, 0, 2, 20),
      // Clicked as expected.
      ...daily('page', 'https://stone.test/', 20, 5, 30, 2),
      // Page three: not a title problem.
      ...daily('page', 'https://stone.test/blog', 20, 0, 50, 25),
    ];
    const low = searchOverview(rows).lowClickPages;
    expect(low.map((p) => p.key)).toEqual(['https://stone.test/statuario']);
    expect(low[0]).toMatchObject({
      clicks: 3,
      impressions: 600,
      expectedCtr: 0.15,
      missedClicks: 87,
    });
    expect(expectedCtr(0.6)).toBe(0.28);
    expect(expectedCtr(40)).toBe(0.02);
  });

  it('lists searches just off page one', () => {
    const rows = [
      ...daily('page', 'https://stone.test/', 1, 1, 1, 1),
      ...daily('query', 'granite price', 10, 0, 5, 12),
      ...daily('query', 'stone expert', 10, 3, 5, 1),
      ...daily('query', 'rare search', 2, 0, 5, 12),
    ];
    expect(searchOverview(rows).nearPageOne.map((q) => q.key)).toEqual([
      'granite price',
    ]);
  });

  it('raises a drop only for real falls, not small numbers moving', () => {
    const rows = [
      ...daily('page', 'https://stone.test/', 7, 1, 20, 3),
      ...daily('page', 'https://stone.test/', 7, 4, 20, 3, 7),
      ...daily('page', 'https://stone.test/tiny', 7, 0, 5, 3),
      ...daily('page', 'https://stone.test/tiny', 7, 1, 5, 3, 7),
    ];
    const drops = weeklyDrops(rows, END);
    expect(drops.site).toEqual({ key: 'site', clicks: 7, previousClicks: 35 });
    expect(drops.pages).toEqual([
      { key: 'https://stone.test/', clicks: 7, previousClicks: 28 },
    ]);
    expect(
      weeklyDrops(daily('page', 'https://stone.test/', 14, 2, 20, 3), END),
    ).toEqual({ site: null, pages: [] });
  });

  it('puts the checked website first and leaves out sites the person only claimed', () => {
    const sites = [
      { siteUrl: 'https://other.test/', permissionLevel: 'siteOwner' },
      { siteUrl: 'sc-domain:stone.test', permissionLevel: 'siteFullUser' },
      {
        siteUrl: 'https://claimed.test/',
        permissionLevel: 'siteUnverifiedUser',
      },
    ];
    expect(
      usableProperties(sites, 'https://www.stone.test/').map((s) => s.siteUrl),
    ).toEqual(['sc-domain:stone.test', 'https://other.test/']);
  });

  it('gives the brief last week against the week before', () => {
    const rows = [
      ...daily('page', 'https://stone.test/', 7, 1, 20, 3),
      ...daily('page', 'https://stone.test/', 7, 4, 20, 3, 7),
      ...daily('query', 'marble', 7, 1, 10, 2),
    ];
    expect(briefSearch(rows)).toEqual({
      clicks: 7,
      previousClicks: 28,
      impressions: 140,
      topQuery: 'marble',
      droppedPages: ['https://stone.test/'],
    });
    expect(briefSearch([])).toBeNull();
  });

  it('drafts a title from what people search, without promising what the page may not have', () => {
    expect(searchTitle('black galaxy granite price', 'Stone Expert')).toBe(
      'Black galaxy granite | Stone Expert',
    );
    expect(searchTitle('best marble shop near me', 'Stone Expert')).toBe(
      'Marble shop | Stone Expert',
    );
    expect(searchTitle('price', 'Stone Expert')).toBeNull();
    expect(searchTitle('stone expert', 'Stone Expert')).toBeNull();
  });
});
