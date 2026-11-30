/**
 * Prices for the OpenAI-compatible providers: OpenAI, Groq and self_hosted (OpenRouter, DeepSeek,
 * Ollama…), USD per 1M tokens, standard tier. OpenAI rows from the OpenAI API price list, Groq rows
 * from groq.com/pricing (both last confirmed from vendor-quoted figures 2026-11-12; their price
 * pages are not reachable from the build box, so re-check them before raising volume). Order
 * matters: more specific names first ('gpt-4o-mini' before 'gpt-4o').
 *
 * Unknown models never bill below cost: an unknown OpenAI / OpenAI-compatible model is priced at
 * `UNKNOWN_RATES` (dearer than every listed chat model).
 */
export interface OpenAiRates {
  input: number;
  output: number;
  /** Cached prompt tokens (prompt_tokens_details.cached_tokens); defaults to `input`. */
  cached?: number;
}

const OPENAI: Array<[string, OpenAiRates]> = [
  ['gpt-5-nano', { input: 0.05, output: 0.4, cached: 0.005 }],
  ['gpt-5-mini', { input: 0.25, output: 2.0, cached: 0.025 }],
  // Exactly gpt-5 / gpt-5-chat / dated gpt-5 snapshots (gpt-5.x point releases are not listed).
  ['gpt-5-chat', { input: 1.25, output: 10.0, cached: 0.125 }],
  ['gpt-4.1-nano', { input: 0.1, output: 0.4, cached: 0.025 }],
  ['gpt-4.1-mini', { input: 0.4, output: 1.6, cached: 0.1 }],
  ['gpt-4.1', { input: 2.0, output: 8.0, cached: 0.5 }],
  ['gpt-4o-mini', { input: 0.15, output: 0.6, cached: 0.075 }],
  ['gpt-4o', { input: 2.5, output: 10.0, cached: 1.25 }],
  ['o4-mini', { input: 1.1, output: 4.4, cached: 0.275 }],
  ['o3-mini', { input: 1.1, output: 4.4, cached: 0.55 }],
  ['o3', { input: 2.0, output: 8.0, cached: 0.5 }],
];

const GROQ: Array<[string, OpenAiRates]> = [
  ['llama-3.1-8b', { input: 0.05, output: 0.08 }],
  ['llama-3.3-70b', { input: 0.59, output: 0.79 }],
  ['gpt-oss-20b', { input: 0.075, output: 0.3 }],
  ['gpt-oss-120b', { input: 0.15, output: 0.6 }],
  ['llama-4-scout', { input: 0.11, output: 0.34 }],
  ['llama-4-maverick', { input: 0.2, output: 0.6 }],
  ['qwen3-32b', { input: 0.29, output: 0.59 }],
  ['kimi-k2', { input: 1.0, output: 3.0 }],
];

/** Dearer than every chat model listed above: an unpriced model is never billed below cost. */
export const UNKNOWN_RATES: OpenAiRates = { input: 5.0, output: 30.0, cached: 5.0 };

/** The deterministic test stub (AI_FAKE_PROVIDER) costs nothing. */
const FREE_MODELS = new Set(['fake-deterministic']);

function find(table: Array<[string, OpenAiRates]>, m: string): OpenAiRates | null {
  return table.find(([k]) => m.includes(k))?.[1] ?? null;
}

export function openAiCompatRatesFor(provider: string, model: string): OpenAiRates {
  const m = (model || '').toLowerCase();
  const p = (provider || '').toLowerCase();
  if (p === 'openai') {
    // Plain "gpt-5" (and gpt-5-2025-08-07): the gpt-5 row. gpt-5.1+ stay unknown until listed.
    if (/^gpt-5($|-20\d\d)/.test(m)) return { input: 1.25, output: 10.0, cached: 0.125 };
    return find(OPENAI, m) ?? UNKNOWN_RATES;
  }
  if (p === 'groq') return find(GROQ, m) ?? UNKNOWN_RATES;
  // self_hosted: OpenRouter ids look like "openai/gpt-4o-mini" or "meta-llama/llama-3.3-70b".
  return find(OPENAI, m) ?? find(GROQ, m) ?? UNKNOWN_RATES;
}

/**
 * Cost of one OpenAI-compatible call. `promptTokens` includes `cachedTokens` (OpenAI's
 * prompt_tokens counts them); `completionTokens` includes reasoning tokens (OpenAI's
 * completion_tokens does). `costUsd` is the cost the server reported itself (OpenRouter
 * usage.cost) and wins when given.
 */
export function openAiCompatCallCostUsd(
  provider: string,
  model: string,
  usage: { promptTokens?: number; completionTokens?: number; cachedTokens?: number; costUsd?: number },
): number {
  if (FREE_MODELS.has((model || '').toLowerCase())) return 0;
  if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd >= 0) return usage.costUsd;
  const r = openAiCompatRatesFor(provider, model);
  const prompt = usage.promptTokens || 0;
  const cached = Math.min(usage.cachedTokens || 0, prompt);
  return ((prompt - cached) * r.input + cached * (r.cached ?? r.input) + (usage.completionTokens || 0) * r.output) / 1_000_000;
}

/** Embedding prices (input only), USD per 1M tokens. */
export function openAiEmbeddingCostUsd(model: string, tokens: number): number {
  const m = (model || '').toLowerCase();
  const rate = m.includes('3-small') ? 0.02 : m.includes('ada-002') ? 0.1 : m.includes('nomic') ? 0.008 : 0.13;
  return (Math.max(0, tokens) * rate) / 1_000_000;
}

/**
 * Speech-to-text (Whisper-style /audio/transcriptions), from the audio length.
 * OpenAI whisper-1 $0.006/min, gpt-4o-transcribe $0.006/min, gpt-4o-mini-transcribe $0.003/min;
 * Groq whisper-large-v3 $0.111/h, -turbo $0.04/h, distil $0.02/h, each billed at least 10 s.
 * Unknown models: $0.006/min (the dearest listed).
 */
export function speechToTextCostUsd(provider: string, model: string, seconds: number): number {
  const m = (model || '').toLowerCase();
  const p = (provider || '').toLowerCase();
  const s = Math.max(0, seconds || 0);
  if (p === 'groq') {
    const perHour = m.includes('turbo') ? 0.04 : m.includes('distil') ? 0.02 : 0.111;
    return (Math.max(10, s) / 3600) * perHour;
  }
  const perMin = m.includes('mini-transcribe') ? 0.003 : 0.006;
  return (s / 60) * perMin;
}

/**
 * Audio length when the server did not report one: WhatsApp voice notes are ~16 kbit/s Opus
 * (2 KB/s); call recordings are usually 32–128 kbit/s. Assuming 2 KB/s errs towards more seconds,
 * so an estimate never bills below cost.
 */
export function estimateAudioSeconds(bytes: number): number {
  return Math.max(1, Math.ceil((bytes || 0) / 2000));
}
