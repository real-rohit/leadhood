/** Why a data provider call failed, in a form the list can show and the worker can act on. */
export type ProviderErrorCode = 'bad_key' | 'rate_limited' | 'no_credits' | 'failed';

export class ProviderError extends Error {
  constructor(
    readonly code: ProviderErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

/** HTTP status → code. 401 / 403 = the key; 429 = slow down; 402 = out of credits. */
export function providerErrorFor(status: number, body: string): ProviderError {
  const text = body.slice(0, 300);
  if (status === 401 || status === 403) return new ProviderError('bad_key', `Key refused (${status})`);
  if (status === 429) return new ProviderError('rate_limited', 'Rate limited');
  if (status === 402 || /insufficient credits|out of credits|credit limit/i.test(text))
    return new ProviderError('no_credits', 'Out of credits');
  return new ProviderError('failed', `HTTP ${status}: ${text}`);
}
