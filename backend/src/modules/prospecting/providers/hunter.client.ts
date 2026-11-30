import type { EmailCheckStatus } from '../../../core/database/schema/prospecting.js';
import { mapHunterStatus } from '../prospecting.util.js';
import { ProviderError } from './provider-error.js';

const BASE = 'https://api.hunter.io/v2';
const TIMEOUT_MS = 30_000;
/** Hunter answers 202 while a check is still running; asking again costs nothing. */
const PENDING_TRIES = 3;
const PENDING_WAIT_MS = 3_000;

/** "The owner of this address asked not to have their data processed" (Hunter's 451): never use it. */
export type CheckResult = EmailCheckStatus | 'opted_out';

/**
 * Hunter email check with the org's own API key (one credit per address; the free plan has 50 a
 * month). Hunter's codes differ from the usual ones: 403 = slow down, 429 = out of credits.
 */
export class HunterClient {
  constructor(
    private readonly apiKey: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  ) {}

  async check(email: string): Promise<CheckResult> {
    const q = new URLSearchParams({ email, api_key: this.apiKey });
    for (let attempt = 1; ; attempt++) {
      let res: Response;
      try {
        res = await this.fetchFn(`${BASE}/email-verifier?${q.toString()}`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err: any) {
        throw new ProviderError('failed', `Hunter not reachable: ${err?.message || err}`);
      }
      const text = await res.text();
      if (res.status === 202) {
        // Still checking: ask again a little later; after a few tries the step is retried.
        if (attempt >= PENDING_TRIES) throw new ProviderError('rate_limited', 'Check still running');
        await this.wait(PENDING_WAIT_MS);
        continue;
      }
      if (res.status === 222) return 'unknown';
      if (res.status === 451) return 'opted_out';
      if (res.status === 401) throw new ProviderError('bad_key', 'Key refused (401)');
      if (res.status === 403) throw new ProviderError('rate_limited', 'Rate limited');
      if (res.status === 429 || res.status === 402) throw new ProviderError('no_credits', 'Out of credits');
      if (!res.ok) throw new ProviderError('failed', `HTTP ${res.status}: ${text.slice(0, 300)}`);
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        throw new ProviderError('failed', 'Hunter sent an answer that is not JSON');
      }
      return mapHunterStatus(data?.data?.status, data?.data?.result);
    }
  }
}
