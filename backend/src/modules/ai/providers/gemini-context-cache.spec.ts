import { GeminiContextCacheRegistry, CACHE_TTL_SECONDS, REFRESH_WINDOW_MS } from './gemini-context-cache.js';
import { geminiCallCostUsd } from '../utils/gemini-pricing.util.js';
import { PROMPT_CACHE_BREAK, splitCacheablePrompt, stripCacheBreak } from '../utils/prompt-cache-split.util.js';

const okCreate = (name = 'cachedContents/abc', tokens = 5563) =>
  jest.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ name, usageMetadata: { totalTokenCount: tokens } }),
  });

const params = { apiKey: 'k', model: 'gemini-3.1-flash-lite', staticPart: 'STATIC', tools: [{ functionDeclarations: [] }] };

describe('prompt cache split (§10ai)', () => {
  it('splits on the marker and strips it for non-cache consumers', () => {
    const p = `static${PROMPT_CACHE_BREAK}dynamic`;
    expect(splitCacheablePrompt(p)).toEqual({ staticPart: 'static', dynamicPart: 'dynamic' });
    expect(splitCacheablePrompt('no marker')).toBeNull();
    expect(stripCacheBreak(p)).toBe('static\ndynamic');
    expect(stripCacheBreak(undefined)).toBeUndefined();
  });
});

describe('GeminiContextCacheRegistry (§10ai)', () => {
  it('creates once, then reuses the same cache (createdTokens only on the creating call)', async () => {
    const fetchImpl = okCreate();
    const reg = new GeminiContextCacheRegistry(fetchImpl as any, () => 1_000_000);
    const a = await reg.acquire(params);
    const b = await reg.acquire(params);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(a).toMatchObject({ name: 'cachedContents/abc', createdTokens: 5563 });
    expect(b).toMatchObject({ name: 'cachedContents/abc', createdTokens: 0 });
    const body = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(body).toMatchObject({ model: 'models/gemini-3.1-flash-lite', ttl: `${CACHE_TTL_SECONDS}s` });
    expect(body.systemInstruction.parts[0].text).toBe('STATIC');
  });

  it('dedupes concurrent creates', async () => {
    const fetchImpl = okCreate();
    const reg = new GeminiContextCacheRegistry(fetchImpl as any);
    const [a, b] = await Promise.all([reg.acquire(params), reg.acquire(params)]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(a?.name).toBe(b?.name);
  });

  it('recreates near expiry, and keys separately per tools / static text', async () => {
    let now = 0;
    const fetchImpl = okCreate();
    const reg = new GeminiContextCacheRegistry(fetchImpl as any, () => now);
    await reg.acquire(params);
    now = (CACHE_TTL_SECONDS - 30) * 1000; // inside the reuse margin
    await reg.acquire(params);
    await reg.acquire({ ...params, tools: [{ functionDeclarations: [{ name: 'x' }] }] });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('R1: lives an hour and a reuse near expiry extends the TTL in place instead of re-creating', async () => {
    expect(CACHE_TTL_SECONDS).toBeGreaterThanOrEqual(3600);
    let now = 0;
    const fetchImpl = jest.fn(async (url: string, init: any) => {
      if (init.method === 'PATCH') {
        return { ok: true, status: 200, json: async () => ({ name: 'cachedContents/abc', expireTime: new Date(now + CACHE_TTL_SECONDS * 1000).toISOString() }) };
      }
      return { ok: true, status: 200, json: async () => ({ name: 'cachedContents/abc', usageMetadata: { totalTokenCount: 5563 } }) };
    });
    const reg = new GeminiContextCacheRegistry(fetchImpl as any, () => now);
    await reg.acquire(params);
    now = CACHE_TTL_SECONDS * 1000 - REFRESH_WINDOW_MS + 1000; // inside the refresh window, outside the reuse margin
    const h = await reg.acquire(params);
    expect(h?.createdTokens).toBe(0);
    await new Promise((r) => setImmediate(r));
    const patch = fetchImpl.mock.calls.find(([, init]) => init.method === 'PATCH')!;
    expect(String(patch[0])).toContain('cachedContents/abc?updateMask=ttl');
    expect(JSON.parse(patch[1].body)).toEqual({ ttl: `${CACHE_TTL_SECONDS}s` });
    // After the refresh the old expiry has passed but the entry is still reused — no new create.
    now = CACHE_TTL_SECONDS * 1000 + 5 * 60_000;
    await reg.acquire(params);
    expect(fetchImpl.mock.calls.filter(([, init]) => init.method === 'POST')).toHaveLength(1);
  });

  it('remembers a failed create (e.g. prompt under the minimum) and returns null without retrying', async () => {
    const fetchImpl = jest.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({ error: { message: 'too small' } }) });
    const reg = new GeminiContextCacheRegistry(fetchImpl as any, () => 0);
    expect(await reg.acquire(params)).toBeNull();
    expect(await reg.acquire(params)).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('evict forces a fresh create', async () => {
    const fetchImpl = okCreate();
    const reg = new GeminiContextCacheRegistry(fetchImpl as any, () => 0);
    const h = await reg.acquire(params);
    reg.evict(h!.key);
    await reg.acquire(params);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('geminiCallCostUsd (§10ai)', () => {
  it('bills cached tokens once, at the cached rate (promptTokens already includes them)', () => {
    // 5873 prompt of which 5563 cached, 100 out, on 3.1-flash-lite
    expect(geminiCallCostUsd('gemini-3.1-flash-lite', { promptTokens: 5873, cachedTokens: 5563, completionTokens: 100 }))
      .toBeCloseTo((310 * 0.25 + 5563 * 0.025 + 100 * 1.5) / 1e6, 12);
  });

  it('adds cache write + storage for the call that created the cache', () => {
    const base = geminiCallCostUsd('gemini-3.1-flash-lite', { promptTokens: 1000 });
    const withCreate = geminiCallCostUsd('gemini-3.1-flash-lite', { promptTokens: 1000, cacheCreatedTokens: 5563, cacheTtlSeconds: 600 });
    expect(withCreate - base).toBeCloseTo((5563 * 0.25 + 5563 * 1.0 * (600 / 3600)) / 1e6, 12);
  });

  it('prices 3.5-flash-lite separately from 3.5-flash, and knows 3.8-flash', () => {
    expect(geminiCallCostUsd('gemini-3.5-flash-lite', { promptTokens: 1e6 })).toBeCloseTo(0.3);
    expect(geminiCallCostUsd('gemini-3.5-flash', { promptTokens: 1e6 })).toBeCloseTo(1.5);
    // 3.8-flash promo price runs through 2026-12-31 (pinned so the spec does not change on 2027-01-01).
    jest.useFakeTimers({ now: new Date('2026-11-12T00:00:00Z') });
    try {
      expect(geminiCallCostUsd('gemini-3.8-flash', { promptTokens: 1e6 })).toBeCloseTo(0.75);
    } finally {
      jest.useRealTimers();
    }
  });
});
