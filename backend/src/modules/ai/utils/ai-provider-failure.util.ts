/**
 * Whole-turn retries after the provider client's own 10 fast retries gave up (Gemini 429 / 503
 * bursts). Tiered so a short blip is retried quickly and a longer outage keeps being retried
 * instead of parking the lead: 10 × 30s, then 10 × 2 min, then every 5 min — 3h45m in all,
 * after which the chat is parked as "AI provider unavailable". Billing / spend-cap failures
 * are not retried (see isRecoverableAiProviderFailure / AiSpendCapExceededError).
 */
export const AI_API_FAILURE_RETRY_TIERS = [
  { attempts: 10, delayMs: 30 * 1000 },
  { attempts: 10, delayMs: 2 * 60 * 1000 },
  { attempts: 40, delayMs: 5 * 60 * 1000 },
] as const;

export const AI_API_FAILURE_MAX_RETRIES = AI_API_FAILURE_RETRY_TIERS.reduce(
  (n, t) => n + t.attempts,
  0,
);

/** Delay before retry number `attempt` (1-based); null once the retries are used up. */
export function getApiFailureRetryDelayMs(attempt: number): number | null {
  let upTo = 0;
  for (const tier of AI_API_FAILURE_RETRY_TIERS) {
    upTo += tier.attempts;
    if (attempt <= upTo) return tier.delayMs;
  }
  return null;
}

export function getApiFailureRetryJobId(
  conversationId: string,
  attempt: number,
): string {
  return `ai-retry-${conversationId}-${attempt}`;
}

export function isRecoverableAiProviderFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const err = error as { name?: string; message?: string };
  const message = err.message?.toLowerCase() ?? '';

  if (err.name === 'AbortError') {
    return false;
  }

  if (err.name === 'TimeoutError') {
    return true;
  }

  // Never fixed by waiting: a bad key / model / request (4xx other than 408 / 429), a refusal,
  // or no credit. Retrying these for hours only repeats the paid calls of the turn.
  const status = /\berror (\d{3})\b/.exec(message)?.[1];
  if (status && status.startsWith('4') && status !== '408' && status !== '429') {
    return false;
  }
  if (
    message.includes('refusal') ||
    message.includes('credits are depleted') ||
    message.includes('credit balance is too low') ||
    message.includes('invalid x-api-key') ||
    message.includes('api key not valid')
  ) {
    return false;
  }

  return (
    message.includes('gemini error') ||
    message.includes('gemini api failed after retries') ||
    message.includes('openai error') ||
    message.includes('claude error') ||
    message.includes('groq error') ||
    message.includes('ai generation failed') ||
    message.includes('fetch failed') ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('socket hang up') ||
    message.includes('(503)') ||
    message.includes('(429)') ||
    message.includes('(500)') ||
    message.includes('(502)') ||
    message.includes('(504)') ||
    message.includes('rate limit') ||
    message.includes('overloaded')
  );
}
