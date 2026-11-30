import { BadRequestException, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { GuideVideosService } from './guide-videos.service';

const row = (over: Record<string, unknown> = {}) => ({
  id: '11111111-1111-1111-1111-111111111111',
  featureKey: 'video-studio',
  platform: 'web',
  language: 'english',
  title: 'Make a video',
  description: null,
  chapter: 'create',
  sortOrder: 10,
  videoKey: 'guides/web/video-1-abcdef12.mp4',
  posterKey: null,
  durationSeconds: 60,
  sizeBytes: 1000,
  createdById: null,
  createdAt: new Date('2026-11-17T00:00:00Z'),
  updatedAt: new Date('2026-11-17T00:00:00Z'),
  ...over,
});

/** A drizzle-like chain: every call returns the chain, awaiting it gives the next queued result. */
function makeDb(results: unknown[][]) {
  let i = 0;
  const calls: { method: string; args: unknown[] }[] = [];
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'from', 'where', 'groupBy', 'orderBy', 'limit', 'insert', 'values', 'returning', 'update', 'set', 'delete']) {
    chain[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      return chain;
    };
  }
  chain.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
    Promise.resolve(results[i++] ?? []).then(resolve, reject);
  chain.transaction = async (fn: (tx: unknown) => Promise<unknown>) => fn(chain);
  return { db: chain, calls };
}

function makeService(results: unknown[][] = []) {
  const { db, calls } = makeDb(results);
  const storage = {
    signedDownloadUrl: jest.fn(async (key: string) => `https://bucket/${key}?sig=1`),
    getPublicUrl: jest.fn((key: string) => `http://local/${key}`),
    mimeTypeForKey: jest.fn(() => 'video/mp4'),
    signedUploadUrl: jest.fn(async () => null as string | null),
    statObject: jest.fn(async () => ({ sizeBytes: 1234, mimeType: 'video/mp4' }) as { sizeBytes: number; mimeType: string } | null),
    uploadBuffer: jest.fn(async () => ({})),
    uploadFromUrl: jest.fn(async () => ({ sizeBytes: 999 })),
    delete: jest.fn(async () => undefined),
  };
  const platformSettings = { requireSuperAdmin: jest.fn(async () => undefined) };
  const service = new GuideVideosService({ db } as never, storage as never, platformSettings as never);
  return { service, storage, platformSettings, calls };
}

describe('GuideVideosService', () => {
  const OLD = process.env.JWT_SECRET;
  beforeAll(() => {
    process.env.JWT_SECRET = 'test-secret';
  });
  afterAll(() => {
    process.env.JWT_SECRET = OLD;
  });

  it('lists the asked language with signed playback links', async () => {
    const { service } = makeService([
      [row({ id: 'a', language: 'hindi', sortOrder: 20 }), row({ id: 'b', language: 'hindi', sortOrder: 10 }), row({ id: 'c' })],
    ]);
    const res = await service.listForFeature('video-studio', 'web', 'hindi');
    expect(res.language).toBe('hindi');
    expect(res.fallback).toBe(false);
    expect(res.videos.map((v) => v.id)).toEqual(['b', 'a']);
    expect(res.videos[0].videoUrl).toBe('https://bucket/guides/web/video-1-abcdef12.mp4?sig=1');
  });

  it('falls back to English when the language has no videos', async () => {
    const { service } = makeService([[row({ id: 'e' }), row({ id: 'r', language: 'russian' })]]);
    const res = await service.listForFeature('video-studio', 'web', 'french');
    expect(res).toEqual(expect.objectContaining({ language: 'english', fallback: true }));
    expect(res.videos.map((v) => v.id)).toEqual(['e']);
    expect(res.languages).toEqual(['english', 'russian']);
  });

  it('returns no videos (and no language) for a feature without any', async () => {
    const { service } = makeService([[]]);
    const res = await service.listForFeature('leads', 'app', 'english');
    expect(res).toEqual(expect.objectContaining({ language: null, videos: [] }));
  });

  it('public list: several keys, visitor fields only, cached', async () => {
    const { service, calls } = makeService([
      [row({ id: 'a', featureKey: 'trading-today', title: 'Today' })],
      [],
    ]);
    const res = await service.listPublic('trading-today, trading-deal,BAD KEY', 'web', 'hindi');
    expect(res.features.map((f) => f.featureKey)).toEqual(['trading-today', 'trading-deal']);
    expect(res.features[0]).toEqual(
      expect.objectContaining({ language: 'english', fallback: true }),
    );
    expect(res.features[0].videos[0]).toEqual({
      title: 'Today',
      description: null,
      chapter: 'create',
      durationSeconds: 60,
      videoUrl: 'https://bucket/guides/web/video-1-abcdef12.mp4?sig=1',
      posterUrl: null,
    });
    expect(res.features[1].videos).toEqual([]);
    const selects = calls.filter((c) => c.method === 'select').length;
    await service.listPublic('trading-today, trading-deal,BAD KEY', 'web', 'hindi');
    expect(calls.filter((c) => c.method === 'select').length).toBe(selects);
  });

  it('public list needs a valid featureKey', async () => {
    const { service } = makeService();
    await expect(service.listPublic('  ', 'web', 'english')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('needs a featureKey', async () => {
    const { service } = makeService();
    await expect(service.listForFeature('', 'web', 'english')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('upload link: falls back to the API link and the token round-trips', async () => {
    const { service, storage, platformSettings } = makeService();
    const link = await service.createUpload('user-1', { kind: 'video', platform: 'app' });
    expect(link.direct).toBe(false);
    expect(link.storageKey).toMatch(/^guides\/app\/video-/);
    expect(link.uploadUrl).toContain('/api/guide-videos/upload?token=');
    expect(link.contentType).toBe('application/octet-stream');
    const token = decodeURIComponent(link.uploadUrl.split('token=')[1]);
    const res = await service.receiveUpload(token, Buffer.from('abc'));
    expect(res).toEqual({ storageKey: link.storageKey, sizeBytes: 3, contentType: 'video/mp4' });
    expect(platformSettings.requireSuperAdmin).toHaveBeenCalledWith('user-1');
    expect(storage.uploadBuffer).toHaveBeenCalledWith(link.storageKey, expect.any(Buffer), 'video/mp4');
  });

  it('upload link: prefers the direct bucket link', async () => {
    const { service, storage } = makeService();
    storage.signedUploadUrl.mockResolvedValueOnce('https://bucket/put?sig');
    const link = await service.createUpload('user-1', { kind: 'poster', platform: 'web', contentType: 'image/png' });
    expect(link).toEqual(expect.objectContaining({ direct: true, uploadUrl: 'https://bucket/put?sig', contentType: 'image/png' }));
  });

  it('refuses a tampered upload token', async () => {
    const { service } = makeService();
    const link = await service.createUpload('user-1', { platform: 'web' });
    const token = decodeURIComponent(link.apiUploadUrl.split('token=')[1]);
    await expect(service.receiveUpload(token + 'x', Buffer.from('a'))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.receiveUpload('nope', Buffer.from('a'))).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('creates a video from an uploaded key after checking the bucket', async () => {
    const created = row({ id: 'n', sortOrder: 30 });
    const { service, storage, calls } = makeService([[{ max: 20 }], [created]]);
    const res = await service.create('user-1', {
      featureKey: 'video-studio',
      platform: 'web',
      language: 'english',
      title: 'Make a video',
      videoKey: 'guides/web/video-1-abcdef12.mp4',
    });
    expect(storage.statObject).toHaveBeenCalledWith('guides/web/video-1-abcdef12.mp4');
    const values = calls.find((c) => c.method === 'values')!.args[0] as Record<string, unknown>;
    expect(values).toEqual(expect.objectContaining({ sortOrder: 30, sizeBytes: 1234, createdById: 'user-1' }));
    expect(res.id).toBe('n');
  });

  it('refuses a key that was never uploaded, or a poster key used as the video', async () => {
    const { service, storage } = makeService();
    storage.statObject.mockResolvedValueOnce(null);
    const input = { featureKey: 'leads', platform: 'web', language: 'english', title: 'x', videoKey: 'guides/web/video-1-abcdef12.mp4' };
    await expect(service.create('u', input)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.create('u', { ...input, videoKey: 'guides/web/poster-1-abcdef12.jpg' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('copies a video given as an https link into the bucket', async () => {
    const { service, storage } = makeService([[{ max: 0 }], [row()]]);
    await service.create('u', { featureKey: 'leads', platform: 'app', language: 'hindi', title: 'x', videoUrl: 'https://cdn.example.com/a.mp4' });
    expect(storage.uploadFromUrl).toHaveBeenCalledWith('https://cdn.example.com/a.mp4', expect.stringMatching(/^guides\/app\/video-.*\.mp4$/), 'video/mp4');
  });

  it('delete removes the row and its now-unused files', async () => {
    const { service, storage } = makeService([[row({ posterKey: 'guides/web/poster-1-abcdef12.jpg' })], [], [], []]);
    const res = await service.remove('11111111-1111-1111-1111-111111111111');
    expect(res.ok).toBe(true);
    expect(storage.delete).toHaveBeenCalledWith('guides/web/video-1-abcdef12.mp4');
    expect(storage.delete).toHaveBeenCalledWith('guides/web/poster-1-abcdef12.jpg');
  });

  it('delete keeps a file another video still uses', async () => {
    const { service, storage } = makeService([[row()], [], [{ id: 'other' }]]);
    await service.remove('11111111-1111-1111-1111-111111111111');
    expect(storage.delete).not.toHaveBeenCalled();
  });

  it('404s an unknown or malformed id', async () => {
    const { service } = makeService([[]]);
    await expect(service.get('11111111-1111-1111-1111-111111111111')).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.get('x')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reorder checks every id exists', async () => {
    const id1 = '11111111-1111-1111-1111-111111111111';
    const id2 = '22222222-2222-2222-2222-222222222222';
    const ok = makeService([[{ id: id1 }, { id: id2 }]]);
    expect(await ok.service.reorder({ items: [id2, id1] })).toEqual({ ok: true, updated: 2 });
    const missing = makeService([[{ id: id1 }]]);
    await expect(missing.service.reorder({ items: [id2, id1] })).rejects.toBeInstanceOf(NotFoundException);
  });
});
