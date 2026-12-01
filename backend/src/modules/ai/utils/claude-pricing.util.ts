import { withLiveTokenRates } from './vendor-price-overlay.util.js';

/**
 * Claude text-model prices, USD per 1M tokens (platform.claude.com/docs/en/about-claude/pricing,
 * checked 2026-11-12). Order matters: more specific model names first. Output includes thinking
 * (Anthropic bills thinking as output_tokens). `longPrompt` is the rate for a call whose prompt is
 * over `longPromptFrom` tokens (Claude Haiku 5.5 bills those at 5x; every other current model has
 * the whole 1M window at one price). A 5-minute cache write is 1.25x the input rate (the only TTL
 * the providers send). Batch (50% off) is not used.
 */
export interface ClaudeRates {
  input: number;
  output: number;
  /** Prompt-cache read. A cache write is billed at 1.25x the input rate. */
  cached: number;
  longPromptFrom?: number;
  longPrompt?: { input: number; output: number; cached: number };
}

const RATES: Array<[string, ClaudeRates]> = [
  [
    'haiku-5-5',
    {
      input: 0.1,
      output: 0.5,
      cached: 0.01,
      longPromptFrom: 100_000,
      longPrompt: { input: 0.5, output: 2.5, cached: 0.05 },
    },
  ],
  ['haiku-4-5', { input: 1.0, output: 5.0, cached: 0.1 }],
  ['sonnet-5-5', { input: 2.0, output: 10.0, cached: 0.1 }],
  ['sonnet-5', { input: 2.0, output: 10.0, cached: 0.2 }],
  ['sonnet-4', { input: 3.0, output: 15.0, cached: 0.3 }],
  ['opus-5-5', { input: 4.0, output: 20.0, cached: 0.2 }],
  // Opus 4 / 4.1 (retired on the Claude API) were $15 / $75: never bill them as Opus 4.5+.
  ['opus-4-1', { input: 15.0, output: 75.0, cached: 1.5 }],
  ['opus-4-0', { input: 15.0, output: 75.0, cached: 1.5 }],
  ['opus-4-2025', { input: 15.0, output: 75.0, cached: 1.5 }],
  ['opus', { input: 5.0, output: 25.0, cached: 0.5 }],
  ['fable-5-2', { input: 8.0, output: 40.0, cached: 0.2 }],
  ['mythos-5-2', { input: 8.0, output: 40.0, cached: 0.2 }],
  ['fable-5-1', { input: 10.0, output: 50.0, cached: 0.25 }],
  ['mythos-5-1', { input: 10.0, output: 50.0, cached: 0.25 }],
  // Fable 5 / Mythos 5: cache reads $1 (only 5.1+ got the 0.025x read price).
  ['fable', { input: 10.0, output: 50.0, cached: 1.0 }],
  ['mythos', { input: 10.0, output: 50.0, cached: 1.0 }],
  // Older ids still accepted on some platforms.
  ['3-7-sonnet', { input: 3.0, output: 15.0, cached: 0.3 }],
  ['3-5-haiku', { input: 0.8, output: 4.0, cached: 0.08 }],
];
/**
 * Unknown Claude model: billed at the dearest current tier (Fable 5) so a model the table does not
 * know never costs the customer less than it costs Leadhood. Add the new model above when it ships.
 */
const DEFAULT_RATES: ClaudeRates = { input: 10.0, output: 50.0, cached: 1.0 };

/** The hardcoded rates (unknown model → the Sonnet default), without live prices. */
export function claudeTableRatesFor(model: string): ClaudeRates {
  const m = (model || '').toLowerCase();
  return RATES.find(([k]) => m.includes(k))?.[1] ?? DEFAULT_RATES;
}

/** Rates in force: the live feed price where the safety rules allow it, else the table above. */
export function claudeRatesFor(model: string): ClaudeRates {
  return withLiveTokenRates('claude', model, claudeTableRatesFor(model));
}

/**
 * Cost of one Claude call. As with Gemini, `promptTokens` INCLUDES `cachedTokens` (cache reads)
 * and `cacheCreatedTokens` (cache writes); each part is billed at its own rate.
 */
export function claudeCallCostUsd(
  model: string,
  usage: {
    promptTokens?: number;
    completionTokens?: number;
    cachedTokens?: number;
    cacheCreatedTokens?: number;
  },
): number {
  const base = claudeRatesFor(model);
  const prompt = usage.promptTokens || 0;
  const r =
    base.longPrompt && base.longPromptFrom && prompt > base.longPromptFrom
      ? base.longPrompt
      : base;
  const cached = Math.min(usage.cachedTokens || 0, prompt);
  const created = Math.min(usage.cacheCreatedTokens || 0, prompt - cached);
  const uncached = prompt - cached - created;
  const cost =
    uncached * r.input +
    created * r.input * 1.25 +
    cached * r.cached +
    (usage.completionTokens || 0) * r.output;
  return cost / 1_000_000;
}
