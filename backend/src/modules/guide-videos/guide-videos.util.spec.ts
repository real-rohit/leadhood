import { BadRequestException } from '@nestjs/common';
import {
  GUIDE_KEY_RE,
  guideObjectKey,
  parseGuideVideoCreate,
  parseGuideVideoUpdate,
  parseReorder,
  parseUploadRequest,
  pickGuideLanguage,
  sortGuideVideos,
} from './guide-videos.util';

describe('pickGuideLanguage', () => {
  it('serves the exact language when it has videos', () => {
    expect(pickGuideLanguage(['english', 'russian'], 'russian')).toBe('russian');
  });

  it('falls back to English, then Hinglish, then Hindi', () => {
    expect(pickGuideLanguage(['english', 'hindi'], 'french')).toBe('english');
    expect(pickGuideLanguage(['hinglish', 'hindi'], 'french')).toBe('hinglish');
    expect(pickGuideLanguage(['hindi'], 'turkish')).toBe('hindi');
  });

  it('tries the other Indian language first for Hindi and Hinglish', () => {
    expect(pickGuideLanguage(['english', 'hinglish'], 'hindi')).toBe('hinglish');
    expect(pickGuideLanguage(['english', 'hindi'], 'hinglish')).toBe('hindi');
  });

  it('treats an unknown language as English and returns null when nothing exists', () => {
    expect(pickGuideLanguage(['english'], 'klingon')).toBe('english');
    expect(pickGuideLanguage(['russian'], 'english')).toBeNull();
    expect(pickGuideLanguage([], 'english')).toBeNull();
  });
});

describe('sortGuideVideos', () => {
  it('orders by sortOrder, then known chapter order', () => {
    const rows = [
      { id: 'c', chapter: 'delete', sortOrder: 10 },
      { id: 'a', chapter: 'overview', sortOrder: 10 },
      { id: 'b', chapter: 'zzz', sortOrder: 5 },
    ];
    expect(sortGuideVideos(rows).map((r) => r.id)).toEqual(['b', 'a', 'c']);
  });
});

describe('parseUploadRequest', () => {
  it('defaults to an MP4 video', () => {
    expect(parseUploadRequest({ platform: 'web' })).toEqual(
      expect.objectContaining({ kind: 'video', contentType: 'video/mp4', ext: 'mp4' }),
    );
  });

  it('accepts a poster image and refuses wrong types, platforms and sizes', () => {
    expect(parseUploadRequest({ kind: 'poster', platform: 'app', contentType: 'image/png' }).ext).toBe('png');
    expect(() => parseUploadRequest({ platform: 'web', contentType: 'image/png' })).toThrow(BadRequestException);
    expect(() => parseUploadRequest({ platform: 'tv' })).toThrow(BadRequestException);
    expect(() => parseUploadRequest({ kind: 'gif', platform: 'web' })).toThrow(BadRequestException);
    expect(() => parseUploadRequest({ platform: 'web', sizeBytes: 600 * 1024 * 1024 })).toThrow(BadRequestException);
  });
});

describe('guideObjectKey', () => {
  it('makes keys the parser accepts', () => {
    const key = guideObjectKey('app', 'video', 'mp4');
    expect(key).toMatch(/^guides\/app\/video-\d+-[0-9a-f]{8}\.mp4$/);
    expect(GUIDE_KEY_RE.test(key)).toBe(true);
  });
});

describe('parseGuideVideoCreate / Update', () => {
  const base = {
    featureKey: 'Video-Studio',
    platform: 'web',
    language: 'hindi',
    title: '  Make a video ',
    videoKey: 'guides/web/video-1-abcdef12.mp4',
  };

  it('cleans a full input and fills defaults', () => {
    expect(parseGuideVideoCreate(base)).toEqual(
      expect.objectContaining({
        featureKey: 'video-studio',
        title: 'Make a video',
        chapter: 'overview',
        sortOrder: 0,
        description: null,
        durationSeconds: null,
      }),
    );
  });

  it('takes web route keys from the MCP hints and app screen keys', () => {
    expect(parseGuideVideoCreate({ ...base, featureKey: '/dashboard/social/studio' }).featureKey).toBe('/dashboard/social/studio');
    expect(parseGuideVideoCreate({ ...base, featureKey: '/dashboard/leads/[id]' }).featureKey).toBe('/dashboard/leads/[id]');
    expect(parseGuideVideoCreate({ ...base, featureKey: 'app.video-studio' }).featureKey).toBe('app.video-studio');
    expect(() => parseGuideVideoCreate({ ...base, featureKey: '../etc' })).toThrow(BadRequestException);
  });

  it('needs a video key or an https link', () => {
    const { videoKey: _drop, ...noVideo } = base;
    expect(() => parseGuideVideoCreate(noVideo)).toThrow(BadRequestException);
    expect(() => parseGuideVideoCreate({ ...noVideo, videoUrl: 'http://x/y.mp4' })).toThrow(BadRequestException);
    expect(parseGuideVideoCreate({ ...noVideo, videoUrl: 'https://x/y.mp4' }).videoUrl).toBe('https://x/y.mp4');
  });

  it('refuses keys outside guides/, bad languages and bad chapters', () => {
    expect(() => parseGuideVideoCreate({ ...base, videoKey: 'products/org/x.mp4' })).toThrow(BadRequestException);
    expect(() => parseGuideVideoCreate({ ...base, language: 'german' })).toThrow(BadRequestException);
    expect(() => parseGuideVideoCreate({ ...base, chapter: 'Make It!' })).toThrow(BadRequestException);
  });

  it('update keeps only given fields and can clear the poster', () => {
    expect(parseGuideVideoUpdate({ title: 'New', posterKey: null })).toEqual({ title: 'New', posterKey: null });
    expect(() => parseGuideVideoUpdate({})).toThrow(BadRequestException);
  });
});

describe('parseReorder', () => {
  const id1 = '11111111-1111-1111-1111-111111111111';
  const id2 = '22222222-2222-2222-2222-222222222222';
  it('numbers ids in the given order, or keeps a given sortOrder', () => {
    expect(parseReorder({ items: [id2, id1] })).toEqual([
      { id: id2, sortOrder: 10 },
      { id: id1, sortOrder: 20 },
    ]);
    expect(parseReorder({ items: [{ id: id1, sortOrder: 3 }] })).toEqual([{ id: id1, sortOrder: 3 }]);
  });
  it('refuses an empty or bad list', () => {
    expect(() => parseReorder({ items: [] })).toThrow(BadRequestException);
    expect(() => parseReorder({ items: ['nope'] })).toThrow(BadRequestException);
  });
});
