import {
  IMAGE_REACHABILITY_CACHE_PREFIX,
  imageReachabilityCacheKey,
  probeImageUrl,
} from './product-image-reachability.util.js';

describe('product-image-reachability.util', () => {
  describe('imageReachabilityCacheKey', () => {
    it('returns stable hashed keys under the product prefix', () => {
      const a = imageReachabilityCacheKey('https://cdn.example.com/a.jpg');
      const b = imageReachabilityCacheKey('https://cdn.example.com/a.jpg');
      const c = imageReachabilityCacheKey('https://cdn.example.com/b.jpg');
      expect(a).toBe(b);
      expect(a).not.toBe(c);
      expect(a.startsWith(IMAGE_REACHABILITY_CACHE_PREFIX)).toBe(true);
    });
  });

  describe('probeImageUrl', () => {
    const originalFetch = global.fetch;

    afterEach(() => {
      global.fetch = originalFetch;
      jest.restoreAllMocks();
    });

    it('returns bad for non-http urls without fetching', async () => {
      global.fetch = jest.fn();
      await expect(probeImageUrl('not-a-url')).resolves.toBe('bad');
      await expect(probeImageUrl('')).resolves.toBe('bad');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('returns ok on HEAD 200', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        status: 200,
      });
      await expect(
        probeImageUrl('https://cdn.example.com/stone.jpg'),
      ).resolves.toBe('ok');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('returns bad on HEAD 404 without GET fallback', async () => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: false,
        status: 404,
      });
      await expect(
        probeImageUrl('https://cdn.example.com/missing.jpg'),
      ).resolves.toBe('bad');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    });

    it('falls back to GET when HEAD is 403 and keeps ok on 206', async () => {
      global.fetch = jest
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 403 })
        .mockResolvedValueOnce({ ok: true, status: 206 });
      await expect(
        probeImageUrl('https://cdn.example.com/stone.jpg'),
      ).resolves.toBe('ok');
      expect(global.fetch).toHaveBeenNthCalledWith(
        2,
        'https://cdn.example.com/stone.jpg',
        expect.objectContaining({
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
        }),
      );
    });

    it('returns unknown on timeout/network so callers can fail-open', async () => {
      global.fetch = jest.fn().mockRejectedValue(new Error('aborted'));
      await expect(
        probeImageUrl('https://cdn.example.com/slow.jpg'),
      ).resolves.toBe('unknown');
    });
  });
});
