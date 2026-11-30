import * as crypto from 'crypto';

/**
 * Explicit Gemini context caches (§10ai). Implicit caching proved unusable here: even an identical
 * 5.9k-token request never hit it on gemini-3.1-flash-lite; hits only appeared within one turn's
 * loop, never across customers. An explicit `cachedContents` entry holding the static system prompt
 * + tools was verified live to serve ~95% of the prompt from cache across different customers.
 *
 * One entry per (model, key, static prompt, tools) — so leads in different stages (different
 * `update_lead_info` schemas) get separate entries. Entries live `CACHE_TTL_SECONDS` (roadmap R1:
 * one hour, was 10 min — 848 creates/week on prod, most of them re-creates of the same prefix) and
 * are reused until shortly before expiry; a reuse inside the last `REFRESH_WINDOW_MS` extends the
 * TTL in place (PATCH) instead of paying another create, so a busy org keeps one entry all day
 * while idle orgs pay no storage once they expire. A failed create (e.g. prompt under the model's minimum) is remembered for
 * `FAILURE_BACKOFF_MS` so every request doesn't retry it — callers just send a normal request.
 * In-process only: several backend processes each keep their own entries, which only costs an
 * extra cache create per process.
 */
export const CACHE_TTL_SECONDS = 3600;
const REUSE_MARGIN_MS = 60_000;
/** A reuse this close to expiry extends the TTL instead of letting the entry lapse. */
export const REFRESH_WINDOW_MS = 15 * 60_000;
const FAILURE_BACKOFF_MS = 10 * 60_000;
const CREATE_TIMEOUT_MS = 30_000;
const MAX_ENTRIES = 200;

type Entry = { name: string; expiresAt: number; tokens?: number; refreshing?: boolean } | { failedUntil: number };

export interface ContextCacheHandle {
  key: string;
  name: string;
  /** Tokens written by a create in THIS call (0 when an existing cache was reused). */
  createdTokens: number;
  /**
   * Storage this call bought by extending the entry's TTL (cached tokens x hours added), so the
   * extension is billed to the call that caused it, like the create.
   */
  extendedTokenHours?: number;
}

export class GeminiContextCacheRegistry {
  private entries = new Map<string, Entry>();
  private inflight = new Map<string, Promise<ContextCacheHandle | null>>();

  constructor(
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = () => Date.now(),
  ) {}

  static keyFor(model: string, apiKey: string, staticPart: string, tools: unknown): string {
    return crypto
      .createHash('sha256')
      .update(`${model}\u0000${crypto.createHash('sha256').update(apiKey).digest('hex')}\u0000${staticPart}\u0000${JSON.stringify(tools ?? null)}`)
      .digest('hex');
  }

  async acquire(params: {
    apiKey: string;
    model: string;
    staticPart: string;
    tools: unknown[];
  }): Promise<ContextCacheHandle | null> {
    const key = GeminiContextCacheRegistry.keyFor(params.model, params.apiKey, params.staticPart, params.tools);
    const entry = this.entries.get(key);
    const t = this.now();
    if (entry && 'name' in entry && entry.expiresAt - REUSE_MARGIN_MS > t) {
      if (entry.expiresAt - t < REFRESH_WINDOW_MS && !entry.refreshing) {
        const addedHours = Math.max(0, CACHE_TTL_SECONDS * 1000 - (entry.expiresAt - t)) / 3_600_000;
        void this.refresh(key, entry, params.apiKey);
        return { key, name: entry.name, createdTokens: 0, extendedTokenHours: (entry.tokens || 0) * addedHours };
      }
      return { key, name: entry.name, createdTokens: 0 };
    }
    if (entry && 'failedUntil' in entry && entry.failedUntil > t) return null;

    const pending = this.inflight.get(key);
    if (pending) {
      const handle = await pending;
      return handle ? { ...handle, createdTokens: 0, extendedTokenHours: 0 } : null;
    }

    const create = this.create(key, params).finally(() => this.inflight.delete(key));
    this.inflight.set(key, create);
    return create;
  }

  /** Extend a live entry's TTL (cheap: storage only); on failure the entry simply expires as before. */
  private async refresh(key: string, entry: { name: string; expiresAt: number; refreshing?: boolean }, apiKey: string): Promise<void> {
    entry.refreshing = true;
    try {
      const res = await this.fetchImpl(
        `https://generativelanguage.googleapis.com/v1beta/${entry.name}?updateMask=ttl`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({ ttl: `${CACHE_TTL_SECONDS}s` }),
          signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
        },
      );
      const data: any = await res.json().catch(() => ({}));
      const current = this.entries.get(key);
      if (res.ok && current && 'name' in current && current.name === entry.name) {
        current.expiresAt = Date.parse(data?.expireTime) || this.now() + CACHE_TTL_SECONDS * 1000;
      }
    } catch (err: any) {
      console.warn(`[GeminiContextCache] ttl refresh failed: ${err?.message || err}`);
    } finally {
      entry.refreshing = false;
    }
  }

  /** Forget an entry (e.g. Gemini rejected it as expired/unknown) so the next call recreates it. */
  evict(key: string): void {
    this.entries.delete(key);
  }

  private async create(
    key: string,
    params: { apiKey: string; model: string; staticPart: string; tools: unknown[] },
  ): Promise<ContextCacheHandle | null> {
    this.prune();
    try {
      const res = await this.fetchImpl('https://generativelanguage.googleapis.com/v1beta/cachedContents', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': params.apiKey },
        body: JSON.stringify({
          model: `models/${params.model}`,
          systemInstruction: { parts: [{ text: params.staticPart }] },
          tools: params.tools,
          ttl: `${CACHE_TTL_SECONDS}s`,
        }),
        signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
      });
      const data: any = await res.json().catch(() => ({}));
      if (!res.ok || !data?.name) {
        console.warn(
          `[GeminiContextCache] create failed (${res.status}) — using uncached requests for ${FAILURE_BACKOFF_MS / 60000}m: ${JSON.stringify(data?.error?.message ?? data).slice(0, 200)}`,
        );
        this.entries.set(key, { failedUntil: this.now() + FAILURE_BACKOFF_MS });
        return null;
      }
      const expiresAt = Date.parse(data.expireTime) || this.now() + CACHE_TTL_SECONDS * 1000;
      const tokens = Number(data.usageMetadata?.totalTokenCount) || 0;
      this.entries.set(key, { name: data.name, expiresAt, tokens });
      return { key, name: data.name, createdTokens: tokens };
    } catch (err: any) {
      console.warn(`[GeminiContextCache] create error — using uncached requests: ${err?.message || err}`);
      this.entries.set(key, { failedUntil: this.now() + FAILURE_BACKOFF_MS });
      return null;
    }
  }

  private prune(): void {
    if (this.entries.size < MAX_ENTRIES) return;
    const t = this.now();
    for (const [k, e] of this.entries) {
      if (('expiresAt' in e && e.expiresAt <= t) || ('failedUntil' in e && e.failedUntil <= t)) {
        this.entries.delete(k);
      }
    }
  }
}

export const geminiContextCaches = new GeminiContextCacheRegistry();
