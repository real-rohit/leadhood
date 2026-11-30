/**
 * Costing audit 2026-11-12 (text / LLM, embeddings, speech-to-text): price tables, unknown-model
 * fallbacks, thinking / audio / cache tokens, grounding fees, credit rounding and top-up packs.
 */
import { creditsForCostUsd, DEFAULT_AI_CREDITS, parseAiCreditsSettings, topupPackCostInr } from './ai-credits.util.js';
import { claudeCallCostUsd, claudeRatesFor } from './claude-pricing.util.js';
import { geminiCallCostUsd, geminiGroundingFeeUsd, geminiRatesFor, readGeminiUsage } from './gemini-pricing.util.js';
import {
  estimateAudioSeconds,
  openAiCompatCallCostUsd,
  openAiEmbeddingCostUsd,
  speechToTextCostUsd,
  UNKNOWN_RATES,
} from './openai-pricing.util.js';
import { textCallCostUsd } from './ai-call-cost.util.js';
import { estimateTextTokens } from './multimodal-embedding.util.js';
import { readOpenAiUsage } from '../providers/openai.provider.js';
import { AiEmptyResponseError, billedUsageOf } from '../errors/ai-empty-response.error.js';
import { ClaudeProvider } from '../providers/claude.provider.js';
import { GeminiProvider } from '../providers/gemini.provider.js';
import { GeminiContextCacheRegistry, CACHE_TTL_SECONDS } from '../providers/gemini-context-cache.js';

const M = 1_000_000;
const S = { margin: 2, usdInr: 88, creditsPerRupee: 1.5 };

describe('creditsForCostUsd: never rounds a paid call down, no float drift', () => {
  it('a tiny non-zero cost is at least 0.0001 credits (it was 0)', () => {
    expect(creditsForCostUsd(1e-7, S)).toBe(0.0001);
    expect(creditsForCostUsd(3e-7, S)).toBe(0.0001);
  });

  it('exact amounts stay exact (0.001 × 88 × 2 × 1.5 = 0.264, not 0.2641)', () => {
    expect(creditsForCostUsd(0.001, S)).toBe(0.264);
    expect(creditsForCostUsd(1, S)).toBe(264);
  });

  it('rounds a fraction up, never down', () => {
    // 0.0000041 × 264 = 0.0010824 → 0.0011
    expect(creditsForCostUsd(0.0000041, S)).toBe(0.0011);
  });

  it('zero, negative or NaN cost is 0 credits', () => {
    expect(creditsForCostUsd(0, S)).toBe(0);
    expect(creditsForCostUsd(-1, S)).toBe(0);
    expect(creditsForCostUsd(NaN, S)).toBe(0);
  });
});

describe('top-up packs never sell credits below cost', () => {
  it('the default packs are at the plan rate (1.5 credits per rupee) and above cost', () => {
    for (const p of DEFAULT_AI_CREDITS.topupPacks) {
      expect(p.credits / p.priceInr).toBeCloseTo(DEFAULT_AI_CREDITS.creditsPerRupee);
      expect(p.priceInr).toBeGreaterThanOrEqual(topupPackCostInr(p, DEFAULT_AI_CREDITS));
    }
  });

  it('rejects a pack priced under its real AI cost', () => {
    // 10,000 credits at margin 2 × 1.5 credits/₹ cost ₹3,333 of AI
    expect(() => parseAiCreditsSettings({ topupPacks: [{ id: 'cheap', priceInr: 3000, credits: 10000 }] })).toThrow(/below their real AI cost/);
    expect(() => parseAiCreditsSettings({ topupPacks: [{ id: 'ok', priceInr: 3334, credits: 10000 }] })).not.toThrow();
  });

  it('rejects a margin cut that would turn the existing packs into a loss', () => {
    // packs give 1.5 credits/₹; margin 0.5 × 1.5 credits/₹ = cost ₹1.33 per credit-rupee → loss
    expect(() => parseAiCreditsSettings({ margin: 0.5 })).toThrow(/topupPacks/);
    expect(() => parseAiCreditsSettings({ margin: 1 })).not.toThrow();
  });
});

describe('Gemini prices (Vertex / Gemini API list, 2026-11-12)', () => {
  it('bills thinking tokens as output (readGeminiUsage adds thoughtsTokenCount)', () => {
    const u = readGeminiUsage({ usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 100, thoughtsTokenCount: 900 } });
    expect(u.completionTokens).toBe(1000);
    expect(geminiCallCostUsd('gemini-3.1-flash-lite', u)).toBeCloseTo((1000 * 0.25 + 1000 * 1.5) / M, 12);
  });

  it('prices audio input at the audio rate (modality breakdown, or all audio for speech-to-text)', () => {
    const body = {
      usageMetadata: {
        promptTokenCount: 10_000,
        candidatesTokenCount: 500,
        promptTokensDetails: [
          { modality: 'AUDIO', tokenCount: 9_000 },
          { modality: 'TEXT', tokenCount: 1_000 },
        ],
      },
    };
    const u = readGeminiUsage(body);
    expect(u.audioPromptTokens).toBe(9_000);
    expect(geminiCallCostUsd('gemini-2.5-flash', u)).toBeCloseTo((1_000 * 0.3 + 9_000 * 1.0 + 500 * 2.5) / M, 12);
    expect(geminiCallCostUsd('gemini-3.1-flash-lite', u)).toBeCloseTo((1_000 * 0.25 + 9_000 * 0.5 + 500 * 1.5) / M, 12);
    const noDetails = readGeminiUsage({ usage: { total_input_tokens: 4000, total_output_tokens: 300 } }, { audioIsInput: true });
    expect(noDetails).toMatchObject({ promptTokens: 4000, completionTokens: 300, audioPromptTokens: 4000 });
  });

  it('Pro: 3.1 Pro $2 / $12, and every token at the long rate over 200k prompt tokens', () => {
    expect(geminiCallCostUsd('gemini-3.1-pro-preview', { promptTokens: 100_000, completionTokens: 100_000 })).toBeCloseTo(1.4);
    expect(geminiCallCostUsd('gemini-3.1-pro-preview', { promptTokens: 300_000, completionTokens: 1000 })).toBeCloseTo((300_000 * 4 + 1000 * 18) / M, 10);
    expect(geminiCallCostUsd('gemini-2.5-pro', { promptTokens: 100_000, completionTokens: 100_000 })).toBeCloseTo((100_000 * 1.25 + 100_000 * 10) / M, 10);
    expect(geminiCallCostUsd('gemini-2.5-pro', { promptTokens: M, completionTokens: M })).toBeCloseTo(2.5 + 15);
  });

  it('Gemini 3 Flash preview has its own row (it fell to the cheapest default before)', () => {
    expect(geminiRatesFor('gemini-3-flash-preview')).toMatchObject({ input: 0.5, output: 3.0, audioInput: 1.0 });
    expect(geminiRatesFor('gemini-3.5-flash-transcribe')).toMatchObject({ input: 2.0, output: 12.0 });
  });

  it('an unknown Gemini model is billed at the Pro rates, never the cheapest', () => {
    const unknown = geminiRatesFor('gemini-flash-latest');
    expect(unknown.input).toBeGreaterThanOrEqual(2.0);
    expect(unknown.output).toBeGreaterThanOrEqual(12.0);
  });

  it('3.6 / 3.7 / 3.8 Flash promo ends 2026-12-31, list price after; storage is $1 per 1M token-hours', () => {
    jest.useFakeTimers({ now: new Date('2026-12-31T23:00:00Z') });
    try {
      expect(geminiRatesFor('gemini-3.8-flash')).toMatchObject({ input: 0.75, output: 3.75, storagePerHour: 1.0 });
      jest.setSystemTime(new Date('2027-01-01T00:00:01Z'));
      expect(geminiRatesFor('gemini-3.7-flash')).toMatchObject({ input: 1.5, output: 7.5, cached: 0.15 });
    } finally {
      jest.useRealTimers();
    }
  });

  it('a TTL extension of the context cache is billed as storage', () => {
    const base = geminiCallCostUsd('gemini-3.1-flash-lite', { promptTokens: 1000 });
    const ext = geminiCallCostUsd('gemini-3.1-flash-lite', { promptTokens: 1000, cacheStorageTokenHours: 6000 * 0.75 });
    expect(ext - base).toBeCloseTo((6000 * 0.75 * 1.0) / M, 12);
  });

  it('grounding: Gemini 3 per search query ($14 / 1,000), Gemini 2.x per prompt with sources ($35 / 1,000)', () => {
    const body = { candidates: [{ groundingMetadata: { webSearchQueries: ['a', 'b', 'c'], groundingChunks: [{ web: { uri: 'https://x' } }] } }] };
    expect(geminiGroundingFeeUsd('gemini-3.1-flash-lite', body)).toBeCloseTo(0.042);
    expect(geminiGroundingFeeUsd('gemini-2.5-flash', body)).toBeCloseTo(0.035);
    expect(geminiGroundingFeeUsd('gemini-2.5-flash', { candidates: [{ groundingMetadata: { webSearchQueries: ['a'] } }] })).toBe(0);
    expect(geminiGroundingFeeUsd('gemini-3.1-flash-lite', { candidates: [{}] })).toBe(0);
    // Search result tokens are free on a grounded call.
    expect(readGeminiUsage({ usageMetadata: { promptTokenCount: 100, toolUsePromptTokenCount: 5000 } }, { grounded: true }).promptTokens).toBe(100);
    expect(readGeminiUsage({ usageMetadata: { promptTokenCount: 100, toolUsePromptTokenCount: 5000 } }).promptTokens).toBe(5100);
  });
});

describe('Claude prices (platform.claude.com pricing, 2026-11-12)', () => {
  it('Fable 5 cache reads are $1 (only 5.1+ got 0.025x); Fable 5.2 is $8 / $40', () => {
    expect(claudeRatesFor('claude-fable-5')).toMatchObject({ input: 10, output: 50, cached: 1.0 });
    expect(claudeRatesFor('claude-fable-5-1')).toMatchObject({ cached: 0.25 });
    expect(claudeRatesFor('claude-fable-5-2')).toMatchObject({ input: 8, output: 40, cached: 0.2 });
    expect(claudeRatesFor('claude-mythos-5-2')).toMatchObject({ input: 8, output: 40 });
  });

  it('Opus 4 / 4.1 are $15 / $75, not the Opus 4.5+ $5 / $25', () => {
    expect(claudeRatesFor('claude-opus-4-1')).toMatchObject({ input: 15, output: 75 });
    expect(claudeRatesFor('claude-opus-4-20250514')).toMatchObject({ input: 15, output: 75 });
    expect(claudeRatesFor('claude-opus-4-8')).toMatchObject({ input: 5, output: 25, cached: 0.5 });
    expect(claudeRatesFor('claude-opus-5-5')).toMatchObject({ input: 4, output: 20, cached: 0.2 });
  });

  it('Sonnet 5.5 cache reads $0.10, Sonnet 5 $0.20', () => {
    expect(claudeRatesFor('claude-sonnet-5-5').cached).toBe(0.1);
    expect(claudeRatesFor('claude-sonnet-5').cached).toBe(0.2);
  });

  it('cache writes at 1.25x input; thinking is in output_tokens', () => {
    expect(claudeCallCostUsd('claude-sonnet-5', { promptTokens: 1000, cacheCreatedTokens: 1000, completionTokens: 2000 })).toBeCloseTo(
      (1000 * 2 * 1.25 + 2000 * 10) / M,
      12,
    );
  });

  it('an unknown Claude model is billed at the dearest current tier, never below Sonnet', () => {
    const r = claudeRatesFor('claude-something-6');
    expect(r.input).toBeGreaterThanOrEqual(10);
    expect(r.output).toBeGreaterThanOrEqual(50);
  });
});

describe('OpenAI / Groq / OpenAI-compatible prices (logged as $0 or a flat guess before)', () => {
  it('per-model OpenAI rates with cached input', () => {
    expect(openAiCompatCallCostUsd('openai', 'gpt-4o', { promptTokens: M, completionTokens: M })).toBeCloseTo(12.5);
    expect(openAiCompatCallCostUsd('openai', 'gpt-4o-mini', { promptTokens: M, cachedTokens: M / 2 })).toBeCloseTo(0.075 + 0.0375);
    expect(openAiCompatCallCostUsd('openai', 'gpt-5', { promptTokens: M })).toBeCloseTo(1.25);
    expect(openAiCompatCallCostUsd('openai', 'gpt-5-mini', { completionTokens: M })).toBeCloseTo(2.0);
  });

  it('Groq is priced (it was $0)', () => {
    expect(openAiCompatCallCostUsd('groq', 'llama-3.3-70b-versatile', { promptTokens: M, completionTokens: M })).toBeCloseTo(1.38);
    expect(openAiCompatCallCostUsd('groq', 'llama-3.1-8b-instant', { promptTokens: M })).toBeCloseTo(0.05);
  });

  it('unknown models are never cheaper than every listed one; the fake stub is free', () => {
    expect(openAiCompatCallCostUsd('openai', 'gpt-9-turbo', { promptTokens: M, completionTokens: M })).toBeCloseTo(UNKNOWN_RATES.input + UNKNOWN_RATES.output);
    expect(openAiCompatCallCostUsd('self_hosted', 'deepseek/deepseek-v4', { promptTokens: M })).toBeCloseTo(UNKNOWN_RATES.input);
    expect(openAiCompatCallCostUsd('self_hosted', 'fake-deterministic', { promptTokens: M })).toBe(0);
  });

  it("OpenRouter's reported usage.cost wins over the table", () => {
    const usage = readOpenAiUsage({
      usage: { prompt_tokens: 1000, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 400 }, cost: 0.00042 },
      choices: [{ finish_reason: 'stop' }],
    });
    expect(usage).toMatchObject({ promptTokens: 1000, completionTokens: 50, cachedTokens: 400, costUsd: 0.00042, finishReason: 'stop' });
    expect(openAiCompatCallCostUsd('self_hosted', 'meta-llama/llama-3.3-70b', usage)).toBe(0.00042);
  });

  it('textCallCostUsd dispatches by provider; voice / video vendors are 0 (they pass their own cost)', () => {
    expect(textCallCostUsd('claude', 'claude-haiku-5-5', { promptTokens: M })).toBeCloseTo(0.5); // over 100k: long rate
    expect(textCallCostUsd('gemini', 'gemini-2.5-flash', { promptTokens: M })).toBeCloseTo(0.3);
    expect(textCallCostUsd('groq', 'llama-3.1-8b-instant', { completionTokens: M })).toBeCloseTo(0.08);
    expect(textCallCostUsd('elevenlabs', 'eleven_v3', { promptTokens: M })).toBe(0);
  });

  it('embeddings: text-embedding-3-large $0.13 / 1M, 3-small $0.02', () => {
    expect(openAiEmbeddingCostUsd('text-embedding-3-large', M)).toBeCloseTo(0.13);
    expect(openAiEmbeddingCostUsd('text-embedding-3-small', M)).toBeCloseTo(0.02);
  });
});

describe('speech-to-text (Whisper / Groq) is billed by audio length (it was $0)', () => {
  it('OpenAI whisper-1 $0.006 / minute; Groq large-v3 $0.111 / hour with a 10 s minimum', () => {
    expect(speechToTextCostUsd('openai', 'whisper-1', 120)).toBeCloseTo(0.012);
    expect(speechToTextCostUsd('openai', 'gpt-4o-mini-transcribe', 60)).toBeCloseTo(0.003);
    expect(speechToTextCostUsd('groq', 'whisper-large-v3', 3600)).toBeCloseTo(0.111);
    expect(speechToTextCostUsd('groq', 'whisper-large-v3-turbo', 2)).toBeCloseTo((10 / 3600) * 0.04, 10);
  });

  it('estimates seconds from size at a low bitrate (never fewer seconds than a voice note has)', () => {
    expect(estimateAudioSeconds(60 * 2000)).toBe(60);
    expect(estimateAudioSeconds(0)).toBe(1);
  });
});

describe('text token estimate (embeddings without usage)', () => {
  it('counts Hindi / Devanagari about a token per character', () => {
    expect(estimateTextTokens('abcdefgh')).toBe(2);
    expect(estimateTextTokens('नमस्ते')).toBe(6);
    expect(estimateTextTokens('rate ₹120')).toBe(3);
  });
});

describe('billed but failed answers carry their usage (logged at cost, never charged)', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const reply = (body: unknown) =>
    (global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body), headers: new Map() })) as any);

  it('a Claude refusal throws with the billed usage', async () => {
    reply({ content: [], stop_reason: 'refusal', usage: { input_tokens: 1200, output_tokens: 30 } });
    const err = await new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' }).generateText('hi').catch((e) => e);
    expect(billedUsageOf(err)).toMatchObject({ promptTokens: 1200, completionTokens: 30 });
  });

  it('a Claude empty structured answer carries usage', async () => {
    reply({ content: [{ type: 'text', text: '' }], stop_reason: 'end_turn', usage: { input_tokens: 500, output_tokens: 2 } });
    const err = await new ClaudeProvider({ apiKey: 'k', model: 'claude-haiku-5-5' }).generateStructured('x', { type: 'object' }).catch((e) => e);
    expect(err).toBeInstanceOf(AiEmptyResponseError);
    expect(billedUsageOf(err)).toMatchObject({ promptTokens: 500, completionTokens: 2 });
  });

  it('a Gemini empty structured answer carries usage incl. thinking', async () => {
    reply({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [] } }], usageMetadata: { promptTokenCount: 800, thoughtsTokenCount: 4000 } });
    const err = await new GeminiProvider({ apiKey: 'k', model: 'gemini-3.1-flash-lite' }).generateStructured('x', { type: 'object' }).catch((e) => e);
    expect(billedUsageOf(err)).toMatchObject({ promptTokens: 800, completionTokens: 4000 });
  });

  it('an HTTP error carries no usage (nothing was billed)', () => {
    expect(billedUsageOf(new Error('Claude Error 529'))).toBeNull();
  });
});

describe('Gemini context cache TTL extension is billed to the call that caused it', () => {
  it('reports cached tokens × hours added on the refreshing acquire only', async () => {
    let now = 0;
    const fetchImpl = jest.fn(async (url: string) =>
      url.includes('updateMask')
        ? { ok: true, status: 200, json: async () => ({}) }
        : { ok: true, status: 200, json: async () => ({ name: 'cachedContents/abc', usageMetadata: { totalTokenCount: 6000 } }) },
    );
    const reg = new GeminiContextCacheRegistry(fetchImpl as any, () => now);
    const params = { apiKey: 'k', model: 'gemini-3.1-flash-lite', staticPart: 'S', tools: [] };
    expect((await reg.acquire(params))?.createdTokens).toBe(6000);
    now = (CACHE_TTL_SECONDS - 600) * 1000; // 10 minutes left → extending adds 50 minutes
    const refreshed = await reg.acquire(params);
    expect(refreshed?.extendedTokenHours).toBeCloseTo(6000 * (50 / 60), 6);
    await new Promise((r) => setImmediate(r));
    const again = await reg.acquire(params);
    expect(again?.extendedTokenHours ?? 0).toBe(0);
  });
});
