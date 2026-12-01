import { of, throwError } from 'rxjs';
import {
  SocialOAuthPublisherService,
  oauthApiError,
} from './oauth-publisher.service.js';
import { SocialPublishError } from '../social-publisher.service.js';

type Call = {
  method: 'get' | 'post' | 'put';
  url: string;
  body?: any;
  config?: any;
};
type Reply = { data?: any; headers?: Record<string, string> };

/** Routes calls by "METHOD url-fragment" (first match wins) and records them. */
function makePublisher(routes: [string, (call: Call) => Reply][]) {
  const calls: Call[] = [];
  const handle = (call: Call) => {
    calls.push(call);
    const route = routes.find(([key]) => {
      const [method, fragment] = key.split(' ');
      return method === call.method && call.url.includes(fragment);
    });
    if (!route)
      return throwError(() => new Error(`unrouted ${call.method} ${call.url}`));
    try {
      const reply = route[1](call);
      return of({ data: reply.data ?? {}, headers: reply.headers ?? {} });
    } catch (err) {
      return throwError(() => err);
    }
  };
  const http = {
    get: jest.fn((url: string, config: any) =>
      handle({ method: 'get', url, config }),
    ),
    post: jest.fn((url: string, body: any, config: any) =>
      handle({ method: 'post', url, body, config }),
    ),
    put: jest.fn((url: string, body: any, config: any) =>
      handle({ method: 'put', url, body, config }),
    ),
  };
  const publisher = new SocialOAuthPublisherService(http as any);
  (publisher as any).sleep = jest.fn().mockResolvedValue(undefined);
  return { publisher, calls };
}

const httpError = (status: number, data: any) =>
  Object.assign(new Error(`Request failed with status code ${status}`), {
    response: { status, data },
  });

const li = {
  authorUrn: 'urn:li:organization:42',
  accessToken: 'LI',
  apiVersion: '202601',
};
const yt = {
  accessToken: 'YT',
  privacyStatus: 'public' as const,
  categoryId: '22',
};
const img = (n: number) => ({
  url: `https://cdn/${n}.jpg`,
  mediaType: 'image' as const,
});
const vid = {
  url: 'https://cdn/v.mp4',
  mediaType: 'video' as const,
  mimeType: 'video/mp4',
};
const bytes = (n: number) => ({
  data: Buffer.alloc(n, 1),
  headers: { 'content-type': 'image/jpeg' },
});

describe('SocialOAuthPublisherService', () => {
  describe('LinkedIn', () => {
    it('posts escaped text with real hashtags as the page', async () => {
      const { publisher, calls } = makePublisher([
        [
          'post /rest/posts',
          () => ({ headers: { 'x-restli-id': 'urn:li:share:9' } }),
        ],
      ]);
      const save = jest.fn();
      const out = await publisher.publishLinkedIn(
        li,
        'New (Italian) marble #marble',
        [],
        {},
        save,
      );
      expect(out).toEqual({
        externalId: 'urn:li:share:9',
        permalink: 'https://www.linkedin.com/feed/update/urn:li:share:9/',
      });
      const post = calls[0];
      expect(post.body).toMatchObject({
        author: 'urn:li:organization:42',
        commentary: 'New \\(Italian\\) marble {hashtag|\\#|marble}',
        visibility: 'PUBLIC',
        lifecycleState: 'PUBLISHED',
      });
      expect(post.body.content).toBeUndefined();
      expect(post.config.headers).toMatchObject({
        Authorization: 'Bearer LI',
        'LinkedIn-Version': '202601',
        'X-Restli-Protocol-Version': '2.0.0',
      });
      expect(save).toHaveBeenCalledWith({ linkedinPostUrn: 'urn:li:share:9' });
    });

    it('uploads several photos and attaches them as a multi-image post', async () => {
      let n = 0;
      const { publisher, calls } = makePublisher([
        ['get https://cdn/', () => bytes(10)],
        [
          'post /rest/images?action=initializeUpload',
          () => {
            n += 1;
            return {
              data: {
                value: {
                  uploadUrl: `https://up/${n}`,
                  image: `urn:li:image:${n}`,
                },
              },
            };
          },
        ],
        ['put https://up/', () => ({})],
        [
          'post /rest/posts',
          () => ({ headers: { 'x-restli-id': 'urn:li:share:2' } }),
        ],
      ]);
      const save = jest.fn();
      await publisher.publishLinkedIn(
        li,
        'Two photos',
        [img(1), img(2)],
        {},
        save,
      );
      expect(save).toHaveBeenCalledWith({
        linkedinMedia: ['urn:li:image:1', 'urn:li:image:2'],
      });
      const puts = calls.filter((c) => c.method === 'put');
      expect(puts).toHaveLength(2);
      expect(puts[0].config.headers.Authorization).toBe('Bearer LI');
      const post = calls.find((c) => c.url.endsWith('/rest/posts'))!;
      expect(post.body.content).toEqual({
        multiImage: {
          images: [{ id: 'urn:li:image:1' }, { id: 'urn:li:image:2' }],
        },
      });
    });

    it('uploads a video in parts, finalizes with the ETags and waits until it is available', async () => {
      let polls = 0;
      const { publisher, calls } = makePublisher([
        ['get https://cdn/', () => ({ data: Buffer.alloc(10), headers: {} })],
        [
          'post /rest/videos?action=initializeUpload',
          () => ({
            data: {
              value: {
                video: 'urn:li:video:V',
                uploadToken: 'TOK',
                uploadInstructions: [
                  { uploadUrl: 'https://up/a', firstByte: 0, lastByte: 5 },
                  { uploadUrl: 'https://up/b', firstByte: 6, lastByte: 9 },
                ],
              },
            },
          }),
        ],
        ['put https://up/a', () => ({ headers: { etag: 'E1' } })],
        ['put https://up/b', () => ({ headers: { etag: 'E2' } })],
        ['post /rest/videos?action=finalizeUpload', () => ({})],
        [
          'get /rest/videos/',
          () => ({
            data: { status: ++polls < 2 ? 'PROCESSING' : 'AVAILABLE' },
          }),
        ],
        [
          'post /rest/posts',
          () => ({ headers: { 'x-restli-id': 'urn:li:ugcPost:3' } }),
        ],
      ]);
      await publisher.publishLinkedIn(li, 'Watch', [vid], {}, jest.fn());
      const puts = calls.filter((c) => c.method === 'put');
      expect(puts.map((p) => p.body.length)).toEqual([6, 4]);
      expect(puts[0].config.headers.Authorization).toBeUndefined();
      const finalize = calls.find((c) => c.url.includes('finalizeUpload'))!;
      expect(finalize.body.finalizeUploadRequest).toEqual({
        video: 'urn:li:video:V',
        uploadToken: 'TOK',
        uploadedPartIds: ['E1', 'E2'],
      });
      expect(
        calls.find(
          (c) => c.method === 'get' && c.url.includes('/rest/videos/'),
        )!.url,
      ).toContain(encodeURIComponent('urn:li:video:V'));
      const post = calls.find((c) => c.url.endsWith('/rest/posts'))!;
      expect(post.body.content).toEqual({ media: { id: 'urn:li:video:V' } });
    });

    it('reuses uploads from an earlier attempt and never posts twice', async () => {
      const { publisher, calls } = makePublisher([
        [
          'post /rest/posts',
          () => ({ headers: { 'x-restli-id': 'urn:li:share:4' } }),
        ],
      ]);
      await publisher.publishLinkedIn(
        li,
        'x',
        [img(1)],
        { linkedinMedia: ['urn:li:image:old'] },
        jest.fn(),
      );
      expect(calls).toHaveLength(1);
      expect(calls[0].body.content).toEqual({
        media: { id: 'urn:li:image:old' },
      });

      const again = makePublisher([]);
      const out = await again.publisher.publishLinkedIn(
        li,
        'x',
        [img(1)],
        { linkedinPostUrn: 'urn:li:share:4' },
        jest.fn(),
      );
      expect(again.calls).toHaveLength(0);
      expect(out.externalId).toBe('urn:li:share:4');
    });

    it('treats an expired token as permanent and a 5xx as retryable', async () => {
      const expired = makePublisher([
        [
          'post /rest/posts',
          () => {
            throw httpError(401, { message: 'Invalid access token' });
          },
        ],
      ]);
      const err = await expired.publisher
        .publishLinkedIn(li, 'x', [], {}, jest.fn())
        .catch((e) => e);
      expect(err).toBeInstanceOf(SocialPublishError);
      expect(err.retryable).toBe(false);
      expect(err.message).toMatch(/reconnect/);

      const down = makePublisher([
        [
          'post /rest/posts',
          () => {
            throw httpError(503, { message: 'Unavailable' });
          },
        ],
      ]);
      const err2 = await down.publisher
        .publishLinkedIn(li, 'x', [], {}, jest.fn())
        .catch((e) => e);
      expect(err2.retryable).toBe(true);
    });
  });

  describe('YouTube', () => {
    it('starts a resumable upload with title from the first line, then uploads the file', async () => {
      const { publisher, calls } = makePublisher([
        [
          'get https://cdn/',
          () => ({
            data: Buffer.alloc(20),
            headers: { 'content-type': 'video/mp4' },
          }),
        ],
        [
          'post upload/youtube/v3/videos',
          () => ({ headers: { location: 'https://up/session' } }),
        ],
        ['put https://up/session', () => ({ data: { id: 'VID' } })],
      ]);
      const save = jest.fn();
      const out = await publisher.publishYouTube(
        yt,
        'New #marble slabs <in stock>\nVisit the showroom #granite',
        [vid],
        {},
        save,
      );
      expect(out).toEqual({
        externalId: 'VID',
        permalink: 'https://youtu.be/VID',
      });
      const start = calls[1];
      expect(start.url).toContain('uploadType=resumable');
      expect(start.body.snippet).toEqual({
        title: 'New slabs in stock',
        description: 'New #marble slabs in stock\nVisit the showroom #granite',
        tags: ['marble', 'granite'],
        categoryId: '22',
      });
      expect(start.body.status).toMatchObject({
        privacyStatus: 'public',
        selfDeclaredMadeForKids: false,
      });
      expect(start.config.headers).toMatchObject({
        Authorization: 'Bearer YT',
        'X-Upload-Content-Type': 'video/mp4',
        'X-Upload-Content-Length': '20',
      });
      expect(calls[2].body.length).toBe(20);
      expect(save).toHaveBeenCalledWith({ youtubeVideoId: 'VID' });
    });

    it('does not upload again once a video id was saved', async () => {
      const { publisher, calls } = makePublisher([]);
      const out = await publisher.publishYouTube(
        yt,
        'T',
        [vid],
        { youtubeVideoId: 'OLD' },
        jest.fn(),
      );
      expect(calls).toHaveLength(0);
      expect(out.externalId).toBe('OLD');
    });

    it('refuses photos and reports quota errors as permanent', async () => {
      const { publisher } = makePublisher([]);
      await expect(
        publisher.publishYouTube(yt, 'T', [img(1)], {}, jest.fn()),
      ).rejects.toThrow(/exactly one video/);
      const quota = oauthApiError(
        'YouTube',
        httpError(403, {
          error: { message: 'quota', errors: [{ reason: 'quotaExceeded' }] },
        }),
      );
      expect(quota.retryable).toBe(false);
      expect(quota.message).toMatch(/daily quota/);
    });
  });
});
