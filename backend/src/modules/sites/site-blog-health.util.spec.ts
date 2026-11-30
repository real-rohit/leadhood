import {
  addLinkInHtml,
  linkPlace,
  outsideLinks,
  decayingPosts,
  linkGraph,
  matchesKeyphrase,
  postHrefs,
  sameKeyphrase,
  weekStarts,
  weeklySeries,
} from './site-blog-health.util.js';

const post = (
  id: string,
  slug: string,
  body = '',
  kp: string | null = null,
) => ({
  id,
  slug,
  title: `Post ${id}`,
  bodyHtml: body,
  focusKeyphrase: kp,
});

describe('G10.7 blog health', () => {
  it('splits links into own pages and other sites (WhatsApp buttons and anchors left out)', () => {
    expect(
      postHrefs(
        '<a href="/blog/b/">b</a> <a href="https://stone.ventaiq.si/products?x=1">p</a> <a href="https://other.test/x">o</a> <a href="#faq">f</a> <a href="https://api.test/api/r/AB12">wa</a> <a href="tel:1">t</a>',
        ['stone.ventaiq.si'],
      ),
    ).toEqual({ internal: ['/blog/b', '/products'], external: 1 });
  });

  it('counts links in and out of each post; one post linking twice counts once', () => {
    const graph = linkGraph(
      [
        post(
          'a',
          'a',
          '<a href="/blog/b">b</a><a href="/blog/b">again</a><a href="https://x.test">x</a>',
        ),
        post('b', 'b', '<a href="/blog/b">self</a>'),
        post('c', 'c'),
      ],
      [],
    );
    expect(graph).toEqual({
      a: { in: [], outInternal: 2, outExternal: 1 },
      b: { in: ['a'], outInternal: 1, outExternal: 0 },
      c: { in: [], outInternal: 0, outExternal: 0 },
    });
  });

  it('matches searches to a keyphrase', () => {
    expect(matchesKeyphrase('Granite Kitchen Top', 'granite kitchen top')).toBe(
      true,
    );
    expect(
      matchesKeyphrase('best granite kitchen top price', 'granite kitchen top'),
    ).toBe(true);
    expect(matchesKeyphrase('granite', 'granite kitchen top')).toBe(false);
    expect(
      matchesKeyphrase(
        'granite kitchen top cost in jaipur rajasthan',
        'granite kitchen top',
      ),
    ).toBe(false);
  });

  it('finds posts losing clicks (10+ before, 30% fewer now)', () => {
    const out = decayingPosts(
      [
        { id: 'a', title: 'A' },
        { id: 'b', title: 'B' },
        { id: 'c', title: 'C' },
      ],
      new Map([
        ['a', { now: 5, before: 20 }],
        ['b', { now: 8, before: 9 }],
        ['c', { now: 15, before: 20 }],
      ]),
    );
    expect(out).toEqual([
      { id: 'a', title: 'A', clicksNow: 5, clicksBefore: 20, change: -75 },
    ]);
  });

  it('groups posts set to the same keyphrase', () => {
    expect(
      sameKeyphrase([
        post('a', 'a', '', 'Granite  Kitchen'),
        post('b', 'b', '', 'granite kitchen'),
        post('c', 'c', '', 'marble'),
      ]),
    ).toEqual([{ query: 'Granite  Kitchen', ids: ['a', 'b'] }]);
  });

  it('makes a point for every week, with the keyphrase position', () => {
    const weeks = weekStarts('2026-10-28', 3);
    expect(weeks).toEqual(['2026-10-12', '2026-10-19', '2026-10-26']);
    const series = weeklySeries(
      [
        {
          week: '2026-10-19',
          query: 'granite kitchen top',
          clicks: 3,
          impressions: 10,
          weighted: 80,
        },
        {
          week: '2026-10-19',
          query: 'marble',
          clicks: 1,
          impressions: 10,
          weighted: 20,
        },
      ],
      weeks,
      'granite kitchen top',
    );
    expect(series[0]).toEqual({
      week: '2026-10-12',
      clicks: 0,
      impressions: 0,
      position: null,
      keyphrasePosition: null,
    });
    expect(series[1]).toEqual({
      week: '2026-10-19',
      clicks: 4,
      impressions: 20,
      position: 5,
      keyphrasePosition: 8,
    });
  });

  it('adds a link only where it can go (not in links, headings or captions)', () => {
    const html =
      '<h2>Granite kitchen top</h2><p>Many homes pick a <strong>granite kitchen top</strong> today. It lasts.</p><p><a href="/x">granite kitchen top</a></p>';
    expect(linkPlace(html, ['granite kitchen top'])).toEqual({
      phrase: 'granite kitchen top',
      sentence: 'Many homes pick a granite kitchen top today.',
    });
    expect(
      addLinkInHtml(html, 'Granite Kitchen Top', '/blog/g').html,
    ).toContain('<strong><a href="/blog/g">granite kitchen top</a></strong>');
    expect(
      addLinkInHtml(
        '<h2>granite kitchen top</h2>',
        'granite kitchen top',
        '/blog/g',
      ).changed,
    ).toBe(false);
    expect(
      linkPlace('<p>granite tops</p>', ['granite kitchen top']),
    ).toBeNull();
    expect(
      addLinkInHtml('<p>मार्बल फ़र्श अच्छा है</p>', 'मार्बल फ़र्श', '/blog/m')
        .html,
    ).toBe('<p><a href="/blog/m">मार्बल फ़र्श</a> अच्छा है</p>');
  });

  it('lists outside links and sources, not own pages or the WhatsApp button', () => {
    expect(
      outsideLinks(
        '<a href="https://other.test/a">a</a><a href="https://own.test/b">b</a><a href="https://api.test/api/r/X1">wa</a><sup data-source="https://src.test/s"></sup>',
        ['own.test'],
      ),
    ).toEqual(['https://other.test/a', 'https://src.test/s']);
  });
});
