import { AssistantOpenService, OPEN_TTL_SEC, openKey } from './assistant-open.service';

type Entry = { value: string; expiresAt: number };

/** Minimal Redis double with TTL semantics. */
function fakeRedis(now: () => number) {
  const store = new Map<string, Entry>();
  const live = (k: string) => {
    const e = store.get(k);
    if (!e) return null;
    if (e.expiresAt <= now()) {
      store.delete(k);
      return null;
    }
    return e;
  };
  return {
    store,
    set: jest.fn(async (k: string, v: string, ttl?: number) => {
      store.set(k, { value: v, expiresAt: ttl ? now() + ttl * 1000 : Number.MAX_SAFE_INTEGER });
      return 'OK' as const;
    }),
    get: jest.fn(async (k: string) => live(k)?.value ?? null),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    getClient: () => ({
      scan: async (_cursor: string, _m: string, pattern: string) => {
        const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
        return ['0', [...store.keys()].filter((k) => live(k) && re.test(k))];
      },
    }),
  };
}

describe('AssistantOpenService (rule 2: one data source for "chat open")', () => {
  let t = 1_000_000;
  const now = () => t;
  let redis: ReturnType<typeof fakeRedis>;
  let svc: AssistantOpenService;

  beforeEach(() => {
    t = 1_000_000;
    redis = fakeRedis(now);
    svc = new AssistantOpenService(redis as never);
  });

  it('focus writes the key with a 90 s TTL and isOpen matches only that chat', async () => {
    await svc.setOpen('org', 'u1', 'conv-1');
    expect(redis.set).toHaveBeenCalledWith(openKey('org', 'u1'), 'conv-1', OPEN_TTL_SEC);
    expect(await svc.isOpen('org', 'u1', 'conv-1')).toBe(true);
    expect(await svc.isOpen('org', 'u1', 'conv-2')).toBe(false);
    expect(await svc.isOpen('org', 'u2', 'conv-1')).toBe(false);
  });

  it('expires without a heartbeat; a heartbeat keeps it open', async () => {
    await svc.setOpen('org', 'u1', 'conv-1');
    t += 60_000;
    expect(await svc.isOpen('org', 'u1', 'conv-1')).toBe(true);
    await svc.setOpen('org', 'u1', 'conv-1'); // heartbeat at 30 s cadence
    t += 60_000;
    expect(await svc.isOpen('org', 'u1', 'conv-1')).toBe(true);
    t += 95_000;
    expect(await svc.isOpen('org', 'u1', 'conv-1')).toBe(false);
    expect(await svc.openConversation('org', 'u1')).toBeNull();
  });

  it('null clears the key (chat left / app paused)', async () => {
    await svc.setOpen('org', 'u1', 'conv-1');
    await svc.setOpen('org', 'u1', null);
    expect(redis.del).toHaveBeenCalledWith(openKey('org', 'u1'));
    expect(await svc.isOpen('org', 'u1', 'conv-1')).toBe(false);
  });

  it('Redis down = closed, never a throw', async () => {
    redis.get.mockRejectedValueOnce(new Error('down'));
    expect(await svc.isOpen('org', 'u1', 'conv-1')).toBe(false);
    redis.set.mockRejectedValueOnce(new Error('down'));
    await expect(svc.setOpen('org', 'u1', 'conv-1')).resolves.toBeUndefined();
  });

  it('openChats counts live keys for the health card', async () => {
    await svc.setOpen('org', 'u1', 'c1');
    await svc.setOpen('org', 'u2', 'c2');
    await svc.setOpen('other', 'u9', 'c9');
    expect(await svc.openChats('org')).toBe(2);
    expect(await svc.openChats()).toBe(3);
    t += 100_000;
    expect(await svc.openChats()).toBe(0);
  });
});
