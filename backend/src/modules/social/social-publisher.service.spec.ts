import { of, throwError } from 'rxjs';
import {
  SocialPublisherService,
  SocialPublishError,
} from './social-publisher.service.js';

type Call = { method: 'get' | 'post'; url: string; body?: any; params?: any };

/** Routes Graph calls to handlers by "METHOD path-suffix" and records them. */
function makePublisher(routes: Record<string, (call: Call) => any>) {
  const calls: Call[] = [];
  const handle = (call: Call) => {
    calls.push(call);
    const key = Object.keys(routes).find((k) => {
      const [method, suffix] = k.split(' ');
      return method === call.method && call.url.endsWith(suffix);
    });
    if (!key)
      return throwError(() => new Error(`unrouted ${call.method} ${call.url}`));
    try {
      return of({ data: routes[key](call) });
    } catch (err) {
      return throwError(() => err);
    }
  };
  const http = {
    post: jest.fn((url: string, body: any, cfg: any) =>
      handle({ method: 'post', url, body, params: cfg?.params }),
    ),
    get: jest.fn((url: string, cfg: any) =>
      handle({ method: 'get', url, params: cfg?.params }),
    ),
  };
  const publisher = new SocialPublisherService(http as any);
  (publisher as any).sleep = jest.fn().mockResolvedValue(undefined);
  return { publisher, calls };
}

const img = (n: number) => ({
  url: `https://cdn/${n}.jpg`,
  mediaType: 'image' as const,
});
const vid = { url: 'https://cdn/v.mp4', mediaType: 'video' as const };
const fbAccount = { pageId: 'PAGE', accessToken: 'TOKEN' };
const igAccount = { igUserId: 'IGU', accessToken: 'IGTOKEN' };

describe('SocialPublisherService', () => {
  describe('Facebook', () => {
    it('posts text to the feed and resolves the permalink', async () => {
      const { publisher, calls } = makePublisher({
        'post /PAGE/feed': () => ({ id: 'PAGE_1' }),
        'get /PAGE_1': () => ({
          permalink_url: 'https://www.facebook.com/p/1',
        }),
      });
      const out = await publisher.publishFacebook(fbAccount, ' Hello ', []);
      expect(out).toEqual({
        externalId: 'PAGE_1',
        permalink: 'https://www.facebook.com/p/1',
      });
      expect(calls[0].body).toEqual({ message: 'Hello' });
      expect(calls[0].params).toEqual({ access_token: 'TOKEN' });
    });

    it('posts a single photo with caption and uses post_id', async () => {
      const { publisher, calls } = makePublisher({
        'post /PAGE/photos': () => ({ id: 'PHOTO', post_id: 'PAGE_2' }),
        'get /PAGE_2': () => ({
          permalink_url: 'https://www.facebook.com/p/2',
        }),
      });
      const out = await publisher.publishFacebook(fbAccount, 'Cap', [img(1)]);
      expect(out.externalId).toBe('PAGE_2');
      expect(calls[0].body).toEqual({
        url: 'https://cdn/1.jpg',
        caption: 'Cap',
      });
    });

    it('uploads several photos unpublished, then attaches them to one feed post', async () => {
      let n = 0;
      const { publisher, calls } = makePublisher({
        'post /PAGE/photos': () => ({ id: `PH${++n}` }),
        'post /PAGE/feed': () => ({ id: 'PAGE_3' }),
        'get /PAGE_3': () => ({}),
      });
      const out = await publisher.publishFacebook(fbAccount, 'Album', [
        img(1),
        img(2),
      ]);
      expect(out).toEqual({ externalId: 'PAGE_3', permalink: null });
      expect(calls[0].body).toEqual({
        url: 'https://cdn/1.jpg',
        published: false,
      });
      expect(calls[2].body).toEqual({
        message: 'Album',
        attached_media: [{ media_fbid: 'PH1' }, { media_fbid: 'PH2' }],
      });
    });

    it('uploads a video by URL and makes its relative permalink absolute', async () => {
      const { publisher, calls } = makePublisher({
        'post /PAGE/videos': () => ({ id: 'VID' }),
        'get /VID': () => ({ permalink_url: '/page/videos/VID/' }),
      });
      const out = await publisher.publishFacebook(fbAccount, 'Watch', [vid]);
      expect(calls[0].body).toEqual({
        file_url: 'https://cdn/v.mp4',
        description: 'Watch',
      });
      expect(out.permalink).toBe('https://www.facebook.com/page/videos/VID/');
    });

    it('surfaces the Graph error message', async () => {
      const { publisher } = makePublisher({
        'post /PAGE/feed': () => {
          throw Object.assign(new Error('Request failed'), {
            response: {
              data: {
                error: { message: '(#200) Requires pages_manage_posts' },
              },
            },
          });
        },
      });
      await expect(
        publisher.publishFacebook(fbAccount, 'x', []),
      ).rejects.toThrow('(#200) Requires pages_manage_posts');
    });
  });

  describe('Instagram', () => {
    it('creates an image container, saves it, waits, then publishes', async () => {
      const saved: any[] = [];
      const { publisher, calls } = makePublisher({
        'post /IGU/media': () => ({ id: 'C1' }),
        'get /C1': () => ({ status_code: 'FINISHED' }),
        'post /IGU/media_publish': () => ({ id: 'M1' }),
        'get /M1': () => ({ permalink: 'https://instagram.com/p/M1' }),
      });
      const out = await publisher.publishInstagram(
        igAccount,
        'Cap',
        [img(1)],
        {},
        (p) => {
          saved.push(p);
          return Promise.resolve();
        },
      );
      expect(out).toEqual({
        externalId: 'M1',
        permalink: 'https://instagram.com/p/M1',
      });
      expect(saved).toEqual([{ containerId: 'C1' }]);
      expect(calls[0].body).toEqual({
        image_url: 'https://cdn/1.jpg',
        caption: 'Cap',
      });
      expect(calls.find((c) => c.url.endsWith('/media_publish'))?.body).toEqual(
        {
          creation_id: 'C1',
        },
      );
    });

    it('publishes a single video as a reel after it finishes processing', async () => {
      let polls = 0;
      const { publisher, calls } = makePublisher({
        'post /IGU/media': () => ({ id: 'R1' }),
        'get /R1': () => ({
          status_code: ++polls < 3 ? 'IN_PROGRESS' : 'FINISHED',
        }),
        'post /IGU/media_publish': () => ({ id: 'M2' }),
        'get /M2': () => ({ permalink: 'p' }),
      });
      await publisher.publishInstagram(igAccount, '', [vid], {}, () =>
        Promise.resolve(),
      );
      expect(calls[0].body).toEqual({
        media_type: 'REELS',
        video_url: 'https://cdn/v.mp4',
      });
      expect(polls).toBe(3);
    });

    it('builds a carousel from child containers', async () => {
      let n = 0;
      const { publisher, calls } = makePublisher({
        'post /IGU/media': (c) => ({
          id: c.body.media_type === 'CAROUSEL' ? 'CAR' : `CH${++n}`,
        }),
        'get /CH1': () => ({ status_code: 'FINISHED' }),
        'get /CH2': () => ({ status_code: 'FINISHED' }),
        'get /CAR': () => ({ status_code: 'FINISHED' }),
        'post /IGU/media_publish': () => ({ id: 'M3' }),
        'get /M3': () => ({}),
      });
      await publisher.publishInstagram(
        igAccount,
        'Both',
        [img(1), vid],
        {},
        () => Promise.resolve(),
      );
      const creates = calls.filter(
        (c) => c.method === 'post' && c.url.endsWith('/IGU/media'),
      );
      expect(creates.map((c) => c.body)).toEqual([
        { is_carousel_item: true, image_url: 'https://cdn/1.jpg' },
        {
          is_carousel_item: true,
          media_type: 'VIDEO',
          video_url: 'https://cdn/v.mp4',
        },
        { media_type: 'CAROUSEL', children: 'CH1,CH2', caption: 'Both' },
      ]);
    });

    it('reuses a saved container on retry instead of uploading again', async () => {
      const { publisher, calls } = makePublisher({
        'get /SAVED': () => ({ status_code: 'FINISHED' }),
        'post /IGU/media_publish': () => ({ id: 'M4' }),
        'get /M4': () => ({}),
      });
      const out = await publisher.publishInstagram(
        igAccount,
        'x',
        [img(1)],
        { containerId: 'SAVED' },
        () => Promise.resolve(),
      );
      expect(out.externalId).toBe('M4');
      expect(calls.some((c) => c.url.endsWith('/IGU/media'))).toBe(false);
    });

    it('treats an already-published saved container as done (no double post)', async () => {
      const { publisher, calls } = makePublisher({
        'get /SAVED': () => ({ status_code: 'PUBLISHED' }),
      });
      const out = await publisher.publishInstagram(
        igAccount,
        'x',
        [img(1)],
        { containerId: 'SAVED' },
        () => Promise.resolve(),
      );
      expect(out).toEqual({ externalId: null, permalink: null });
      expect(calls.some((c) => c.url.endsWith('/media_publish'))).toBe(false);
    });

    it('fails permanently when Instagram rejects the media', async () => {
      const { publisher } = makePublisher({
        'post /IGU/media': () => ({ id: 'BAD' }),
        'get /BAD': () => ({ status_code: 'ERROR' }),
      });
      const err = await publisher
        .publishInstagram(igAccount, 'x', [img(1)], {}, () => Promise.resolve())
        .catch((e) => e);
      expect(err).toBeInstanceOf(SocialPublishError);
      expect(err.retryable).toBe(false);
    });

    it('gives up waiting on a slow video with a retryable error', async () => {
      const { publisher } = makePublisher({
        'post /IGU/media': () => ({ id: 'SLOW' }),
        'get /SLOW': () => ({ status_code: 'IN_PROGRESS' }),
      });
      const err = await publisher
        .publishInstagram(igAccount, 'x', [vid], {}, () => Promise.resolve())
        .catch((e) => e);
      expect(err.retryable).toBe(true);
    });

    it('refuses a post with no media', async () => {
      const { publisher } = makePublisher({});
      await expect(
        publisher.publishInstagram(igAccount, 'x', [], {}, () =>
          Promise.resolve(),
        ),
      ).rejects.toThrow('need at least one photo');
    });
  });

  describe('Stories and Reels', () => {
    it('posts an Instagram Story container without a caption', async () => {
      const { publisher, calls } = makePublisher({
        'post /IGU/media': () => ({ id: 'C1' }),
        'get /C1': () => ({ status_code: 'FINISHED' }),
        'post /IGU/media_publish': () => ({ id: 'M1' }),
        'get /M1': () => ({ permalink: null }),
      });
      const saved: any[] = [];
      await publisher.publishInstagram(igAccount, 'caption ignored', [img(1)], {}, async (p) => void saved.push(p), 'story');
      expect(calls[0].body).toEqual({ media_type: 'STORIES', image_url: 'https://cdn/1.jpg' });
      expect(saved).toEqual([{ containerId: 'C1' }]);
    });

    it('refuses an Instagram Reel without a video', async () => {
      const { publisher } = makePublisher({});
      await expect(publisher.publishInstagram(igAccount, '', [img(1)], {}, async () => undefined, 'reel')).rejects.toThrow(
        /needs a video/,
      );
    });

    it('posts a Facebook photo Story from an unpublished photo', async () => {
      const { publisher, calls } = makePublisher({
        'post /PAGE/photos': () => ({ id: 'PH1' }),
        'post /PAGE/photo_stories': () => ({ success: true, post_id: 'ST1' }),
      });
      const out = await publisher.publishFacebook(fbAccount, 'x', [img(1)], { placement: 'story' });
      expect(calls.map((c) => c.body)).toEqual([{ url: 'https://cdn/1.jpg', published: false }, { photo_id: 'PH1' }]);
      expect(out.externalId).toBe('ST1');
    });

    it('reuses the uploaded photo on a Story retry and does not retry a failed story call', async () => {
      const { publisher, calls } = makePublisher({
        'post /PAGE/photo_stories': () => {
          throw new Error('boom');
        },
      });
      await expect(
        publisher.publishFacebook(fbAccount, '', [img(1)], { placement: 'story', progress: { fbPhotoId: 'PH9' } }),
      ).rejects.toMatchObject({ retryable: false });
      expect(calls.map((c) => c.url.split('/').pop())).toEqual(['photo_stories']);
      expect(calls[0].body).toEqual({ photo_id: 'PH9' });
    });

    it('publishes a Facebook Reel: start, hosted upload, finish — and resumes without re-uploading', async () => {
      const { publisher, calls } = makePublisher({
        'post /PAGE/video_reels': (c) =>
          c.body.upload_phase === 'start' ? { video_id: 'V1', upload_url: 'https://rupload.facebook.com/video-upload/v21.0/V1' } : { success: true },
        'post /video-upload/v21.0/V1': () => ({ success: true }),
        'get /V1': () => ({ permalink_url: '/reel/V1' }),
      });
      const progress: any = {};
      const saved: any[] = [];
      const out = await publisher.publishFacebook(fbAccount, 'New lot', [vid], {
        placement: 'reel',
        progress,
        saveProgress: async (p) => void saved.push({ ...p }),
      });
      expect(calls.find((c) => c.url.includes('rupload'))).toBeTruthy();
      const finish = calls.find((c) => c.body?.upload_phase === 'finish')!;
      expect(finish.body).toEqual({ video_id: 'V1', upload_phase: 'finish', video_state: 'PUBLISHED', description: 'New lot' });
      expect(out.externalId).toBe('V1');
      expect(saved[saved.length - 1]).toMatchObject({ fbVideoId: 'V1', fbUploaded: true, fbDone: true });

      // A retry after the upload only sends the finish call.
      const again = makePublisher({ 'post /PAGE/video_reels': () => ({ success: true }), 'get /V1': () => ({}) });
      await again.publisher.publishFacebook(fbAccount, 'New lot', [vid], {
        placement: 'reel',
        progress: { fbVideoId: 'V1', fbUploaded: true },
      });
      expect(again.calls.map((c) => c.body?.upload_phase).filter(Boolean)).toEqual(['finish']);
    });
  });
});
