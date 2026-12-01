import { of, throwError } from 'rxjs';
import {
  SocialPublisherService,
  SocialPublishError,
  instagramProductTagsParam,
} from './social-publisher.service.js';

type Call = { method: 'get' | 'post'; url: string; body?: any };

function makePublisher(routes: Record<string, (call: Call) => any>) {
  const calls: Call[] = [];
  const handle = (call: Call) => {
    calls.push(call);
    const key = Object.keys(routes).find((k) => {
      const [method, suffix] = k.split(' ');
      return method === call.method && call.url.endsWith(suffix);
    });
    if (!key) return throwError(() => new Error(`unrouted ${call.method} ${call.url}`));
    try {
      return of({ data: routes[key](call) });
    } catch (err) {
      return throwError(() => err);
    }
  };
  const http = {
    post: jest.fn((url: string, body: any) => handle({ method: 'post', url, body })),
    get: jest.fn((url: string) => handle({ method: 'get', url })),
  };
  const publisher = new SocialPublisherService(http as any);
  (publisher as any).sleep = jest.fn().mockResolvedValue(undefined);
  return { publisher, calls };
}

const img = (n: number) => ({ url: `https://cdn/${n}.jpg`, mediaType: 'image' as const });
const vid = { url: 'https://cdn/v.mp4', mediaType: 'video' as const };
const ig = { igUserId: 'IGU', accessToken: 'TOKEN' };
const noSave = async () => undefined;

describe('Instagram product tags and first comment', () => {
  it('builds product_tags with positions for photos and without for reels', () => {
    expect(instagramProductTagsParam(undefined, 'image')).toEqual({});
    expect(instagramProductTagsParam([], 'image')).toEqual({});
    expect(instagramProductTagsParam([{ productId: 'P1', x: 0.2, y: 0.3 }, { productId: 'P2' }], 'image')).toEqual({
      product_tags: [
        { product_id: 'P1', x: 0.2, y: 0.3 },
        { product_id: 'P2', x: 2 / 3, y: 0.8 },
      ],
    });
    expect(instagramProductTagsParam([{ productId: 'P1', x: 0.2, y: 0.3 }], 'video')).toEqual({
      product_tags: [{ product_id: 'P1' }],
    });
    // Meta takes at most five tags.
    const many = Array.from({ length: 8 }, (_, i) => ({ productId: `P${i}` }));
    expect((instagramProductTagsParam(many, 'image').product_tags as unknown[]).length).toBe(5);
  });

  it('tags a single photo post', async () => {
    const { publisher, calls } = makePublisher({
      'post /IGU/media': () => ({ id: 'C1' }),
      'get /C1': () => ({ status_code: 'FINISHED' }),
      'post /IGU/media_publish': () => ({ id: 'M1' }),
      'get /M1': () => ({ permalink: 'https://instagram.com/p/1' }),
    });
    await publisher.publishInstagram(ig, 'New stock', [img(1)], {}, noSave, 'feed', {
      productTags: [{ productId: 'P1', x: 0.5, y: 0.5 }],
    });
    expect(calls[0].body).toEqual({
      image_url: 'https://cdn/1.jpg',
      caption: 'New stock',
      product_tags: [{ product_id: 'P1', x: 0.5, y: 0.5 }],
    });
  });

  it('tags only the first photo of a carousel and never a story', async () => {
    const routes = {
      'post /IGU/media': (() => {
        let i = 0;
        return () => ({ id: `C${(i += 1)}` });
      })(),
      'get /C1': () => ({ status_code: 'FINISHED' }),
      'get /C2': () => ({ status_code: 'FINISHED' }),
      'get /C3': () => ({ status_code: 'FINISHED' }),
      'post /IGU/media_publish': () => ({ id: 'M1' }),
      'get /M1': () => ({ permalink: null }),
    };
    const carousel = makePublisher(routes);
    await carousel.publisher.publishInstagram(ig, 'Two', [vid, img(2)], {}, noSave, 'feed', {
      productTags: [{ productId: 'P1' }],
    });
    const children = carousel.calls.filter((c) => c.body?.is_carousel_item);
    expect(children[0].body.product_tags).toBeUndefined();
    expect(children[1].body.product_tags).toEqual([{ product_id: 'P1', x: 0.5, y: 0.8 }]);

    const story = makePublisher({ ...routes, 'post /IGU/media': () => ({ id: 'C1' }) });
    await story.publisher.publishInstagram(ig, '', [img(1)], {}, noSave, 'story', {
      productTags: [{ productId: 'P1' }],
    });
    expect(story.calls[0].body).toEqual({ media_type: 'STORIES', image_url: 'https://cdn/1.jpg' });
  });

  it('explains a refusal caused by product tags and does not retry it', async () => {
    const { publisher } = makePublisher({
      'post /IGU/media': () => {
        throw new Error('The product is not approved for tagging');
      },
    });
    const run = publisher.publishInstagram(ig, '', [img(1)], {}, noSave, 'feed', {
      productTags: [{ productId: 'P1' }],
    });
    await expect(run).rejects.toThrow(/Instagram refused the product tags/);
    await expect(run).rejects.toMatchObject({ retryable: false });
    await expect(run).rejects.toBeInstanceOf(SocialPublishError);
  });

  it('posts the first comment under a Facebook or Instagram post', async () => {
    const { publisher, calls } = makePublisher({
      'post /PAGE_1/comments': () => ({ id: 'FC1' }),
      'post /M1/comments': () => ({ id: 'IC1' }),
    });
    expect(await publisher.postFirstComment('facebook', 'TOKEN', 'PAGE_1', ' #granite ')).toBe('FC1');
    expect(await publisher.postFirstComment('instagram', 'TOKEN', 'M1', '#marble')).toBe('IC1');
    expect(calls[0].url).toContain('graph.facebook.com');
    expect(calls[0].body).toEqual({ message: '#granite' });
    expect(calls[1].body).toEqual({ message: '#marble' });
  });
});
