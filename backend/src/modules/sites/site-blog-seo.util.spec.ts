import {
  blogPathOf,
  mergeSuggestions,
  searchesByPost,
  writeSuggestions,
} from './site-blog-seo.util.js';

const row = (
  query: string,
  page: string,
  impressions: number,
  position = 5,
  clicks = 0,
) => ({
  query,
  page,
  clicks,
  impressions,
  weighted: impressions * position,
});

describe('blog search numbers (G9.6)', () => {
  it('finds the post of a page address', () => {
    expect(blogPathOf('https://s.test/blog/kota-care/')).toBe(
      '/blog/kota-care',
    );
    expect(blogPathOf('https://x.test/site/s/blog/kota-care')).toBe(
      '/blog/kota-care',
    );
    expect(blogPathOf('https://s.test/blog/tag/granite')).toBeNull();
    expect(blogPathOf('https://s.test/products')).toBeNull();
  });

  it('adds up searches per post', () => {
    const out = searchesByPost([
      row('a', 'https://s.test/blog/x', 30, 4, 2),
      row('a', 'https://s.test/blog/x/', 10, 8, 1),
      row('b', 'https://s.test/blog/x', 20, 10),
    ]);
    expect(out.get('/blog/x')).toEqual({
      clicks: 3,
      impressions: 60,
      position: 6.7,
      searches: [
        { query: 'a', clicks: 3, impressions: 40, position: 5 },
        { query: 'b', clicks: 0, impressions: 20, position: 10 },
      ],
    });
  });

  it('suggests merging posts that compete for one search, once per pair', () => {
    const rows = [
      row('kota care', 'https://s.test/blog/a', 100),
      row('kota care', 'https://s.test/blog/b', 40),
      row('kota sealing', 'https://s.test/blog/a', 50),
      row('kota sealing', 'https://s.test/blog/b', 30),
      row('granite', 'https://s.test/blog/a', 100),
      row('granite', 'https://s.test/blog/c', 10), // too small a share
    ];
    expect(mergeSuggestions(rows)).toEqual([
      {
        query: 'kota care',
        posts: [
          { path: '/blog/a', impressions: 100, position: 5 },
          { path: '/blog/b', impressions: 40, position: 5 },
        ],
      },
    ]);
  });

  it('suggests writing about searches no post covers', () => {
    expect(
      writeSuggestions(
        [
          { key: 'granite kitchen top', impressions: 90, position: 11.24 },
          { key: 'kota stone price', impressions: 50, position: null },
        ],
        [{ title: 'Granite kitchen tops', tags: [] }],
      ),
    ).toEqual([{ query: 'kota stone price', impressions: 50, position: 15 }]);
  });
});
