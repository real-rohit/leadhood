import { splitBySite, subdomainOf } from './search-split.util.js';

describe('splitting Leadhood Search Console by site (G9.6)', () => {
  it('reads the site from a page address', () => {
    expect(subdomainOf('https://stone.sites.test/blog/x', 'sites.test')).toBe(
      'stone',
    );
    expect(subdomainOf('https://a.b.sites.test/', 'sites.test')).toBeNull();
    expect(subdomainOf('https://sites.test/', 'sites.test')).toBeNull();
    expect(subdomainOf('https://stone.other.test/', 'sites.test')).toBeNull();
  });

  it('gives each site its pages, page+search rows and search totals', () => {
    const out = splitBySite(
      [
        {
          keys: ['2026-10-01', 'https://a.sites.test/'],
          clicks: 2,
          impressions: 10,
          position: 3,
        },
        {
          keys: ['2026-10-01', 'https://b.sites.test/x'],
          clicks: 1,
          impressions: 5,
          position: 1,
        },
        {
          keys: ['2026-10-01', 'https://elsewhere.test/'],
          clicks: 9,
          impressions: 9,
          position: 1,
        },
      ],
      [
        {
          keys: ['2026-10-01', 'https://a.sites.test/', 'kota'],
          clicks: 1,
          impressions: 6,
          position: 2,
        },
        {
          keys: ['2026-10-01', 'https://a.sites.test/p', 'kota'],
          clicks: 1,
          impressions: 2,
          position: 6,
        },
      ],
      'sites.test',
    );
    expect([...out.keys()].sort()).toEqual(['a', 'b']);
    const a = out.get('a')!;
    expect(a.filter((r) => r.kind === 'page')).toHaveLength(1);
    expect(a.filter((r) => r.kind === 'pq').map((r) => r.key)).toEqual([
      'kota\thttps://a.sites.test/',
      'kota\thttps://a.sites.test/p',
    ]);
    expect(a.find((r) => r.kind === 'query')).toEqual({
      date: '2026-10-01',
      kind: 'query',
      key: 'kota',
      clicks: 2,
      impressions: 8,
      position: 3,
    });
  });
});
