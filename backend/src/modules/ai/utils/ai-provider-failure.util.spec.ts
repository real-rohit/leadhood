import { isRecoverableAiProviderFailure } from './ai-provider-failure.util.js';

describe('isRecoverableAiProviderFailure', () => {
  it('retries rate limits, overloads and network errors', () => {
    expect(isRecoverableAiProviderFailure(new Error('Claude Error 429: rate limited'))).toBe(true);
    expect(isRecoverableAiProviderFailure(new Error('Claude Error 529: overloaded'))).toBe(true);
    expect(isRecoverableAiProviderFailure(new Error('fetch failed'))).toBe(true);
  });

  it('does not retry a bad key / model, a refusal or no credit', () => {
    expect(isRecoverableAiProviderFailure(new Error('Claude Error 401: invalid x-api-key'))).toBe(false);
    expect(isRecoverableAiProviderFailure(new Error('Claude Error 400: model not found'))).toBe(false);
    expect(isRecoverableAiProviderFailure(new Error('Claude Error: refusal (cyber)'))).toBe(false);
    expect(isRecoverableAiProviderFailure(new Error('Gemini error: prepayment credits are depleted'))).toBe(false);
  });
});
