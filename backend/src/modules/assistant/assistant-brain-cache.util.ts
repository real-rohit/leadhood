/**
 * Version-key cache for the Brain page's History / Health / Team reads (addendum B "Caching").
 * Keys: `assistant:brain:<tab>:<org>:<userId|team>:<ver>:<sha1(query)>` where
 * `ver = <member version>.<org version>`. Every brain write for a member INCRs the member key,
 * every org-level setting write INCRs the org key — the next read is a miss with no pattern DEL.
 */
import { createHash } from 'node:crypto';

export const BRAIN_CACHE_TTL_S = 60;

export type BrainCacheTab = 'history' | 'health' | 'team';

export type BrainCacheStore = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds?: number): Promise<unknown>;
  getClient(): { incr(key: string): Promise<number> };
};

export const brainVersionKeys = (orgId: string, userId?: string | null) => ({
  org: `assistant:brain:ver:${orgId}`,
  member: userId ? `assistant:brain:ver:${orgId}:${userId}` : null,
});

export function queryHash(query: unknown): string {
  return createHash('sha1').update(JSON.stringify(query ?? {})).digest('hex').slice(0, 16);
}

export function brainCacheKey(tab: BrainCacheTab, orgId: string, scope: string, ver: string, query: unknown): string {
  return `assistant:brain:${tab}:${orgId}:${scope}:${ver}:${queryHash(query)}`;
}

export class AssistantBrainCache {
  constructor(private readonly store: BrainCacheStore) {}

  private async version(orgId: string, userId?: string | null): Promise<string> {
    const keys = brainVersionKeys(orgId, userId);
    const [org, member] = await Promise.all([
      this.store.get(keys.org).catch(() => null),
      keys.member ? this.store.get(keys.member).catch(() => null) : Promise.resolve(null),
    ]);
    return `${member || '0'}.${org || '0'}`;
  }

  /** Cached value or `null` (Redis errors read as a miss). */
  async get<T>(tab: BrainCacheTab, orgId: string, userId: string | null, query: unknown): Promise<T | null> {
    try {
      const ver = await this.version(orgId, userId);
      const raw = await this.store.get(brainCacheKey(tab, orgId, userId || 'team', ver, query));
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  }

  async set(tab: BrainCacheTab, orgId: string, userId: string | null, query: unknown, value: unknown): Promise<void> {
    try {
      const ver = await this.version(orgId, userId);
      await this.store.set(brainCacheKey(tab, orgId, userId || 'team', ver, query), JSON.stringify(value), BRAIN_CACHE_TTL_S);
    } catch {
      /* cache only */
    }
  }

  /** A brain write for a member (memory, schedule override, undo). The team strip (org version) ages out by TTL. */
  async bumpMember(orgId: string, userId: string): Promise<void> {
    const key = brainVersionKeys(orgId, userId).member;
    if (key) await this.store.getClient().incr(key).catch(() => undefined);
  }

  /** An org-level setting write. */
  async bumpOrg(orgId: string): Promise<void> {
    await this.store.getClient().incr(brainVersionKeys(orgId).org).catch(() => undefined);
  }
}
