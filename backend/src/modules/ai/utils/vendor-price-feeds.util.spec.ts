import {
  combineFeeds,
  evaluatePriceRow,
  guessPriceKind,
  isPriceCheckStale,
  parseLiteLlmPrices,
  parseOpenRouterPrices,
  priceAlertFingerprint,
  rowsToAlert,
  vendorPriceAlertText,
  type AlertRow,
} from './vendor-price-feeds.util.js';
import { DEFAULT_VENDOR_PRICE_POLICY } from './vendor-price-overlay.util.js';

/** Trimmed copy of real LiteLLM entries (model_prices_and_context_window.json, 2026-11). */
const LITELLM = {
  sample_spec: { input_cost_per_token: 0, litellm_provider: 'openai', mode: 'chat' },
  'claude-sonnet-4-5': {
    litellm_provider: 'anthropic',
    mode: 'chat',
    input_cost_per_token: 3e-6,
    output_cost_per_token: 1.5e-5,
    cache_read_input_token_cost: 3e-7,
  },
  'claude-sonnet-4-5-20250929': {
    litellm_provider: 'anthropic',
    mode: 'chat',
    input_cost_per_token: 3e-6,
    output_cost_per_token: 1.6e-5,
    cache_read_input_token_cost: 3e-7,
  },
  'claude-haiku-5-5': { litellm_provider: 'anthropic', mode: 'chat', input_cost_per_token: 1e-7, output_cost_per_token: 5e-7 },
  'gemini/gemini-3.5-flash': {
    litellm_provider: 'gemini',
    mode: 'chat',
    input_cost_per_token: 1.5e-6,
    output_cost_per_token: 9e-6,
    cache_read_input_token_cost: 1.5e-7,
  },
  // Vertex copy of the same model: not our provider, skipped.
  'gemini-3.5-flash': { litellm_provider: 'vertex_ai-language-models', mode: 'chat', input_cost_per_token: 9, output_cost_per_token: 9 },
  'gemini/gemini-embedding-2': {
    litellm_provider: 'gemini',
    mode: 'embedding',
    input_cost_per_token: 2e-7,
    input_cost_per_image_token: 4.5e-7,
    input_cost_per_audio_token: 6.5e-6,
    input_cost_per_video_token: 1.2e-5,
    output_cost_per_token: 0,
  },
  'gemini/veo-3.1-fast-generate-preview': { litellm_provider: 'gemini', mode: 'video_generation', output_cost_per_second: 0.1 },
  'gemini/gemini-2.5-pro': { litellm_provider: 'gemini', mode: 'chat', input_cost_per_token: 1.25e-6, output_cost_per_token: 1e-5 },
  'gemini/broken': { litellm_provider: 'gemini', mode: 'chat', input_cost_per_token: 'n/a' },
};

const WANTED = new Set([
  'claude:claude-sonnet-4-5',
  'claude:claude-haiku-5-5',
  'gemini:gemini-3.5-flash',
  'gemini:gemini-embedding-2',
  'gemini:veo-3.1-fast-generate-preview',
  'gemini:broken',
]);

describe('parseLiteLlmPrices', () => {
  const prices = parseLiteLlmPrices(LITELLM, WANTED);
  const by = new Map(prices.map((p) => [p.key, p]));

  it('keeps only wanted models of our providers, in USD per 1M', () => {
    expect([...by.keys()].sort()).toEqual([
      'claude:claude-haiku-5-5',
      'claude:claude-sonnet-4-5',
      'gemini:gemini-3.5-flash',
      'gemini:gemini-embedding-2',
      'gemini:veo-3.1-fast-generate-preview',
    ]);
    expect(by.get('gemini:gemini-3.5-flash')!.rates).toEqual({ input: 1.5, output: 9, cached: 0.15 });
    expect(by.get('claude:claude-haiku-5-5')!.rates).toEqual({ input: 0.1, output: 0.5 });
  });

  it('dated and undated ids of one model merge to the higher price per field', () => {
    expect(by.get('claude:claude-sonnet-4-5')!.rates).toEqual({ input: 3, output: 16, cached: 0.3 });
  });

  it('reads embedding modalities and video seconds', () => {
    expect(by.get('gemini:gemini-embedding-2')).toMatchObject({ kind: 'embedding', rates: { text: 0.2, image: 0.45, audio: 6.5, video: 12 } });
    expect(by.get('gemini:veo-3.1-fast-generate-preview')).toMatchObject({ kind: 'media', rates: { usdPerSecond: 0.1 } });
  });

  it('survives junk', () => {
    expect(parseLiteLlmPrices(null, WANTED)).toEqual([]);
    expect(parseLiteLlmPrices('x', WANTED)).toEqual([]);
  });
});

describe('parseOpenRouterPrices', () => {
  const json = {
    data: [
      { id: 'anthropic/claude-sonnet-4.5', pricing: { prompt: '0.000003', completion: '0.000015', input_cache_read: '0.0000003' } },
      { id: 'anthropic/claude-sonnet-4.5:thinking', pricing: { prompt: '1', completion: '1' } },
      { id: 'google/gemini-3.5-flash', pricing: { prompt: '0.0000015', completion: '0.000009' } },
      { id: 'google/gemini-free', pricing: { prompt: '0', completion: '0' } },
      { id: 'openai/gpt-5', pricing: { prompt: '0.00001', completion: '0.00003' } },
      { id: 'anthropic/claude-haiku-5.5', pricing: { prompt: '-1', completion: '0.0000005' } },
    ],
  };

  it('maps ids to ours and skips variants, free and variable prices', () => {
    const prices = parseOpenRouterPrices(json, new Set([...WANTED, 'gemini:gemini-free']));
    expect(prices.map((p) => p.key).sort()).toEqual(['claude:claude-sonnet-4-5', 'gemini:gemini-3.5-flash']);
    expect(prices.find((p) => p.key === 'claude:claude-sonnet-4-5')!.rates).toEqual({ input: 3, output: 15, cached: 0.3 });
  });

  it('survives junk', () => {
    expect(parseOpenRouterPrices({}, WANTED)).toEqual([]);
  });
});

describe('combineFeeds', () => {
  it('the first feed wins, later ones fill the gaps', () => {
    const lite = parseLiteLlmPrices(LITELLM, WANTED).filter((p) => p.key !== 'gemini:gemini-3.5-flash');
    const or = parseOpenRouterPrices(
      { data: [{ id: 'google/gemini-3.5-flash', pricing: { prompt: '0.000002', completion: '0.00001' } }, { id: 'anthropic/claude-sonnet-4.5', pricing: { prompt: '1', completion: '1' } }] },
      WANTED,
    );
    const all = combineFeeds(lite, or);
    expect(all.get('gemini:gemini-3.5-flash')!.source).toBe('openrouter');
    expect(all.get('claude:claude-sonnet-4-5')!.source).toBe('litellm');
  });
});

describe('evaluatePriceRow', () => {
  const p = DEFAULT_VENDOR_PRICE_POLICY;
  it('not in feed when nothing is live or nothing overlaps', () => {
    expect(evaluatePriceRow({ input: 1 }, null, null, p).status).toBe('not_in_feed');
    expect(evaluatePriceRow({ usdPerCall: 0.04 }, { usdPerSecond: 0.1 }, null, p).status).toBe('not_in_feed');
  });
  it('status and billed price', () => {
    expect(evaluatePriceRow({ input: 1, output: 5 }, { input: 1.1, output: 5 }, null, p)).toMatchObject({
      status: 'raised',
      effective: { input: 1.1, output: 5 },
    });
    expect(evaluatePriceRow({ input: 1, output: 5 }, { input: 0.5, output: 5 }, null, p)).toMatchObject({
      status: 'pending_lower',
      effective: { input: 1, output: 5 },
    });
  });
});

describe('manual price checks', () => {
  const now = new Date('2026-11-12T00:00:00Z');
  it('never checked, or older than the limit, is stale', () => {
    expect(isPriceCheckStale(null, now, 60)).toBe(true);
    expect(isPriceCheckStale('nonsense', now, 60)).toBe(true);
    expect(isPriceCheckStale('2026-09-01T00:00:00Z', now, 60)).toBe(true);
    expect(isPriceCheckStale('2026-10-01T00:00:00Z', now, 60)).toBe(false);
  });
  it('guesses the kind of a model no feed lists', () => {
    expect(guessPriceKind('veo-4-preview')).toBe('media');
    expect(guessPriceKind('gemini-embedding-3')).toBe('embedding');
    expect(guessPriceKind('claude-new-1')).toBe('tokens');
  });
});

describe('alerts', () => {
  const row = (over: Partial<AlertRow>): AlertRow => ({
    key: 'claude:claude-sonnet-4-5',
    model: 'claude-sonnet-4-5',
    vendor: 'claude',
    status: 'raised',
    base: { input: 3 },
    live: { input: 4 },
    alertedFingerprint: null,
    ...over,
  });

  it('alerts each change once; a new number alerts again', () => {
    const first = row({});
    expect(rowsToAlert([first])).toHaveLength(1);
    const told = row({ alertedFingerprint: priceAlertFingerprint('raised', { input: 4 }) });
    expect(rowsToAlert([told])).toHaveLength(0);
    expect(rowsToAlert([row({ live: { input: 4.5 }, alertedFingerprint: told.alertedFingerprint })])).toHaveLength(1);
  });

  it('same or missing prices never alert', () => {
    expect(rowsToAlert([row({ status: 'same' }), row({ status: 'not_in_feed', live: null })])).toHaveLength(0);
  });

  it('fingerprint ignores key order', () => {
    expect(priceAlertFingerprint('raised', { a: 1, b: 2 })).toBe(priceAlertFingerprint('raised', { b: 2, a: 1 }));
  });

  it('builds one English notification, capped at 1000 characters', () => {
    expect(vendorPriceAlertText([], [], 60)).toBeNull();
    const t = vendorPriceAlertText([row({}), row({ model: 'gemini-3.5-flash', status: 'pending_lower' })], [{ label: 'ElevenLabs (voice)' }], 60)!;
    expect(t.title).toBe('Vendor prices: 2 changes');
    expect(t.content).toContain('claude-sonnet-4-5: price went up');
    expect(t.content).toContain('waiting for your review');
    expect(t.content).toContain('Not checked in 60 days: ElevenLabs (voice)');
    const many = Array.from({ length: 50 }, (_, i) => row({ model: `model-${'x'.repeat(80)}-${i}` }));
    const long = vendorPriceAlertText(many, [], 60)!;
    expect(long.content.length).toBeLessThanOrEqual(1000);
    expect(long.content).toContain('and 44 more');
    expect(vendorPriceAlertText([], [{ label: 'HeyGen' }], 60)!.title).toBe('Vendor prices: 1 to check');
  });
});
