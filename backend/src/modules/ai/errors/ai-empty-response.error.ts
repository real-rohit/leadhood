/** Token usage of an answer the provider billed (same shape as AIGenerateResponse['usage']). */
export interface BilledUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cachedTokens?: number;
  cacheCreatedTokens?: number;
  audioPromptTokens?: number;
  costUsd?: number;
  finishReason?: string;
}

/**
 * A provider answered 200 with nothing usable for a structured call: no text, an empty
 * candidate (safety block, length cut) or text that is not JSON. Callers retry once on the same
 * provider, then the fallback; it is NOT a provider outage (noteProviderFailure is not called).
 * `usage`: what the provider billed for that answer, so the failed attempt's real cost is logged
 * (the customer is not charged for it).
 */
export class AiEmptyResponseError extends Error {
  readonly code = 'AI_EMPTY_RESPONSE';

  constructor(
    message: string,
    readonly details?: {
      reason: 'empty' | 'not_json';
      finishReason?: string;
      blockReason?: string;
      stopReason?: string;
      sample?: string;
    },
    readonly usage?: BilledUsage,
  ) {
    super(message);
    this.name = 'AiEmptyResponseError';
  }
}

export function isAiEmptyResponseError(err: unknown): err is AiEmptyResponseError {
  return err instanceof AiEmptyResponseError || (err as { code?: string } | null)?.code === 'AI_EMPTY_RESPONSE';
}

/** Usage a failed call was billed for (an empty / refused 200), or null (HTTP errors bill nothing). */
export function billedUsageOf(err: unknown): BilledUsage | null {
  const u = (err as { usage?: BilledUsage } | null)?.usage;
  return u && typeof u === 'object' && ((u.promptTokens || 0) > 0 || (u.completionTokens || 0) > 0) ? u : null;
}
