import {
  calendarWeeks,
  istDay,
  refreshReasons,
  shareCaption,
  weekStart,
} from './site-blog-plan.util.js';

describe('blog calendar (G9.3)', () => {
  it('uses Indian days and Monday weeks', () => {
    expect(istDay(new Date('2026-11-01T20:00:00Z'))).toBe('2026-11-02');
    expect(weekStart('2026-11-01')).toBe('2026-10-26'); // a Sunday
    expect(weekStart('2026-11-02')).toBe('2026-11-02');
  });

  it('places posts in weeks and flags weeks short of the target', () => {
    const now = new Date('2026-11-04T06:00:00Z'); // Wednesday
    const { weeks, unplanned } = calendarWeeks(
      [
        {
          id: 'a',
          title: 'Out last week',
          state: 'published',
          publishedAt: new Date('2026-10-28T06:00:00Z'),
          plannedFor: null,
        },
        {
          id: 'b',
          title: 'Planned',
          state: 'draft',
          publishedAt: null,
          plannedFor: '2026-11-06',
        },
        {
          id: 'c',
          title: 'Scheduled',
          state: 'scheduled',
          publishedAt: new Date('2026-11-12T04:00:00Z'),
          plannedFor: null,
        },
        {
          id: 'd',
          title: 'Someday',
          state: 'draft',
          publishedAt: null,
          plannedFor: null,
        },
      ],
      now,
      1,
    );
    expect(weeks).toHaveLength(8);
    const byStart = Object.fromEntries(weeks.map((w) => [w.start, w]));
    expect(byStart['2026-10-26'].posts.map((p) => p.id)).toEqual(['a']);
    expect(byStart['2026-10-26'].short).toBe(false); // past weeks are never "short"
    expect(byStart['2026-11-02']).toMatchObject({
      current: true,
      short: false,
    });
    expect(byStart['2026-11-09'].posts[0]).toMatchObject({
      id: 'c',
      state: 'scheduled',
    });
    expect(byStart['2026-11-16'].short).toBe(true);
    expect(unplanned).toEqual([{ id: 'd', title: 'Someday' }]);
    expect(calendarWeeks([], now, 0).weeks.some((w) => w.short)).toBe(false);
  });
});

describe('refresh hints (G9.3)', () => {
  const now = new Date('2026-11-04T00:00:00Z');
  const post = {
    updatedAt: new Date('2026-08-01T00:00:00Z'),
    publishedAt: new Date('2026-08-01T00:00:00Z'),
    text: 'Our Kota Blue slabs suit verandas',
  };

  it('notices falling clicks and changed products', () => {
    expect(
      refreshReasons(post, {
        clicks: { before: 40, now: 12 },
        products: [
          { name: 'Kota Blue', updatedAt: new Date('2026-10-01Z') },
          { name: 'Kota Blue', updatedAt: new Date('2026-07-01Z') },
          { name: 'Black Galaxy', updatedAt: new Date('2026-10-01Z') },
        ],
        now,
      }),
    ).toEqual([
      { kind: 'clicks', before: 40, now: 12 },
      {
        kind: 'product',
        product: 'Kota Blue',
        changedAt: '2026-10-01T00:00:00.000Z',
      },
    ]);
  });

  it('stays quiet for small numbers, recent edits, and flags a year-old post', () => {
    expect(
      refreshReasons(post, {
        clicks: { before: 6, now: 0 },
        products: [],
        now,
      }),
    ).toEqual([]);
    expect(
      refreshReasons(
        { ...post, updatedAt: new Date('2026-10-20Z') },
        { clicks: { before: 40, now: 5 }, products: [], now },
      ),
    ).toEqual([]);
    expect(
      refreshReasons(
        { ...post, updatedAt: new Date('2025-10-01Z') },
        { products: [], now },
      ),
    ).toEqual([{ kind: 'age', months: 13 }]);
  });

  it('writes a share caption', () => {
    expect(
      shareCaption({
        title: 'Kota care',
        excerpt: 'Seal it yearly.',
        url: 'https://x.test/blog/kota',
      }),
    ).toBe(
      'Kota care\n\nSeal it yearly.\n\nRead it here: https://x.test/blog/kota',
    );
  });
});
