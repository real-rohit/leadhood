import {
  DEFAULT_VENDOR_PRICE_POLICY,
  clearLivePrices,
  livePriceCacheInfo,
  mergeRate,
  mergeRates,
  normalizeModelId,
  setLivePrices,
  withLiveMediaPrice,
  type LivePriceEntry,
} from './vendor-price-overlay.util.js';
import { claudeCallCostUsd, claudeRatesFor, claudeTableRatesFor } from './claude-pricing.util.js';
import { geminiRatesFor, geminiTableRatesFor } from './gemini-pricing.util.js';
import { embeddingCostUsd, embeddingPricePerM, GEMINI_EMBEDDING_2_PRICE_PER_M } from './multimodal-embedding.util.js';
import { DEFAULT_MEDIA_PRICES, mediaCostUsd, mediaPriceFor, mediaQuoteUsd, tableMediaPriceFor } from './ai-credits.util.js';

const entry = (over: Partial<LivePriceEntry> & Pick<LivePriceEntry, 'key' | 'vendor' | 'model' | 'kind' | 'rates'>): LivePriceEntry => ({
  source: 'litellm',
  fetchedAt: '2026-11-12T00:00:00.000Z',
  approved: null,
  ...over,
});

afterEach(() => clearLivePrices());

describe('mergeRate (safety rules)', () => {
  const p = DEFAULT_VENDOR_PRICE_POLICY;

  it('keeps our price when there is no live value', () => {
    expect(mergeRate(3, undefined, undefined, p)).toEqual({ value: 3, status: 'base' });
    expect(mergeRate(3, Number.NaN, undefined, p)).toEqual({ value: 3, status: 'base' });
    expect(mergeRate(3, -1, undefined, p)).toEqual({ value: 3, status: 'base' });
  });

  it('same price → same', () => {
    expect(mergeRate(3, 3.0000000000001, undefined, p)).toEqual({ value: 3, status: 'same' });
  });

  it('raises at once (protects the margin)', () => {
    expect(mergeRate(3, 4.5, undefined, p)).toEqual({ value: 4.5, status: 'raised' });
  });

  it('a small cut within the tolerance is used', () => {
    expect(mergeRate(3, 2.95, undefined, p)).toEqual({ value: 2.95, status: 'lowered' });
  });

  it('a bigger cut waits for review and keeps our price', () => {
    expect(mergeRate(3, 2, undefined, p)).toEqual({ value: 3, status: 'pending_lower' });
  });

  it('an approved cut is used, but only for the exact approved value', () => {
    expect(mergeRate(3, 2, 2, p)).toEqual({ value: 2, status: 'lowered' });
    expect(mergeRate(3, 1.5, 2, p)).toEqual({ value: 3, status: 'pending_lower' });
  });

  it('rejects absurd values (more than 5x either way), even when approved', () => {
    expect(mergeRate(3, 15.01, undefined, p)).toEqual({ value: 3, status: 'rejected' });
    expect(mergeRate(3, 0.5, 0.5, p)).toEqual({ value: 3, status: 'rejected' });
    expect(mergeRate(3, 15, undefined, p)).toEqual({ value: 15, status: 'raised' });
  });

  it('our price 0 (free) has no ratio: keep it and flag a non-zero feed value', () => {
    expect(mergeRate(0, 0, undefined, p)).toEqual({ value: 0, status: 'same' });
    expect(mergeRate(0, 0.2, undefined, p)).toEqual({ value: 0, status: 'rejected' });
  });

  it('uses a custom policy', () => {
    const strict = { ...p, lowerTolerance: 0, maxRatio: 2 };
    expect(mergeRate(3, 2.95, undefined, strict).status).toBe('pending_lower');
    expect(mergeRate(3, 7, undefined, strict).status).toBe('rejected');
  });
});

describe('mergeRates', () => {
  it('checks each field on its own and reports the worst status', () => {
    const r = mergeRates({ input: 3, output: 15, cached: 0.3 }, { input: 2, output: 18, cached: 0.3 });
    expect(r.value).toEqual({ input: 3, output: 18, cached: 0.3 });
    expect(r.fields).toEqual({ input: 'pending_lower', output: 'raised', cached: 'same' });
    expect(r.status).toBe('pending_lower');
  });

  it('ignores feed fields we do not bill and keeps ours that the feed lacks', () => {
    const r = mergeRates({ input: 1, output: 5, cached: 0.1, storagePerHour: 1 }, { input: 1.2, output: 5, weird: 99 });
    expect(r.value).toEqual({ input: 1.2, output: 5, cached: 0.1, storagePerHour: 1 });
    expect(r.status).toBe('raised');
  });

  it('a rejected field outranks a raise', () => {
    expect(mergeRates({ input: 1, output: 5 }, { input: 1.5, output: 100 }).status).toBe('rejected');
  });
});

describe('normalizeModelId', () => {
  it.each([
    ['claude', 'claude-sonnet-4-5-20250929', 'claude-sonnet-4-5'],
    ['claude', 'anthropic/claude-sonnet-4.5', 'claude-sonnet-4-5'],
    ['claude', 'us.anthropic.claude-haiku-4-5-20251001-v1:0', 'claude-haiku-4-5'],
    ['claude', 'claude-opus-4-6[1m]', 'claude-opus-4-6'],
    ['claude', 'Claude-Haiku-5-5', 'claude-haiku-5-5'],
    ['gemini', 'gemini/gemini-3.5-flash', 'gemini-3.5-flash'],
    ['gemini', 'models/gemini-2.5-flash', 'gemini-2.5-flash'],
    ['gemini', 'google/gemini-2.5-flash-lite', 'gemini-2.5-flash-lite'],
    ['gemini', 'gemini-flash-latest', 'gemini-flash'],
  ] as const)('%s %s → %s', (vendor, id, out) => {
    expect(normalizeModelId(vendor, id)).toBe(out);
  });
});

describe('cost functions read live prices first', () => {
  it('no cache → the hardcoded table, unchanged', () => {
    expect(claudeRatesFor('claude-sonnet-4-5')).toBe(claudeTableRatesFor('claude-sonnet-4-5'));
    expect(geminiRatesFor('gemini-3.5-flash')).toBe(geminiTableRatesFor('gemini-3.5-flash'));
    expect(embeddingPricePerM()).toEqual(GEMINI_EMBEDDING_2_PRICE_PER_M);
    expect(livePriceCacheInfo().entries).toBe(0);
  });

  it('a Claude raise is billed at once (dated model id matches the live row)', () => {
    const base = claudeTableRatesFor('claude-sonnet-4-5');
    setLivePrices([
      entry({ key: 'claude:claude-sonnet-4-5', vendor: 'claude', model: 'claude-sonnet-4-5', kind: 'tokens', rates: { input: base.input * 2, output: base.output, cached: base.cached } }),
    ]);
    const r = claudeRatesFor('claude-sonnet-4-5-20250929');
    expect(r.input).toBeCloseTo(base.input * 2);
    expect(r.output).toBe(base.output);
    const cost = claudeCallCostUsd('claude-sonnet-4-5-20250929', { promptTokens: 1_000_000, completionTokens: 0 });
    expect(cost).toBeCloseTo(base.input * 2);
    // Another model is untouched.
    expect(claudeRatesFor('claude-opus-4-5')).toEqual(claudeTableRatesFor('claude-opus-4-5'));
  });

  it('a big Gemini cut is not used until approved', () => {
    const base = geminiTableRatesFor('gemini-3.5-flash');
    const live = { input: base.input / 2, output: base.output, cached: base.cached };
    setLivePrices([entry({ key: 'gemini:gemini-3.5-flash', vendor: 'gemini', model: 'gemini-3.5-flash', kind: 'tokens', rates: live })]);
    expect(geminiRatesFor('gemini-3.5-flash').input).toBe(base.input);
    setLivePrices([entry({ key: 'gemini:gemini-3.5-flash', vendor: 'gemini', model: 'gemini-3.5-flash', kind: 'tokens', rates: live, approved: live })]);
    expect(geminiRatesFor('gemini-3.5-flash').input).toBeCloseTo(base.input / 2);
    // Fields the feed has no value for (storagePerHour) stay ours.
    expect(geminiRatesFor('gemini-3.5-flash').storagePerHour).toBe(base.storagePerHour);
  });

  it('raises the Claude long-prompt tier by the same factor, never lowers it', () => {
    const base = claudeTableRatesFor('claude-haiku-5-5');
    expect(base.longPrompt).toBeDefined();
    setLivePrices([
      entry({ key: 'claude:claude-haiku-5-5', vendor: 'claude', model: 'claude-haiku-5-5', kind: 'tokens', rates: { input: base.input * 1.5, output: base.output * 0.99, cached: base.cached } }),
    ]);
    const r = claudeRatesFor('claude-haiku-5-5');
    expect(r.longPrompt!.input).toBeCloseTo(base.longPrompt!.input * 1.5);
    expect(r.longPrompt!.output).toBe(base.longPrompt!.output);
  });

  it('rejects an absurd feed value for a model', () => {
    const base = claudeTableRatesFor('claude-opus-5-5');
    setLivePrices([
      entry({ key: 'claude:claude-opus-5-5', vendor: 'claude', model: 'claude-opus-5-5', kind: 'tokens', rates: { input: base.input * 100, output: base.output, cached: base.cached } }),
    ]);
    expect(claudeRatesFor('claude-opus-5-5').input).toBe(base.input);
  });

  it('embedding prices per modality', () => {
    setLivePrices([
      entry({ key: 'gemini:gemini-embedding-2', vendor: 'gemini', model: 'gemini-embedding-2', kind: 'embedding', rates: { text: 0.3, image: 0.45 } }),
    ]);
    expect(embeddingPricePerM()).toEqual({ ...GEMINI_EMBEDDING_2_PRICE_PER_M, text: 0.3 });
    expect(embeddingCostUsd({ textTokens: 1_000_000, imageTokens: 0, audioTokens: 0, videoTokens: 0 })).toBeCloseTo(0.3);
  });

  it('a kind mismatch is ignored (a media row never changes token rates)', () => {
    setLivePrices([entry({ key: 'claude:claude-sonnet-4-5', vendor: 'claude', model: 'claude-sonnet-4-5', kind: 'media', rates: { input: 99 } })]);
    expect(claudeRatesFor('claude-sonnet-4-5')).toEqual(claudeTableRatesFor('claude-sonnet-4-5'));
  });
});

describe('media prices: live → System Console override → default', () => {
  const veo = 'veo-3.1-fast-generate-preview';

  it('a live Veo raise beats the default row', () => {
    const base = tableMediaPriceFor(DEFAULT_MEDIA_PRICES, 'gemini', veo)!;
    setLivePrices([entry({ key: `gemini:${veo}`, vendor: 'gemini', model: veo, kind: 'media', rates: { usdPerSecond: base.usdPerSecond! * 1.5 } })]);
    expect(mediaPriceFor(DEFAULT_MEDIA_PRICES, 'gemini', veo)!.usdPerSecond).toBeCloseTo(base.usdPerSecond! * 1.5);
    expect(mediaCostUsd(DEFAULT_MEDIA_PRICES, 'gemini', veo, { seconds: 8 })).toBeCloseTo(8 * base.usdPerSecond! * 1.5);
  });

  it('a live cut is checked against the System Console override, not the default', () => {
    const prices = { ...DEFAULT_MEDIA_PRICES, 'gemini:veo-3.1-fast*': { usdPerSecond: 0.2 } };
    setLivePrices([entry({ key: `gemini:${veo}`, vendor: 'gemini', model: veo, kind: 'media', rates: { usdPerSecond: 0.1 } })]);
    expect(mediaPriceFor(prices, 'gemini', veo)!.usdPerSecond).toBe(0.2);
  });

  it('a Gemini feed row never prices another vendor', () => {
    setLivePrices([entry({ key: 'gemini:eleven_v3', vendor: 'gemini', model: 'eleven_v3', kind: 'media', rates: { usdPer1kChars: 9 } })]);
    expect(mediaPriceFor(DEFAULT_MEDIA_PRICES, 'elevenlabs', 'eleven_v3')).toEqual(DEFAULT_MEDIA_PRICES['elevenlabs:*']);
    expect(withLiveMediaPrice('gemini', veo, null)).toBeNull();
  });
});

describe('media prices from the vendor price APIs (fal, ElevenLabs)', () => {
  const fal = 'fal-ai/kling-video/v2.1/standard';
  const falEntry = (rates: Record<string, number>, approved: Record<string, number> | null = null) =>
    entry({ key: `fal:${fal}`, vendor: 'fal', model: fal, kind: 'media', rates, source: 'vendor_api', approved });

  it('a fal raise is billed at once (quote and charge)', () => {
    setLivePrices([falEntry({ usdPerSecond: 0.07 })]);
    expect(withLiveMediaPrice('fal', fal, { usdPerSecond: 0.056 })).toEqual({ usdPerSecond: 0.07 });
    // The table price of a 5 s clip (0.28) is lifted to the live rate.
    expect(mediaQuoteUsd({}, 'fal', fal, { seconds: 5 }, 0.28)).toBeCloseTo(0.35, 6);
  });

  it('a bigger fal cut waits for approval; an approved one is billed', () => {
    setLivePrices([falEntry({ usdPerSecond: 0.04 })]);
    expect(mediaQuoteUsd({}, 'fal', fal, { seconds: 5 }, 0.28)).toBeCloseTo(0.28, 6);
    setLivePrices([falEntry({ usdPerSecond: 0.04 }, { usdPerSecond: 0.04 })]);
    expect(mediaQuoteUsd({}, 'fal', fal, { seconds: 5 }, 0.28)).toBeCloseTo(0.2, 6);
  });

  it('a fal price more than 5x off is ignored', () => {
    setLivePrices([falEntry({ usdPerSecond: 3 })]);
    expect(mediaQuoteUsd({}, 'fal', fal, { seconds: 5 }, 0.28)).toBeCloseTo(0.28, 6);
  });

  it('a live ElevenLabs price sits on top of the System Console override', () => {
    setLivePrices([entry({ key: 'elevenlabs:eleven_flash_v2_5', vendor: 'elevenlabs', model: 'eleven_flash_v2_5', kind: 'media', rates: { usdPer1kChars: 0.08 }, source: 'vendor_api' })]);
    const prices = { 'elevenlabs:eleven_flash_v2_5': { usdPer1kChars: 0.06 } };
    expect(mediaQuoteUsd(prices, 'elevenlabs', 'eleven_flash_v2_5', { characters: 2000 }, 0.1)).toBeCloseTo(0.16, 6);
  });

  it('without a live row nothing changes', () => {
    expect(mediaQuoteUsd({}, 'fal', fal, { seconds: 5 }, 0.28)).toBe(0.28);
    expect(mediaQuoteUsd({}, 'runway', 'gen4_turbo', { seconds: 5 }, 0.25)).toBe(0.25);
  });
});
