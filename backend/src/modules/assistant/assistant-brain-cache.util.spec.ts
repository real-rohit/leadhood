import { AssistantBrainCache, brainCacheKey, queryHash } from './assistant-brain-cache.util.js';

function fakeStore() {
  const map = new Map<string, string>();
  return {
    map,
    get: async (k: string) => map.get(k) ?? null,
    set: async (k: string, v: string) => {
      map.set(k, v);
      return 'OK';
    },
    getClient: () => ({
      incr: async (k: string) => {
        const n = Number(map.get(k) || 0) + 1;
        map.set(k, String(n));
        return n;
      },
    }),
  };
}

describe('AssistantBrainCache', () => {
  it('keys differ per query and per tab', () => {
    expect(brainCacheKey('history', 'o', 'u', '0.0', { kinds: ['a'] })).not.toBe(brainCacheKey('history', 'o', 'u', '0.0', { kinds: ['b'] }));
    expect(brainCacheKey('history', 'o', 'u', '0.0', {})).not.toBe(brainCacheKey('health', 'o', 'u', '0.0', {}));
    expect(queryHash({ a: 1 })).toBe(queryHash({ a: 1 }));
  });

  it('a member bump makes the next read a miss without any pattern delete', async () => {
    const store = fakeStore();
    const cache = new AssistantBrainCache(store);
    await cache.set('history', 'org', 'u1', { limit: 50 }, { items: [1] });
    expect(await cache.get('history', 'org', 'u1', { limit: 50 })).toEqual({ items: [1] });
    await cache.bumpMember('org', 'u1');
    expect(await cache.get('history', 'org', 'u1', { limit: 50 })).toBeNull();
    // Another member's cache is untouched.
    await cache.set('health', 'org', 'u2', {}, { ok: true });
    await cache.bumpMember('org', 'u1');
    expect(await cache.get('health', 'org', 'u2', {})).toEqual({ ok: true });
  });

  it('an org bump invalidates every member and the team strip', async () => {
    const store = fakeStore();
    const cache = new AssistantBrainCache(store);
    await cache.set('team', 'org', null, {}, [{ userId: 'u1' }]);
    await cache.set('health', 'org', 'u2', {}, { ok: true });
    await cache.bumpOrg('org');
    expect(await cache.get('team', 'org', null, {})).toBeNull();
    expect(await cache.get('health', 'org', 'u2', {})).toBeNull();
  });

  it('reads a broken store as a miss', async () => {
    const cache = new AssistantBrainCache({
      get: async () => {
        throw new Error('down');
      },
      set: async () => {
        throw new Error('down');
      },
      getClient: () => ({ incr: async () => 1 }),
    });
    expect(await cache.get('history', 'o', 'u', {})).toBeNull();
    await expect(cache.set('history', 'o', 'u', {}, 1)).resolves.toBeUndefined();
  });
});
