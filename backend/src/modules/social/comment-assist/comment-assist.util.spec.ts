import {
  cleanCommentDrafts,
  cleanHashtag,
  cleanPostLink,
  mergeCommentAssistSettings,
  readCommentAssistSettings,
  startOfIndiaDay,
} from './comment-assist.util.js';

describe('comment assist rules', () => {
  it('cleans Instagram links to one link per post', () => {
    expect(
      cleanPostLink('https://www.instagram.com/reel/C9abcDEF12/?igsh=xyz'),
    ).toEqual({
      platform: 'instagram',
      permalink: 'https://www.instagram.com/p/C9abcDEF12/',
      code: 'C9abcDEF12',
    });
    expect(
      cleanPostLink('https://instagram.com/shop.name/p/C9abcDEF12')?.permalink,
    ).toBe('https://www.instagram.com/p/C9abcDEF12/');
    expect(cleanPostLink('https://www.instagram.com/shop.name/')).toBeNull();
  });

  it('keeps the Facebook parameters that name a post and drops tracking', () => {
    expect(
      cleanPostLink(
        'https://m.facebook.com/permalink.php?story_fbid=123&id=456&mibextid=abc',
      )?.permalink,
    ).toBe('https://www.facebook.com/permalink.php?story_fbid=123&id=456');
    expect(cleanPostLink('https://www.facebook.com/')).toBeNull();
    expect(cleanPostLink('https://example.com/p/abc')).toBeNull();
    expect(cleanPostLink('not a link')).toBeNull();
  });

  it('reads settings with safe defaults and limits', () => {
    expect(readCommentAssistSettings(undefined)).toEqual({
      enabled: false,
      hashtags: [],
      includeCompetitors: true,
      dailyLimit: 25,
      guidance: '',
    });
    const s = readCommentAssistSettings({
      enabled: true,
      hashtags: ['#Marble Floor', 'marblefloor', '#'],
      dailyLimit: 500,
    });
    expect(s.hashtags).toEqual(['marblefloor']);
    expect(s.dailyLimit).toBe(40);
    expect(cleanHashtag('#HomeInterior')).toBe('homeinterior');
  });

  it('changes only the given settings', () => {
    const saved = {
      enabled: true,
      hashtags: ['granite'],
      dailyLimit: 30,
      guidance: 'no prices',
    };
    expect(mergeCommentAssistSettings(saved, { dailyLimit: 20 })).toEqual({
      enabled: true,
      hashtags: ['granite'],
      includeCompetitors: true,
      dailyLimit: 20,
      guidance: 'no prices',
    });
  });

  it('drops drafts that sell, repeat or carry emojis', () => {
    const drafts = cleanCommentDrafts(
      {
        comment: true,
        drafts: [
          '"Bookmatched Statuario looks best with a matte sealer near the kitchen 😍 #marble"',
          'DM us for the best price!',
          'Visit www.example.com for more',
          'Call 98290 12345 today',
          'We used this same white in a lobby last year.',
        ],
        reason: '',
      },
      ['we used this same white in a lobby last year.'],
    );
    expect(drafts).toEqual([
      'Bookmatched Statuario looks best with a matte sealer near the kitchen',
    ]);
    expect(
      cleanCommentDrafts({ comment: false, drafts: ['x'], reason: 'sad post' }),
    ).toBeNull();
    expect(
      cleanCommentDrafts({
        comment: true,
        drafts: ['Check out our page'],
        reason: '',
      }),
    ).toBeNull();
  });

  it('starts the day at midnight India time', () => {
    // 2026-11-10 20:00 UTC is 11 Nov 01:30 IST → the day starts 10 Nov 18:30 UTC.
    expect(
      startOfIndiaDay(new Date('2026-11-10T20:00:00Z')).toISOString(),
    ).toBe('2026-11-10T18:30:00.000Z');
    expect(
      startOfIndiaDay(new Date('2026-11-10T10:00:00Z')).toISOString(),
    ).toBe('2026-11-09T18:30:00.000Z');
  });
});
