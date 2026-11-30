import type { EmailCheckStatus } from '../../../core/database/schema/prospecting.js';
import { mapZeroBounceStatus } from '../prospecting.util.js';
import { ProviderError, providerErrorFor } from './provider-error.js';

const BASE = 'https://api.zerobounce.net/v2';
const TIMEOUT_MS = 30_000;

/** ZeroBounce email check with the org's own API key (one credit per address checked). */
export class ZeroBounceClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async check(email: string): Promise<EmailCheckStatus> {
    const q = new URLSearchParams({ api_key: this.apiKey, email, ip_address: '' });
    let res: Response;
    try {
      res = await this.fetchFn(`${BASE}/validate?${q.toString()}`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err: any) {
      throw new ProviderError('failed', `ZeroBounce not reachable: ${err?.message || err}`);
    }
    const text = await res.text();
    if (!res.ok) throw providerErrorFor(res.status, text);
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      throw new ProviderError('failed', 'ZeroBounce sent an answer that is not JSON');
    }
    // ZeroBounce answers 200 with an "error" field for a bad key or no credits.
    if (data?.error) {
      const e = String(data.error);
      if (/invalid api key/i.test(e)) throw new ProviderError('bad_key', 'Key refused');
      if (/credits/i.test(e)) throw new ProviderError('no_credits', 'Out of credits');
      throw new ProviderError('failed', e.slice(0, 300));
    }
    return mapZeroBounceStatus(data?.status);
  }
}
