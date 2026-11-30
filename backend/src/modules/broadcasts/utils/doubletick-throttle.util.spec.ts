import {
  doubletickErrorMessage,
  doubletickThrottleDelayMs,
  sanitizeFailureMessage,
} from './doubletick-throttle.util.js';

describe('DoubleTick provider throttle recovery', () => {
  it('honors Retry-After seconds', () => {
    expect(
      doubletickThrottleDelayMs({
        response: { status: 429, headers: { 'retry-after': '120' } },
      }),
    ).toBe(120_000);
  });
  it('honors Retry-After dates', () => {
    expect(
      doubletickThrottleDelayMs(
        {
          response: {
            status: 429,
            headers: { 'retry-after': 'Thu, 08 Oct 2026 12:00:30 GMT' },
          },
        },
        Date.parse('2026-10-08T12:00:00Z'),
      ),
    ).toBe(30_000);
  });
  it('recognizes explicit Meta throughput errors', () => {
    expect(
      doubletickThrottleDelayMs({
        response: { status: 400, data: { error: { code: 130429 } } },
      }),
    ).toBe(60_000);
  });
  it.each([400, 401, 403, 500])('does not blindly retry HTTP %s', (status) => {
    expect(doubletickThrottleDelayMs({ response: { status } })).toBeNull();
  });
  it('does not retry ambiguous network failures', () => {
    expect(doubletickThrottleDelayMs(new Error('timeout'))).toBeNull();
  });
});

describe('doubletickErrorMessage', () => {
  it('prefers Meta error_data.details over the generic message', () => {
    expect(
      doubletickErrorMessage({
        message: 'Request failed with status code 422',
        response: {
          status: 422,
          data: {
            error: {
              message: 'Invalid parameter',
              error_data: {
                details: 'Template header media URL is unreachable',
              },
            },
          },
        },
      }),
    ).toBe('Template header media URL is unreachable (HTTP 422)');
  });

  it('falls back to error.message when there is no error_data', () => {
    expect(
      doubletickErrorMessage({
        message: 'Request failed with status code 422',
        response: {
          status: 422,
          data: { error: { message: 'Recipient not on WhatsApp' } },
        },
      }),
    ).toBe('Recipient not on WhatsApp (HTTP 422)');
  });

  it('falls back to a plain {message} response body', () => {
    expect(
      doubletickErrorMessage({
        message: 'Request failed with status code 502',
        response: { status: 502, data: { message: 'Upstream gateway error' } },
      }),
    ).toBe('Upstream gateway error (HTTP 502)');
  });

  it('joins an {errors:[...]} array', () => {
    expect(
      doubletickErrorMessage({
        message: 'Request failed with status code 422',
        response: {
          status: 422,
          data: {
            errors: [{ message: 'phone is required' }, 'template not found'],
          },
        },
      }),
    ).toBe('phone is required; template not found (HTTP 422)');
  });

  it('falls back to the generic axios message when the body has no known shape', () => {
    expect(
      doubletickErrorMessage({
        message: 'Request failed with status code 502',
        response: { status: 502, data: '<html>Bad Gateway</html>' },
      }),
    ).toBe('<html>Bad Gateway</html> (HTTP 502)');
  });

  it('falls back to a generic label for a non-Error, non-string throw', () => {
    expect(doubletickErrorMessage({ weird: true })).toBe('Unknown error');
  });
});

describe('sanitizeFailureMessage', () => {
  it('replaces a leaked postgres.js query error', () => {
    const leaked =
      'Failed query: update "leads" set "conversation_id" = $1, "updated_at" = $2 ' +
      'where ("leads"."id" = $3 and "leads"."organization_id" = $4)';
    expect(sanitizeFailureMessage(leaked)).toBe(
      'Internal error while sending (not a WhatsApp/provider rejection) — contact support if this repeats',
    );
  });

  it('leaves a real provider/API error message untouched', () => {
    expect(sanitizeFailureMessage('Recipient not on WhatsApp (HTTP 422)')).toBe(
      'Recipient not on WhatsApp (HTTP 422)',
    );
  });
});
