import { withLiveTokenRates } from './vendor-price-overlay.util.js';

/**
 * Gemini text-model prices, USD per 1M tokens, standard (online) tier, Global endpoint.
 * Source: cloud.google.com/vertex-ai/generative-ai/pricing (checked 2026-11-12; the Gemini API
 * list prices on ai.google.dev match the Global rows). Output prices include thinking
 * ("response and reasoning"). Order matters: more specific model names first
 * ('3.5-flash-lite' before '3.5-flash', 'flash-lite' before 'flash').
 */
export interface GeminiRates {
  input: number;
  output: number;
  cached: number;
  /** Explicit context cache storage, per 1M tokens per hour. */
  storagePerHour: number;
  /** Audio input rate when it differs from `input` (2.5 Flash, 3.1 Flash-Lite, 3 Flash). */
  audioInput?: number;
  /** Prompts over `longPromptFrom` tokens pay these rates for ALL tokens of the call (Pro models). */
  longPromptFrom?: number;
  longPrompt?: { input: number; output: number; cached: number };
}

/** 3.6 / 3.7 / 3.8 Flash list prices through 2026-12-31 (promo); they double from 2027-01-01. */
export const GEMINI_FLASH_PROMO_ENDS = Date.UTC(2027, 0, 1);
const PROMO_FLASH: GeminiRates = { input: 0.75, output: 3.75, cached: 0.075, storagePerHour: 1.0 };
const LIST_FLASH: GeminiRates = { input: 1.5, output: 7.5, cached: 0.15, storagePerHour: 1.0 };

const PRO_RATES: GeminiRates = {
  input: 2.0,
  output: 12.0,
  cached: 0.2,
  storagePerHour: 4.5,
  longPromptFrom: 200_000,
  longPrompt: { input: 4.0, output: 18.0, cached: 0.4 },
};

const RATES: Array<[string, GeminiRates | (() => GeminiRates)]> = [
  // Dedicated speech-to-text model (synchronous generateContent / Interactions).
  ['transcribe', { input: 2.0, output: 12.0, cached: 0.2, storagePerHour: 1.0 }],
  ['2.5-pro', { input: 1.25, output: 10.0, cached: 0.125, storagePerHour: 4.5, longPromptFrom: 200_000, longPrompt: { input: 2.5, output: 15.0, cached: 0.25 } }],
  // Gemini 3 / 3.1 Pro and any newer Pro until it gets its own row.
  ['pro', PRO_RATES],
  ['3.1-flash-lite', { input: 0.25, output: 1.5, cached: 0.025, storagePerHour: 1.0, audioInput: 0.5 }],
  ['3.5-flash-lite', { input: 0.3, output: 2.5, cached: 0.03, storagePerHour: 1.0 }],
  ['3.5-flash', { input: 1.5, output: 9.0, cached: 0.15, storagePerHour: 1.0 }],
  ['3.6-flash', () => (Date.now() < GEMINI_FLASH_PROMO_ENDS ? PROMO_FLASH : LIST_FLASH)],
  ['3.7-flash', () => (Date.now() < GEMINI_FLASH_PROMO_ENDS ? PROMO_FLASH : LIST_FLASH)],
  ['3.8-flash', () => (Date.now() < GEMINI_FLASH_PROMO_ENDS ? PROMO_FLASH : LIST_FLASH)],
  ['3-flash', { input: 0.5, output: 3.0, cached: 0.05, storagePerHour: 1.0, audioInput: 1.0 }],
  ['2.5-flash-lite', { input: 0.1, output: 0.4, cached: 0.01, storagePerHour: 1.0, audioInput: 0.3 }],
  ['2.5-flash', { input: 0.3, output: 2.5, cached: 0.03, storagePerHour: 1.0, audioInput: 1.0 }],
];

/**
 * Unknown Gemini model (a new id, "gemini-flash-latest"…): billed at the Pro rates so a model the
 * table does not know never costs the customer less than it costs Leadhood.
 */
const DEFAULT_RATES: GeminiRates = PRO_RATES;

/** The hardcoded rates (unknown model → the default), without live prices. */
export function geminiTableRatesFor(model: string): GeminiRates {
  const m = (model || '').toLowerCase();
  const hit = RATES.find(([k]) => m.includes(k))?.[1];
  if (!hit) return DEFAULT_RATES;
  return typeof hit === 'function' ? hit() : hit;
}

/** Rates in force: the live feed price where the safety rules allow it, else the table above. */
export function geminiRatesFor(model: string): GeminiRates {
  return withLiveTokenRates('gemini', model, geminiTableRatesFor(model));
}

/**
 * Cost of one Gemini call. `promptTokens` INCLUDES `cachedTokens` (Gemini's promptTokenCount
 * counts the cached part too), so only the uncached remainder is billed at the input rate — the
 * old formula charged cached tokens twice. `audioPromptTokens` (part of promptTokens) pay the
 * model's audio rate. `completionTokens` must already include thinking tokens (thoughtsTokenCount;
 * readGeminiUsage does that). A call that created a context cache also pays for writing it once
 * plus its storage for its lifetime (§10ai); `cacheStorageTokenHours` is extra storage bought by
 * extending a live cache's TTL.
 */
export function geminiCallCostUsd(
  model: string,
  usage: {
    promptTokens?: number;
    completionTokens?: number;
    cachedTokens?: number;
    cacheCreatedTokens?: number;
    cacheTtlSeconds?: number;
    audioPromptTokens?: number;
    cacheStorageTokenHours?: number;
  },
): number {
  const base = geminiRatesFor(model);
  const prompt = usage.promptTokens || 0;
  const long = base.longPrompt && base.longPromptFrom && prompt > base.longPromptFrom ? base.longPrompt : null;
  const input = long?.input ?? base.input;
  const output = long?.output ?? base.output;
  const cachedRate = long?.cached ?? base.cached;
  const audioRate = long ? input : (base.audioInput ?? input);
  const cached = Math.min(usage.cachedTokens || 0, prompt);
  const audio = Math.min(usage.audioPromptTokens || 0, prompt - cached);
  const text = prompt - cached - audio;
  let cost = text * input + audio * audioRate + cached * cachedRate + (usage.completionTokens || 0) * output;
  const created = usage.cacheCreatedTokens || 0;
  if (created > 0) {
    cost += created * input + created * base.storagePerHour * ((usage.cacheTtlSeconds || 0) / 3600);
  }
  if (usage.cacheStorageTokenHours && usage.cacheStorageTokenHours > 0) {
    cost += usage.cacheStorageTokenHours * base.storagePerHour;
  }
  return cost / 1_000_000;
}

export interface GeminiUsage {
  promptTokens: number;
  /** Visible output + thinking (thoughtsTokenCount): Google bills both at the output rate. */
  completionTokens: number;
  totalTokens: number;
  cachedTokens: number;
  /** Audio part of promptTokens (promptTokensDetails modality AUDIO). */
  audioPromptTokens?: number;
  thoughtsTokens?: number;
  finishReason?: string;
}

/**
 * Billed tokens from a generateContent answer (`usageMetadata`) or an Interactions answer
 * (`usage.total_input_tokens` …). Thinking tokens are added to the output: reading only
 * candidatesTokenCount under-charged every thinking model. With `audioIsInput` (speech-to-text) and
 * no per-modality breakdown, the whole prompt is priced as audio, the dearer rate. `grounded`: Google
 * Search result tokens (toolUsePromptTokenCount) are free, so they are left out.
 */
export function readGeminiUsage(body: any, opts: { audioIsInput?: boolean; grounded?: boolean } = {}): GeminiUsage {
  const um = body?.usageMetadata;
  const iu = body?.usage;
  const prompt = Number(um?.promptTokenCount ?? iu?.total_input_tokens ?? iu?.input_tokens) || 0;
  const candidates = Number(um?.candidatesTokenCount ?? iu?.total_output_tokens ?? iu?.output_tokens) || 0;
  const thoughts = Number(um?.thoughtsTokenCount ?? iu?.total_thought_tokens ?? iu?.thought_tokens) || 0;
  // Server-tool results (code execution, URL context) are billed input; Google Search results are not.
  const toolPrompt = opts.grounded ? 0 : Number(um?.toolUsePromptTokenCount ?? iu?.total_tool_use_tokens) || 0;
  const cached = Number(um?.cachedContentTokenCount ?? iu?.total_cached_tokens) || 0;
  let audio: number | undefined;
  const details = um?.promptTokensDetails ?? iu?.input_tokens_by_modality;
  if (Array.isArray(details) && details.length) {
    audio = details
      .filter((d: any) => String(d?.modality || '').toUpperCase() === 'AUDIO')
      .reduce((n: number, d: any) => n + (Number(d?.tokenCount ?? d?.tokens) || 0), 0);
  } else if (opts.audioIsInput) {
    audio = Math.max(0, prompt - cached);
  }
  const promptTokens = prompt + toolPrompt;
  const completionTokens = candidates + thoughts;
  const finish = body?.candidates?.[0]?.finishReason;
  return {
    promptTokens,
    completionTokens,
    totalTokens: promptTokens + completionTokens,
    cachedTokens: cached,
    ...(audio ? { audioPromptTokens: audio } : {}),
    ...(thoughts ? { thoughtsTokens: thoughts } : {}),
    ...(finish ? { finishReason: String(finish) } : {}),
  };
}

/**
 * Google Search grounding fee for one call (on top of tokens). Gemini 3+ bills every search query
 * the model ran ($14 / 1,000); Gemini 2.x bills one fee per prompt that returned web sources
 * ($35 / 1,000). The monthly / daily free allowances are per Google account, not per org, so they
 * are not passed on.
 */
export function geminiGroundingFeeUsd(model: string, body: any): number {
  const cand = body?.candidates?.[0];
  const gm = cand?.groundingMetadata;
  if (!gm) return 0;
  const queries = Array.isArray(gm.webSearchQueries) ? gm.webSearchQueries.length : 0;
  const hasSources = Array.isArray(gm.groundingChunks) && gm.groundingChunks.length > 0;
  if (/gemini-(1|2)\./i.test(model || '')) return hasSources ? 0.035 : 0;
  return Math.max(queries, hasSources ? 1 : 0) * 0.014;
}
