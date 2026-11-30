import {
  audioMediaParts,
  estimateTimedOutCostUsd,
  isTimeoutLikeError,
  requestSize,
} from './ai-timeout-cost.util.js';

describe('isTimeoutLikeError', () => {
  it('knows fetch, SDK and socket timeouts and aborts', () => {
    expect(
      isTimeoutLikeError(
        new DOMException(
          'The operation was aborted due to timeout',
          'TimeoutError',
        ),
      ),
    ).toBe(true);
    expect(
      isTimeoutLikeError(
        new DOMException('This operation was aborted', 'AbortError'),
      ),
    ).toBe(true);
    expect(
      isTimeoutLikeError(
        Object.assign(new Error('Request timed out.'), {
          name: 'APIConnectionTimeoutError',
        }),
      ),
    ).toBe(true);
    expect(
      isTimeoutLikeError(
        Object.assign(new Error('fetch failed'), {
          cause: { code: 'UND_ERR_HEADERS_TIMEOUT' },
        }),
      ),
    ).toBe(true);
    expect(
      isTimeoutLikeError(new Error('AI call took too long (x, 60000 ms)')),
    ).toBe(true);
  });

  it('a fired signal counts whatever the error says', () => {
    const c = new AbortController();
    c.abort();
    expect(isTimeoutLikeError(new Error('boom'), c.signal)).toBe(true);
  });

  it('ordinary errors are not timeouts', () => {
    expect(isTimeoutLikeError(new Error('Claude Error 400: bad request'))).toBe(
      false,
    );
    expect(isTimeoutLikeError(null)).toBe(false);
  });
});

describe('estimateTimedOutCostUsd', () => {
  it('a known request price wins', () => {
    expect(
      estimateTimedOutCostUsd('gemini', 'gemini-2.5-flash-image', {
        costUsd: 0.039,
      }),
    ).toBe(0.039);
  });

  it('else the prompt as input tokens (no output), media parts included', () => {
    const text = estimateTimedOutCostUsd('claude', 'claude-haiku-5-5', {
      promptChars: 40_000,
    });
    expect(text).toBeGreaterThan(0);
    const more = estimateTimedOutCostUsd('claude', 'claude-haiku-5-5', {
      promptChars: 40_000,
      mediaParts: 4,
    });
    expect(more).toBeGreaterThan(text);
    expect(estimateTimedOutCostUsd('claude', 'claude-haiku-5-5', {})).toBe(0);
  });
});

describe('requestSize', () => {
  it('counts text and media parts, never base64 as text', () => {
    const big = 'A'.repeat(100_000);
    const size = requestSize(
      [
        { text: 'hello' },
        { inlineData: { mimeType: 'image/jpeg', data: big } },
      ],
      [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'abc' },
            { type: 'image', source: { data: big } },
          ],
        },
      ],
      'system',
    );
    expect(size).toEqual({ promptChars: 5 + 3 + 6, mediaParts: 2 });
  });

  it('audio bytes → at least one media part', () => {
    expect(audioMediaParts(0)).toBe(1);
    expect(audioMediaParts(16_000 * 600)).toBeGreaterThan(50);
  });
});
