import {
  linkedInCommentary,
  youtubeMetadata,
  SOCIAL_MAX_ATTEMPTS,
  absoluteFacebookUrl,
  countHashtags,
  isJpegMedia,
  isPermanentPublishError,
  isSocialApprover,
  nextRetryAt,
  publishErrorHint,
  rollupPostStatus,
  isSocialPlacement,
  validatePlacement,
  validatePostForChannels,
} from './social.util.js';

const jpg = {
  url: 'https://cdn/a.jpg',
  mediaType: 'image' as const,
  mimeType: 'image/jpeg',
};
const png = {
  url: 'https://cdn/b.png',
  mediaType: 'image' as const,
  mimeType: 'image/png',
};
const mp4 = {
  url: 'https://cdn/c.mp4',
  mediaType: 'video' as const,
  mimeType: 'video/mp4',
};

describe('social.util', () => {
  describe('validatePostForChannels', () => {
    it('needs at least one account', () => {
      expect(validatePostForChannels('hi', [], [])).toContain(
        'Pick at least one account to post to.',
      );
    });

    it('requires media on Instagram; PNG photos pass (converted to JPEG on publish)', () => {
      expect(
        validatePostForChannels('hi', [], [{ channel: 'instagram' }]),
      ).toEqual(['Instagram posts need at least one photo or video.']);
      expect(
        validatePostForChannels('hi', [png], [{ channel: 'instagram' }]),
      ).toEqual([]);
      expect(
        validatePostForChannels('hi', [jpg, mp4], [{ channel: 'instagram' }]),
      ).toEqual([]);
    });

    it('checks the Instagram caption against the per-target override', () => {
      const tags = Array.from({ length: 31 }, (_, i) => `#t${i}`).join(' ');
      expect(
        validatePostForChannels(
          'short',
          [jpg],
          [{ channel: 'instagram', captionOverride: tags }],
        ),
      ).toEqual(['Instagram allows at most 30 hashtags.']);
      expect(
        validatePostForChannels(
          'x'.repeat(2201),
          [jpg],
          [{ channel: 'instagram' }],
        ),
      ).toEqual(['Instagram captions are limited to 2200 characters.']);
    });

    it('allows text-only Facebook posts but not photo+video mixes', () => {
      expect(
        validatePostForChannels('Hello', [], [{ channel: 'facebook' }]),
      ).toEqual([]);
      expect(
        validatePostForChannels('  ', [], [{ channel: 'facebook' }]),
      ).toEqual(['Facebook posts need text or at least one photo/video.']);
      expect(
        validatePostForChannels('x', [jpg, mp4], [{ channel: 'facebook' }]),
      ).toEqual([
        'Facebook posts can have several photos or one video, not a mix.',
      ]);
      // PNG is fine on Facebook.
      expect(
        validatePostForChannels('x', [png, jpg], [{ channel: 'facebook' }]),
      ).toEqual([]);
    });

    it('caps media at 10 and de-duplicates messages across accounts', () => {
      const many = Array.from({ length: 11 }, () => jpg);
      const errors = validatePostForChannels('x', many, [
        { channel: 'facebook' },
        { channel: 'facebook' },
      ]);
      expect(errors).toEqual(['A post can have at most 10 photos/videos.']);
    });
  });

  it('detects JPEG from mime type or extension', () => {
    expect(isJpegMedia(jpg)).toBe(true);
    expect(isJpegMedia(png)).toBe(false);
    expect(
      isJpegMedia({ url: 'https://cdn/x.JPEG?v=1', mediaType: 'image' }),
    ).toBe(true);
    expect(isJpegMedia({ url: 'https://cdn/x.webp', mediaType: 'image' })).toBe(
      false,
    );
  });

  it('counts hashtags, not mid-word hashes', () => {
    expect(countHashtags('#a b #c d#e ##')).toBe(2);
  });

  describe('rollupPostStatus', () => {
    it.each([
      [['published', 'published'], 'published'],
      [['published', 'failed'], 'partially_published'],
      [['failed', 'failed'], 'failed'],
      [['published', 'pending'], 'publishing'],
      [['published', 'skipped'], 'published'],
      [['skipped'], 'failed'],
    ] as const)('%j → %s', (statuses, expected) => {
      expect(rollupPostStatus(statuses.map((status) => ({ status })))).toBe(
        expected,
      );
    });
  });

  it('backs off 2 then 10 minutes and stops at the attempt limit', () => {
    const now = new Date('2026-10-13T10:00:00Z');
    expect(nextRetryAt(1, now)?.toISOString()).toBe('2026-10-13T10:02:00.000Z');
    expect(nextRetryAt(2, now)?.toISOString()).toBe('2026-10-13T10:10:00.000Z');
    expect(nextRetryAt(SOCIAL_MAX_ATTEMPTS, now)).toBeNull();
  });

  it('classifies permission/token errors as permanent', () => {
    expect(
      isPermanentPublishError('(#200) Requires pages_manage_posts permission'),
    ).toBe(true);
    expect(
      isPermanentPublishError(
        'Error validating access token: Session has expired',
      ),
    ).toBe(true);
    expect(
      isPermanentPublishError('An unexpected error has occurred. Please retry'),
    ).toBe(false);
  });

  it('adds a reconnect hint to permission errors only', () => {
    expect(publishErrorHint('facebook', '(#200) not allowed')).toMatch(
      /pages_manage_posts/,
    );
    expect(publishErrorHint('instagram', 'Missing permission')).toMatch(
      /instagram_business_content_publish/,
    );
    expect(publishErrorHint('facebook', 'Timeout')).toBe('Timeout');
  });

  it('only owner/admin approve', () => {
    expect(isSocialApprover('owner')).toBe(true);
    expect(isSocialApprover('admin')).toBe(true);
    expect(isSocialApprover('manager')).toBe(false);
    expect(isSocialApprover(undefined)).toBe(false);
  });

  it('makes Facebook permalinks absolute', () => {
    expect(absoluteFacebookUrl('/page/videos/1/')).toBe(
      'https://www.facebook.com/page/videos/1/',
    );
    expect(absoluteFacebookUrl('https://fb.com/x')).toBe('https://fb.com/x');
    expect(absoluteFacebookUrl(null)).toBeNull();
  });
});

describe('LinkedIn and YouTube rules', () => {
  const video = { url: 'https://cdn/v.mp4', mediaType: 'video' as const };
  const photo = { url: 'https://cdn/a.jpg', mediaType: 'image' as const };

  it('YouTube needs one video and a title line', () => {
    expect(
      validatePostForChannels('Title', [video], [{ channel: 'youtube' }]),
    ).toEqual([]);
    expect(
      validatePostForChannels('Title', [photo], [{ channel: 'youtube' }]),
    ).toEqual(['YouTube needs exactly one video and no photos.']);
    expect(
      validatePostForChannels('#only #tags', [video], [{ channel: 'youtube' }]),
    ).toEqual([
      'YouTube needs a title: the first line of the text is used as the title.',
    ]);
  });

  it('LinkedIn takes text, photos or one video but not a mix, up to 3000 characters', () => {
    expect(
      validatePostForChannels('Hi', [], [{ channel: 'linkedin' }]),
    ).toEqual([]);
    expect(
      validatePostForChannels('Hi', [video, photo], [{ channel: 'linkedin' }]),
    ).toEqual([
      'LinkedIn posts can have several photos or one video, not a mix.',
    ]);
    expect(
      validatePostForChannels('x'.repeat(3001), [], [{ channel: 'linkedin' }]),
    ).toEqual(['LinkedIn posts are limited to 3000 characters.']);
  });

  it('builds a YouTube title from the first line, trimmed at a word under 100 characters', () => {
    const long = `${'word '.repeat(30)}end`;
    const meta = youtubeMetadata(`${long}\nmore #Tiles`);
    expect(meta.title.length).toBeLessThanOrEqual(100);
    expect(meta.title.endsWith('…')).toBe(true);
    expect(meta.tags).toEqual(['Tiles']);
  });

  it('escapes LinkedIn reserved characters and keeps hashtags clickable', () => {
    expect(linkedInCommentary('50% off @ store_1 [today] #Sale!')).toBe(
      '50% off \\@ store\\_1 \\[today\\] {hashtag|\\#|Sale}!',
    );
  });
});

describe('validatePlacement (Reel / Story rules)', () => {
  const fb = { channel: 'facebook' as const };
  const ig = { channel: 'instagram' as const };
  const vertical = { tags: ['9:16', 'video'], seconds: 42 };

  it('has no rules for the feed', () => {
    expect(validatePlacement('feed', [], [], null)).toEqual([]);
    expect(validatePlacement('feed', [jpg, mp4], [fb], null)).toEqual([]);
  });

  it('accepts a vertical 3-90 s video as a Reel', () => {
    expect(validatePlacement('reel', [mp4], [fb, ig], vertical)).toEqual([]);
    // A video with an unknown length is left to Meta.
    expect(
      validatePlacement('reel', [mp4], [ig], { tags: ['9:16'], seconds: null }),
    ).toEqual([]);
  });

  it('refuses a Reel that is not vertical, too short or too long', () => {
    expect(
      validatePlacement('reel', [mp4], [ig], {
        tags: ['16:9'],
        seconds: 30,
      })[0],
    ).toMatch(/vertical 9:16/);
    expect(
      validatePlacement('reel', [mp4], [ig], { tags: ['9:16'], seconds: 2 })[0],
    ).toMatch(/3 to 90 seconds/);
    expect(
      validatePlacement('reel', [mp4], [ig], {
        tags: ['9:16'],
        seconds: 120,
      })[0],
    ).toMatch(/120 seconds/);
  });

  it('refuses a photo or several files as a Reel', () => {
    expect(validatePlacement('reel', [jpg], [ig], vertical)[0]).toMatch(
      /needs a video/,
    );
    expect(validatePlacement('reel', [mp4, mp4], [ig], vertical)[0]).toMatch(
      /one video/,
    );
  });

  it('only allows Facebook and Instagram for a Reel or Story', () => {
    const errors = validatePlacement(
      'reel',
      [mp4],
      [ig, { channel: 'youtube' as const }],
      vertical,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/Facebook and Instagram/);
  });

  it('lets a draft be saved before the video is picked, but not submitted', () => {
    expect(validatePlacement('reel', [], [ig], null, { draft: true })).toEqual(
      [],
    );
    expect(validatePlacement('reel', [], [ig], null)[0]).toMatch(/one video/);
    expect(validatePlacement('story', [], [ig], null)[0]).toMatch(
      /one photo or video/,
    );
  });

  it('checks Story limits: 60 s video, 8 MB photo', () => {
    expect(validatePlacement('story', [mp4], [ig], { seconds: 45 })).toEqual(
      [],
    );
    expect(validatePlacement('story', [mp4], [ig], { seconds: 75 })[0]).toMatch(
      /up to 60 seconds/,
    );
    expect(
      validatePlacement('story', [jpg], [fb], { fileSize: 9 * 1024 * 1024 })[0],
    ).toMatch(/8 MB/);
    expect(validatePlacement('story', [jpg], [fb], { fileSize: 1024 })).toEqual(
      [],
    );
  });

  it('knows the placement names', () => {
    expect(isSocialPlacement('reel')).toBe(true);
    expect(isSocialPlacement('shorts')).toBe(false);
    expect(isSocialPlacement(undefined)).toBe(false);
  });
});
