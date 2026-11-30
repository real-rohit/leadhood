import { DEMO_MISS, ScrapingdogClient, cacheKey, cleanParams, type CachedResponse, type CallRecord, type ScrapingdogStore } from './scrapingdog.client.js';
import { ProviderError } from './provider-error.js';

class MemoryStore implements ScrapingdogStore {
  cache = new Map<string, CachedResponse>();
  calls: CallRecord[] = [];
  async get(key: string) {
    return this.cache.get(key) ?? null;
  }
  async set(key: string, _e: any, _p: any, value: CachedResponse) {
    this.cache.set(key, value);
  }
  async record(call: CallRecord) {
    this.calls.push(call);
  }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const noWait = async () => undefined;

describe('ScrapingdogClient', () => {
  it('calls the documented path with the key and caches the answer', async () => {
    const store = new MemoryStore();
    const fetchFn = jest.fn(async () => json(200, { search_results: [{ title: 'Glow Co' }] }));
    const sd = new ScrapingdogClient('KEY123', store, { fetchFn: fetchFn as any, wait: noWait });

    const first = await sd.mapsSearch('skincare in Jaipur', { country: 'in' });
    expect(first.cached).toBe(false);
    expect(first.credits).toBe(5);
    expect(first.data.search_results?.[0].title).toBe('Glow Co');
    const url = new URL((fetchFn.mock.calls[0] as any)[0]);
    expect(url.origin + url.pathname).toBe('https://api.scrapingdog.com/google_maps');
    expect(url.searchParams.get('api_key')).toBe('KEY123');
    expect(url.searchParams.get('query')).toBe('skincare in Jaipur');

    const second = await sd.mapsSearch('skincare in Jaipur', { country: 'in' });
    expect(second.cached).toBe(true);
    expect(second.credits).toBe(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(store.calls.map((c) => [c.endpoint, c.cached, c.credits])).toEqual([
      ['google_maps', false, 5],
      ['google_maps', true, 0],
    ]);
  });

  it('never puts the key in the cache key or the recorded params', async () => {
    expect(cleanParams('google', { api_key: 'SECRET', query: 'a' })).toEqual({ query: 'a' });
    expect(cacheKey('google', { api_key: 'SECRET', query: 'a' })).toBe(cacheKey('google', { query: 'a' }));
    const store = new MemoryStore();
    const sd = new ScrapingdogClient('SECRET', store, { fetchFn: (async () => json(200, {})) as any, wait: noWait });
    await sd.serp('a');
    expect(JSON.stringify(store.calls)).not.toContain('SECRET');
  });

  it('adds the fixed type=company for the company profile and counts 10 credits', async () => {
    const fetchFn = jest.fn(async () => json(200, { company_name: 'Amazon' }));
    const sd = new ScrapingdogClient('K', new MemoryStore(), { fetchFn: fetchFn as any, wait: noWait });
    const r = await sd.companyProfile('amazon');
    const url = new URL((fetchFn.mock.calls[0] as any)[0]);
    expect(url.pathname).toBe('/profile');
    expect(url.searchParams.get('type')).toBe('company');
    expect(url.searchParams.get('id')).toBe('amazon');
    expect(r.credits).toBe(10);
  });

  it('counts dynamic scraping at 5 credits and plain at 1', async () => {
    const fetchFn = jest.fn(async () => new Response('<html></html>', { status: 200, headers: { 'content-type': 'text/html' } }));
    const sd = new ScrapingdogClient('K', new MemoryStore(), { fetchFn: fetchFn as any, wait: noWait });
    expect((await sd.scrape('https://a.com')).credits).toBe(1);
    expect((await sd.scrape('https://b.com', { dynamic: true })).credits).toBe(5);
    expect((await sd.scrape('https://a.com')).data).toBe('<html></html>');
  });

  it('retries 5xx and then succeeds', async () => {
    const fetchFn = jest
      .fn()
      .mockResolvedValueOnce(json(503, 'busy'))
      .mockResolvedValueOnce(json(200, { news_results: [] }));
    const sd = new ScrapingdogClient('K', new MemoryStore(), { fetchFn, wait: noWait });
    await expect(sd.news('Acme funding')).resolves.toMatchObject({ cached: false });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('retries the 400/410 "something went wrong, try again" Scrapingdog sends for passing failures', async () => {
    const f = jest
      .fn()
      .mockResolvedValueOnce(json(410, { message: 'Something went wrong, you will be not charged for this request. Please try again' }))
      .mockResolvedValueOnce(json(400, { message: 'Something went wrong, please try again', status: 400 }))
      .mockResolvedValueOnce(json(200, { jobs_results: [] }));
    const sd = new ScrapingdogClient('K', new MemoryStore(), { fetchFn: f, wait: noWait });
    await expect(sd.jobs('marketing Glow')).resolves.toMatchObject({ cached: false });
    expect(f).toHaveBeenCalledTimes(3);
    const plain400 = jest.fn(async () => json(400, { message: 'query is required' }));
    await expect(new ScrapingdogClient('K', new MemoryStore(), { fetchFn: plain400 as any, wait: noWait }).serp('')).rejects.toMatchObject({ code: 'failed' });
    expect(plain400).toHaveBeenCalledTimes(1);
  });

  it('maps 401 to bad_key without retrying', async () => {
    const fetchFn = jest.fn(async () => json(401, 'bad'));
    const sd = new ScrapingdogClient('K', new MemoryStore(), { fetchFn: fetchFn as any, wait: noWait });
    await expect(sd.jobs('marketing manager Jaipur')).rejects.toMatchObject({ code: 'bad_key' });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('maps the 400 "api_key is not valid" that /account sends to bad_key', async () => {
    const f = jest.fn(async () => json(400, { message: 'api_key is not valid', success: false }));
    await expect(new ScrapingdogClient('K', new MemoryStore(), { fetchFn: f as any, wait: noWait }).account()).rejects.toMatchObject({ code: 'bad_key' });
    const other = jest.fn(async () => json(400, { message: 'query is required' }));
    await expect(new ScrapingdogClient('K', new MemoryStore(), { fetchFn: other as any, wait: noWait }).serp('')).rejects.toMatchObject({ code: 'failed' });
  });

  it('maps 402 to no_credits at once; 429 is "too many at once" (rate_limited) unless it talks about credits', async () => {
    const f402 = jest.fn(async () => json(402, 'pay'));
    await expect(new ScrapingdogClient('K', new MemoryStore(), { fetchFn: f402 as any, wait: noWait }).serp('x')).rejects.toMatchObject({ code: 'no_credits' });
    expect(f402).toHaveBeenCalledTimes(1);
    const f429 = jest.fn(async () => json(429, { message: 'Too many concurrent requests' }));
    await expect(new ScrapingdogClient('K', new MemoryStore(), { fetchFn: f429 as any, wait: noWait, maxAttempts: 3 }).serp('x')).rejects.toMatchObject({ code: 'rate_limited' });
    expect(f429).toHaveBeenCalledTimes(3);
    const f429c = jest.fn(async () => json(429, { message: 'You have exhausted your credits' }));
    await expect(new ScrapingdogClient('K', new MemoryStore(), { fetchFn: f429c as any, wait: noWait, maxAttempts: 2 }).serp('x')).rejects.toMatchObject({ code: 'no_credits' });
  });

  it('never has more live calls in flight than SCRAPINGDOG_CONCURRENCY', async () => {
    const before = process.env.SCRAPINGDOG_CONCURRENCY;
    process.env.SCRAPINGDOG_CONCURRENCY = '2';
    let inFlight = 0;
    let peak = 0;
    const fetchFn = (async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight--;
      return json(200, { jobs_results: [] });
    }) as any;
    try {
      const sd = new ScrapingdogClient('K', new MemoryStore(), { fetchFn, wait: noWait });
      await Promise.all(['a', 'b', 'c', 'd', 'e', 'f'].map((q) => sd.jobs(q)));
      expect(peak).toBe(2);
    } finally {
      if (before === undefined) delete process.env.SCRAPINGDOG_CONCURRENCY;
      else process.env.SCRAPINGDOG_CONCURRENCY = before;
    }
  });

  it('turns a network failure into a failed error without the URL (it holds the key)', async () => {
    const sd = new ScrapingdogClient('SECRET', new MemoryStore(), {
      fetchFn: (async () => {
        throw new Error('connect ECONNREFUSED https://api.scrapingdog.com/google?api_key=SECRET');
      }) as any,
      wait: noWait,
      maxAttempts: 2,
    });
    const err = await sd.serp('x').catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(err.message).not.toContain('SECRET');
  });

  it('demo mode serves the cache and never fetches', async () => {
    const store = new MemoryStore();
    store.cache.set(cacheKey('google_jobs', { query: 'q' }), { body: '{"jobs_results":[{"title":"SEO lead"}]}', contentType: 'application/json' });
    const fetchFn = jest.fn();
    const sd = new ScrapingdogClient(null, store, { demoMode: true, fetchFn, wait: noWait });
    await expect(sd.jobs('q')).resolves.toMatchObject({ cached: true, data: { jobs_results: [{ title: 'SEO lead' }] } });
    await expect(sd.jobs('other')).rejects.toThrow(DEMO_MISS);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('does not cache the account call', async () => {
    const fetchFn = jest.fn(async () => json(200, { requestLimit: 1000, requestUsed: 10 }));
    const sd = new ScrapingdogClient('K', new MemoryStore(), { fetchFn: fetchFn as any, wait: noWait });
    await sd.account();
    await sd.account();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
