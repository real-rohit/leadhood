import { claudeCallCostUsd } from './claude-pricing.util.js';
import { geminiCallCostUsd } from './gemini-pricing.util.js';
import { openAiCompatCallCostUsd } from './openai-pricing.util.js';

/** Token usage of one text / vision call, as the providers return it. */
export interface CallUsage {
  promptTokens?: number;
  completionTokens?: number;
  cachedTokens?: number;
  cacheCreatedTokens?: number;
  cacheTtlSeconds?: number;
  audioPromptTokens?: number;
  cacheStorageTokenHours?: number;
  costUsd?: number;
}

/**
 * Real USD cost of one token-billed call, by provider. OpenAI / Groq / OpenAI-compatible servers
 * (OpenRouter…) are priced per model (unknown models above every listed price, never $0).
 * A provider this does not know (voice / video vendors) is 0: those calls pass their own cost.
 */
export function textCallCostUsd(providerType: string, model: string, usage: CallUsage): number {
  const p = (providerType || '').toLowerCase();
  if (p === 'gemini') return geminiCallCostUsd(model, usage);
  if (p === 'claude') return claudeCallCostUsd(model, usage);
  if (p === 'openai' || p === 'groq' || p === 'self_hosted') return openAiCompatCallCostUsd(p, model, usage);
  return 0;
}
