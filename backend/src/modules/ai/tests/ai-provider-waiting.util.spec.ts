import {
  AI_PROVIDER_WAITING_REASON,
  isAiProviderWaitingPause,
} from '../utils/ai-provider-waiting.util.js';

describe('isAiProviderWaitingPause', () => {
  it('matches api_failure category', () => {
    expect(
      isAiProviderWaitingPause({
        escalationCategory: 'api_failure',
        aiPauseReason: 'something else',
      }),
    ).toBe(true);
  });

  it('matches provider unavailable reason', () => {
    expect(
      isAiProviderWaitingPause({
        escalationCategory: null,
        aiPauseReason: AI_PROVIDER_WAITING_REASON,
      }),
    ).toBe(true);
    expect(
      isAiProviderWaitingPause({
        escalationCategory: null,
        aiPauseReason:
          'AI provider unavailable after retries — human takeover required.',
      }),
    ).toBe(true);
  });

  it('ignores unrelated pauses', () => {
    expect(
      isAiProviderWaitingPause({
        escalationCategory: 'angry',
        aiPauseReason: 'Customer is angry',
      }),
    ).toBe(false);
  });
});
