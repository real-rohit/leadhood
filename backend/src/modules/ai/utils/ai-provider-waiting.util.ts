/** Pause reason written when AI is parked due to provider/quota outage. */
export const AI_PROVIDER_WAITING_REASON =
  'AI provider unavailable — waiting until quota/provider is restored.';

/**
 * True when a conversation was paused because the AI provider failed
 * (quota, 429/5xx, outage) — not a human-handoff escalation.
 */
export function isAiProviderWaitingPause(params: {
  escalationCategory?: string | null;
  aiPauseReason?: string | null;
}): boolean {
  if ((params.escalationCategory || '').toLowerCase() === 'api_failure') {
    return true;
  }
  const reason = (params.aiPauseReason || '').toLowerCase();
  return reason.includes('provider unavailable');
}
