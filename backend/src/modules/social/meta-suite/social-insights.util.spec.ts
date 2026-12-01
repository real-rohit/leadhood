import {
  bestTimes,
  cleanHashtag,
  dailyValues,
  hashtagCounts,
  localWeekdayHour,
  topPosts,
  type InsightPost,
} from './social-insights.util.js';

const post = (postedAt: string, engagement: number, extra: Partial<InsightPost> = {}): InsightPost => ({
  channel: 'instagram',
  accountName: 'shop',
  id: `${postedAt}-${engagement}`,
  caption: '',
  type: 'IMAGE',
  permalink: null,
  thumbnailUrl: null,
  postedAt,
  reach: null,
  views: null,
  likes: engagement,
  comments: 0,
  shares: 0,
  saves: 0,
  engagement,
  ...extra,
});

describe('social insights util', () => {
  it('reads weekday and hour in the business timezone', () => {
    // Tuesday 20:30 UTC is Wednesday 02:00 in India.
    expect(localWeekdayHour(new Date('2026-11-10T20:30:00Z'), 'Asia/Kolkata')).toEqual({ weekday: 3, hour: 2 });
    expect(localWeekdayHour(new Date('2026-11-10T20:30:00Z'), 'Not/AZone')).toEqual({ weekday: 2, hour: 20 });
  });

  it('gives no best time until there are enough posts', () => {
    const out = bestTimes([post('2026-11-02T05:00:00Z', 10)], 'Asia/Kolkata');
    expect(out.enough).toBe(false);
    expect(out.slots).toEqual([]);
    expect(out.basedOnPosts).toBe(1);
  });

  it('prefers a slot that worked several times over one lucky post', () => {
    const posts = [
      // Monday 10:xx IST (04:30 UTC), four solid posts
      post('2026-11-02T04:40:00Z', 40),
      post('2026-11-09T04:45:00Z', 44),
      post('2026-11-16T04:50:00Z', 42),
      post('2026-11-23T04:35:00Z', 46),
      // Friday 19:xx IST, one lucky post
      post('2026-11-06T13:40:00Z', 50),
      // weak ones elsewhere
      post('2026-11-04T08:00:00Z', 2),
      post('2026-11-05T08:00:00Z', 3),
      post('2026-11-07T08:00:00Z', 1),
    ];
    const out = bestTimes(posts, 'Asia/Kolkata');
    expect(out.enough).toBe(true);
    expect(out.slots[0]).toEqual({ weekday: 1, hour: 10, posts: 4, avgEngagement: 43 });
    expect(out.slots[1]).toMatchObject({ weekday: 5, hour: 19, posts: 1 });
    expect(out.byWeekday[1]).toBe(43);
    expect(out.byWeekday[0]).toBeNull();
    expect(out.byHour[10]).toBe(43);
  });

  it('sorts top posts by engagement, then reach', () => {
    const list = topPosts(
      [post('2026-11-01T00:00:00Z', 5, { id: 'a', reach: 10 }), post('2026-11-01T00:00:00Z', 9, { id: 'b' }), post('2026-11-01T00:00:00Z', 5, { id: 'c', reach: 90 })],
      2,
    );
    expect(list.map((p) => p.id)).toEqual(['b', 'c']);
  });

  it('maps Meta daily values to the day they measure', () => {
    expect(
      dailyValues([
        { value: 12, end_time: '2026-11-03T08:00:00+0000' },
        { value: '7', end_time: '2026-11-04T08:00:00+0000' },
        { value: 3 },
      ]),
    ).toEqual({ '2026-11-02': 12, '2026-11-03': 7 });
  });

  it('counts hashtags once per caption and cleans typed hashtags', () => {
    expect(hashtagCounts(['#Granite #granite slab #kitchen', 'New #granite stock', 'no tags'])).toEqual([
      { tag: 'granite', count: 2 },
      { tag: 'kitchen', count: 1 },
    ]);
    expect(cleanHashtag(' #Granite Slabs ')).toBe('graniteslabs');
    expect(cleanHashtag('#a')).toBeNull();
    expect(cleanHashtag('bad-tag!')).toBeNull();
    expect(cleanHashtag(5)).toBeNull();
  });
});
