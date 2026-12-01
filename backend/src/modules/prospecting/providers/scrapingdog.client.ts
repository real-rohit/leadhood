import { createHash } from 'node:crypto';
import { ProviderError } from './provider-error.js';

/**
 * Scrapingdog (https://api.scrapingdog.com) with the org's own API key — Leadhood's data source.
 * Every path, parameter and credit cost below was checked against
 * https://www.scrapingdog.com/documentation/ (2026-11-30):
 *
 *   google_maps          GET /google_maps            query, ll, domain, language, country, page   5
 *   google_maps_reviews  GET /google_maps/reviews    data_id, language, sort_by, results, next_page_token  5
 *   google               GET /google                 query, country, domain, language, page, location  5 (10 with advance_search)
 *   google_ai_overview   GET /google/ai_overview     url (from /google → ai_overview.url, expires in 2 min)  5
 *   google_ai_mode       GET /google/ai_mode         query, country, language, location            10
 *   google_jobs          GET /google_jobs            query, country, language, domain, next_page_token  5
 *   google_news          GET /google_news/v2         query, country, language                      5
 *   company_profile      GET /profile                type=company, id (LinkedIn company id)        10
 *   scrape               GET /scrape                 url, dynamic                                   1 (5 with dynamic=true)
 *   account              GET /account                (none)                                         0
 *
 * The key travels only in the query string to Scrapingdog. It is never part of a cache key, a
 * stored row, a log line or an error message.
 */

export const SCRAPINGDOG_BASE = 'https://api.scrapingdog.com';

export type ScrapingdogEndpoint =
  | 'google_maps'
  | 'google_maps_reviews'
  | 'google'
  | 'google_ai_overview'
  | 'google_ai_mode'
  | 'google_jobs'
  | 'google_news'
  | 'company_profile'
  | 'scrape'
  | 'account';

export type Params = Record<string, string | number | boolean | undefined | null>;

interface EndpointSpec {
  path: string;
  /** Fixed params the endpoint always needs. */
  fixed?: Params;
  /** Credits one successful call costs, from the documentation. */
  credits: (p: Params) => number;
  /** Seconds before giving up on one attempt. */
  timeoutMs: number;
  /** Never cached (account balance). */
  noCache?: boolean;
}

export const ENDPOINTS: Record<ScrapingdogEndpoint, EndpointSpec> = {
  google_maps: { path: '/google_maps', credits: () => 5, timeoutMs: 60_000 },
  google_maps_reviews: { path: '/google_maps/reviews', credits: () => 5, timeoutMs: 60_000 },
  google: {
    path: '/google',
    credits: (p) => (truthy(p.advance_search) || truthy(p.mob_search) ? 10 : 5),
    timeoutMs: 60_000,
  },
  google_ai_overview: { path: '/google/ai_overview', credits: () => 5, timeoutMs: 60_000 },
  google_ai_mode: { path: '/google/ai_mode', credits: () => 10, timeoutMs: 90_000 },
  google_jobs: { path: '/google_jobs', credits: () => 5, timeoutMs: 60_000 },
  google_news: { path: '/google_news/v2', credits: () => 5, timeoutMs: 60_000 },
  company_profile: { path: '/profile', fixed: { type: 'company' }, credits: () => 10, timeoutMs: 90_000 },
  scrape: { path: '/scrape', credits: (p) => (truthy(p.dynamic) ? 5 : 1), timeoutMs: 90_000 },
  account: { path: '/account', credits: () => 0, timeoutMs: 20_000, noCache: true },
};

function truthy(v: unknown): boolean {
  return v === true || v === 'true' || v === 1 || v === '1';
}

/** The params as sent (without the key): undefined/null/'' dropped, sorted, all strings. */
export function cleanParams(endpoint: ScrapingdogEndpoint, params: Params): Record<string, string> {
  const merged: Params = { ...(ENDPOINTS[endpoint].fixed ?? {}), ...params };
  const out: Record<string, string> = {};
  for (const k of Object.keys(merged).sort()) {
    if (k === 'api_key') continue;
    const v = merged[k];
    if (v === undefined || v === null || v === '') continue;
    out[k] = String(v);
  }
  return out;
}

/** sha256 of endpoint + sorted params. The key is never part of it. */
export function cacheKey(endpoint: ScrapingdogEndpoint, params: Params): string {
  return createHash('sha256')
    .update(`${endpoint}?${new URLSearchParams(cleanParams(endpoint, params)).toString()}`)
    .digest('hex');
}

export interface CachedResponse {
  /** JSON text or HTML. */
  body: string;
  contentType: string;
}

/** One finished call, for the usage panel. */
export interface CallRecord {
  endpoint: ScrapingdogEndpoint;
  credits: number;
  cached: boolean;
  ok: boolean;
  errorCode?: string;
  durationMs: number;
  /** Params without the key, for the step log. */
  params: Record<string, string>;
}

/** Where responses are cached and calls counted (DB-backed in the app, in-memory in tests). */
export interface ScrapingdogStore {
  get(key: string): Promise<CachedResponse | null>;
  set(key: string, endpoint: ScrapingdogEndpoint, params: Record<string, string>, value: CachedResponse, ttlMs: number): Promise<void>;
  record(call: CallRecord): Promise<void>;
}

export interface ScrapingdogOptions {
  /** Serve only cached answers: no network, no credits (LEADHOOD_DEMO_MODE). */
  demoMode?: boolean;
  cacheTtlMs?: number;
  /** Attempts for 429 / 5xx / network errors. */
  maxAttempts?: number;
  fetchFn?: typeof fetch;
  wait?: (ms: number) => Promise<void>;
}

export const DEMO_MISS = 'Demo mode: this Scrapingdog call is not in the cache.';

/**
 * Live calls at once, for the whole process (every org and hunt). Scrapingdog plans cap
 * concurrent requests (the pay-as-you-go plan: 5) and answer 429 above it; staying under the cap
 * keeps an agent that asks for 8 checks in one turn from tripping it.
 */
function concurrencyCap(): number {
  const n = Number(process.env.SCRAPINGDOG_CONCURRENCY);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.floor(n), 50) : 4;
}
let active = 0;
const waiting: Array<() => void> = [];
async function acquireSlot(): Promise<() => void> {
  if (active >= concurrencyCap()) await new Promise<void>((r) => waiting.push(r));
  active++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active--;
    waiting.shift()?.();
  };
}
/** Test hook: how many live calls are in flight now. */
export function liveCallsInFlight(): number {
  return active;
}

export interface Result<T> {
  data: T;
  cached: boolean;
  credits: number;
}

export class ScrapingdogClient {
  private readonly demoMode: boolean;
  private readonly ttlMs: number;
  private readonly maxAttempts: number;
  private readonly fetchFn: typeof fetch;
  private readonly wait: (ms: number) => Promise<void>;

  constructor(
    private readonly apiKey: string | null,
    private readonly store: ScrapingdogStore,
    opts: ScrapingdogOptions = {},
  ) {
    this.demoMode = !!opts.demoMode;
    this.ttlMs = opts.cacheTtlMs ?? 72 * 3_600_000;
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 4);
    this.fetchFn = opts.fetchFn ?? fetch;
    this.wait = opts.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** One call: cache first, then Scrapingdog with retries. Every call is recorded. */
  async call<T = any>(endpoint: ScrapingdogEndpoint, params: Params = {}): Promise<Result<T>> {
    const spec = ENDPOINTS[endpoint];
    const clean = cleanParams(endpoint, params);
    const key = cacheKey(endpoint, params);
    const started = Date.now();

    if (!spec.noCache) {
      const hit = await this.store.get(key);
      if (hit) {
        await this.store.record({ endpoint, credits: 0, cached: true, ok: true, durationMs: Date.now() - started, params: clean });
        return { data: decode<T>(hit), cached: true, credits: 0 };
      }
    }
    if (this.demoMode) {
      await this.store.record({ endpoint, credits: 0, cached: false, ok: false, errorCode: 'demo_miss', durationMs: 0, params: clean });
      throw new ProviderError('failed', DEMO_MISS);
    }
    if (!this.apiKey) throw new ProviderError('bad_key', 'No Scrapingdog API key');

    try {
      const value = await this.fetchWithRetry(endpoint, spec, clean);
      const credits = spec.credits(clean);
      if (!spec.noCache) await this.store.set(key, endpoint, clean, value, this.ttlMs);
      await this.store.record({ endpoint, credits, cached: false, ok: true, durationMs: Date.now() - started, params: clean });
      return { data: decode<T>(value), cached: false, credits };
    } catch (err) {
      const code = err instanceof ProviderError ? err.code : 'failed';
      await this.store.record({ endpoint, credits: 0, cached: false, ok: false, errorCode: code, durationMs: Date.now() - started, params: clean });
      throw err;
    }
  }

  private async fetchWithRetry(endpoint: ScrapingdogEndpoint, spec: EndpointSpec, clean: Record<string, string>): Promise<CachedResponse> {
    const url = `${SCRAPINGDOG_BASE}${spec.path}?${new URLSearchParams({ api_key: this.apiKey!, ...clean }).toString()}`;
    let last: ProviderError = new ProviderError('failed', 'Scrapingdog did not answer');
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      let res: Response;
      const release = await acquireSlot();
      try {
        res = await this.fetchFn(url, {
          headers: { Accept: 'application/json, text/html;q=0.9' },
          signal: AbortSignal.timeout(spec.timeoutMs),
        });
        // Read the body inside the slot: the request is not done until the answer has arrived.
        const buf = Buffer.from(await res.arrayBuffer());
        res = new Response(buf, { status: res.status, headers: res.headers });
      } catch (err: any) {
        release();
        // Network error or timeout: retry. The message never includes the URL (it holds the key).
        const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
        last = new ProviderError('failed', timedOut ? `Scrapingdog ${endpoint} timed out` : `Scrapingdog not reachable (${endpoint})`);
        if (attempt < this.maxAttempts) await this.wait(backoffMs(attempt));
        continue;
      }
      release();
      if (res.ok) {
        const contentType = res.headers.get('content-type') || 'application/json';
        return { body: await res.text(), contentType };
      }
      const text = await res.text().catch(() => '');
      last = scrapingdogErrorFor(res.status, text);
      // Seen live: Scrapingdog answers 400 / 410 "Something went wrong, you will not be charged,
      // please try again" for passing failures; those are retried like 429 and 5xx.
      const retryable = res.status === 429 || res.status >= 500 || isTransient(res.status, text);
      if (!retryable || attempt >= this.maxAttempts) throw last;
      const retryAfter = Number(res.headers.get('retry-after'));
      await this.wait(Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 10_000) : backoffMs(attempt));
    }
    throw last;
  }

  // ── Typed wrappers, one per endpoint ──

  /** Businesses on Google Maps for a query ("D2C skincare brands in Jaipur"). */
  mapsSearch(query: string, opts: { country?: string; language?: string; domain?: string; ll?: string; page?: number } = {}) {
    return this.call<{ search_results?: MapsPlace[] }>('google_maps', { query, ...opts });
  }

  /** Reviews of one place (data_id from a Maps result). */
  mapsReviews(dataId: string, opts: { language?: string; sort_by?: string; results?: number; next_page_token?: string } = {}) {
    return this.call<{ reviews_results?: MapsReview[]; locationDetails?: any }>('google_maps_reviews', { data_id: dataId, ...opts });
  }

  /** Google web results (organic_results, ai_overview link when Google shows one). */
  serp(query: string, opts: { country?: string; language?: string; domain?: string; location?: string; page?: number } = {}) {
    return this.call<SerpResponse>('google', { query, ...opts });
  }

  /** The AI Overview behind a SERP's ai_overview.url (the link expires 2 minutes after the SERP). */
  aiOverview(url: string) {
    return this.call<AiAnswer>('google_ai_overview', { url });
  }

  /** Google AI Mode answer with its references. */
  aiMode(query: string, opts: { country?: string; language?: string; location?: string } = {}) {
    return this.call<AiAnswer>('google_ai_mode', { query, ...opts });
  }

  /** Open roles on Google Jobs. */
  jobs(query: string, opts: { country?: string; language?: string; domain?: string } = {}) {
    return this.call<{ jobs_results?: JobResult[] }>('google_jobs', { query, ...opts });
  }

  /** Google News articles. */
  news(query: string, opts: { country?: string; language?: string } = {}) {
    return this.call<{ news_results?: NewsResult[] }>('google_news', { query, ...opts });
  }

  /** LinkedIn company profile by its LinkedIn id (linkedin.com/company/<id>). */
  companyProfile(linkedinId: string) {
    return this.call<CompanyProfile | CompanyProfile[]>('company_profile', { id: linkedinId });
  }

  /** A web page's HTML. dynamic=true renders JavaScript (5 credits instead of 1). */
  scrape(url: string, opts: { dynamic?: boolean } = {}) {
    return this.call<string>('scrape', { url, dynamic: opts.dynamic ? 'true' : 'false' });
  }

  /** Plan and credits left. Free; used by the settings Test button. */
  account() {
    return this.call<AccountInfo>('account');
  }
}

/** A Scrapingdog failure it asks us to retry (not charged): 400/410 with "try again" / "went wrong". */
export function isTransient(status: number, body: string): boolean {
  return (status === 400 || status === 410) && /try again|something went wrong/i.test(body) && !/api[_ ]?key/i.test(body);
}

function backoffMs(attempt: number): number {
  return Math.min(8_000, 1_000 * 2 ** (attempt - 1)) + Math.floor(Math.random() * 250);
}

function decode<T>(v: CachedResponse): T {
  if (/json/i.test(v.contentType) || /^\s*[[{]/.test(v.body)) {
    try {
      return JSON.parse(v.body) as T;
    } catch {
      /* not JSON after all: return the text */
    }
  }
  return v.body as unknown as T;
}

/** HTTP status → code. 401/403 (or 400 naming the api_key) = the key; 402/429 = out of credits (after retries); else failed. */
export function scrapingdogErrorFor(status: number, body: string): ProviderError {
  const text = body.replace(/api_key=[^&\s"]+/gi, 'api_key=***').slice(0, 200);
  // /account answers 400 "api_key is not valid" for a wrong key; other endpoints answer 401/403.
  if (status === 401 || status === 403 || (status === 400 && /api[_ ]?key/i.test(body)))
    return new ProviderError('bad_key', `Scrapingdog refused the key (${status})`);
  // Seen live: 429 is "too many requests at once" (the plan's concurrency cap), not an empty
  // balance; only 402, or a 429 that talks about credits, means out of credits.
  if (status === 402 || (status === 429 && /credit|quota|exhaust|recharge|upgrade your plan/i.test(body)))
    return new ProviderError('no_credits', `Scrapingdog: out of credits (${status})`);
  if (status === 429) return new ProviderError('rate_limited', 'Scrapingdog: too many requests at once (429)');
  return new ProviderError('failed', `Scrapingdog HTTP ${status}: ${text}`);
}

// ── Response shapes (only the fields Leadhood reads; names as in the documentation) ──

export interface MapsPlace {
  title?: string;
  place_id?: string;
  data_id?: string;
  data_cid?: string;
  rating?: number;
  reviews?: number;
  type?: string;
  types?: string[];
  address?: string;
  phone?: string;
  website?: string;
  description?: string;
  open_state?: string;
  gps_coordinates?: { latitude?: number; longitude?: number };
}

export interface MapsReview {
  rating?: number;
  date?: string;
  snippet?: string;
  link?: string;
  user?: { name?: string; link?: string };
}

export interface SerpResponse {
  organic_results?: Array<{ title?: string; link?: string; snippet?: string; rank?: number; source?: string }>;
  ai_overview?: { url?: string; scrapingdog_link?: string; text_blocks?: any[]; references?: any[] } | null;
}

export interface AiAnswer {
  text_blocks?: Array<{ type?: string; snippet?: string; list?: any[] }>;
  references?: Array<{ title?: string; link?: string; source?: string; snippet?: string }>;
}

export interface JobResult {
  title?: string;
  company_name?: string;
  location?: string;
  via?: string;
  extensions?: string[];
  apply_links?: Array<{ title?: string; link?: string }>;
}

export interface NewsResult {
  title?: string;
  link?: string;
  source?: string | { name?: string };
  date?: string;
  snippet?: string;
}

export interface CompanyProfile {
  company_name?: string;
  universal_name_id?: string;
  tagline?: string;
  industry?: string;
  company_size?: string;
  headquarters?: string;
  type?: string;
  founded?: string;
  specialties?: string;
  website?: string;
  followers?: string;
  employee_count?: string;
  description?: string;
}

export interface AccountInfo {
  requestLimit?: number;
  requestUsed?: number;
  pack?: string;
  pack_type?: string;
  validity?: number | string;
}
