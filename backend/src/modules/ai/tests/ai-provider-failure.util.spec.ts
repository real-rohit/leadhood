import {
  AI_API_FAILURE_MAX_RETRIES,
  getApiFailureRetryDelayMs,
  getApiFailureRetryJobId,
  isRecoverableAiProviderFailure,
} from '../utils/ai-provider-failure.util.js';

describe('ai-provider-failure.util', () => {
  it('builds stable retry job ids', () => {
    expect(getApiFailureRetryJobId('conv-1', 1)).toBe('ai-retry-conv-1-1');
  });

  it('retries in tiers: 10 x 30s, 10 x 2 min, then every 5 min (3h45m)', () => {
    expect(AI_API_FAILURE_MAX_RETRIES).toBe(60);
    expect(getApiFailureRetryDelayMs(1)).toBe(30 * 1000);
    expect(getApiFailureRetryDelayMs(10)).toBe(30 * 1000);
    expect(getApiFailureRetryDelayMs(11)).toBe(2 * 60 * 1000);
    expect(getApiFailureRetryDelayMs(20)).toBe(2 * 60 * 1000);
    expect(getApiFailureRetryDelayMs(21)).toBe(5 * 60 * 1000);
    expect(getApiFailureRetryDelayMs(60)).toBe(5 * 60 * 1000);
    expect(getApiFailureRetryDelayMs(61)).toBeNull();
    let total = 0;
    for (let a = 1; a <= AI_API_FAILURE_MAX_RETRIES; a++) total += getApiFailureRetryDelayMs(a)!;
    expect(total / 3600_000).toBeCloseTo(3.75, 2);
  });

  it('detects provider failures', () => {
    expect(
      isRecoverableAiProviderFailure(
        new Error('Gemini Error (503): model overloaded'),
      ),
    ).toBe(true);
    expect(
      isRecoverableAiProviderFailure(
        new Error('AI generation failed: Gemini API failed after retries'),
      ),
    ).toBe(true);
    expect(
      isRecoverableAiProviderFailure({
        name: 'TimeoutError',
        message: 'timeout',
      }),
    ).toBe(true);
  });

  it('ignores aborts and non-provider errors', () => {
    expect(
      isRecoverableAiProviderFailure({
        name: 'AbortError',
        message: 'Aborted',
      }),
    ).toBe(false);
    expect(
      isRecoverableAiProviderFailure(new Error('Lead state not found')),
    ).toBe(false);
    expect(isRecoverableAiProviderFailure(null)).toBe(false);
  });
});
