import { AssistantOrgHealthService } from './assistant-org-health.service.js';

function makeService(opts: { cached?: string | null; scanPages?: string[][] } = {}) {
  const pages = opts.scanPages ?? [['assistant:open:org:u1', 'assistant:open:org:u2'], ['assistant:open:org:u3']];
  let page = 0;
  const scan = jest.fn(async () => {
    const keys = pages[page] ?? [];
    page += 1;
    return [page >= pages.length ? '0' : String(page), keys] as [string, string[]];
  });
  const store = new Map<string, string>();
  if (opts.cached) store.set('assistant:health:org:org', opts.cached);
  store.set('assistant:spend:org:2026-11-03', '1.25');
  const redis = {
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    getClient: () => ({ scan }),
  };
  const select = () => {
    const c: Record<string, unknown> = {};
    c.from = () => c;
    c.where = () => c;
    c.limit = () => Promise.resolve([{ settings: { aiSettings: {}, timezone: 'Asia/Kolkata' } }]);
    return c;
  };
  const db = {
    select,
    execute: jest.fn(async () => [] as unknown[]),
  };
  const context = {
    members: async () => [
      { userId: 'u1', aiAgent: true, blocked: false },
      { userId: 'u2', aiAgent: false, blocked: false },
      { userId: 'u3', aiAgent: true, blocked: true },
    ],
  };
  const watch = { getSettings: async () => ({ enabled: true, assistantDailyUsd: 5, memberDailyBudgetUsd: 0.4 }) };
  const svc = new AssistantOrgHealthService({ db } as never, redis as never, context as never, watch as never);
  return { svc, scan, redis };
}

describe('AssistantOrgHealthService', () => {
  it('openChats counts assistant:open:<org>:* keys across SCAN pages', async () => {
    const { svc, scan } = makeService();
    await expect(svc.openChats('org')).resolves.toBe(3);
    expect(scan).toHaveBeenCalledWith('0', 'MATCH', 'assistant:open:org:*', 'COUNT', 200);
  });

  it('report: members with the agent (blocked excluded), shim model, org cap from assistantWatch, cached', async () => {
    const { svc, redis } = makeService();
    const r = await svc.report('org');
    expect(r.members).toEqual({ agentOn: 1, total: 2 });
    expect(r.model.route).toBe('shim');
    expect(r.budget.capUsd).toBe(5);
    expect(r.openChats).toBe(3);
    expect(redis.set).toHaveBeenCalledWith('assistant:health:org:org', expect.any(String), 60);
  });

  it('serves the 60 s cache unless fresh', async () => {
    const cached = JSON.stringify({ status: 'ok', cachedMarker: true });
    const { svc } = makeService({ cached });
    await expect(svc.report('org')).resolves.toMatchObject({ cachedMarker: true });
    await expect(svc.report('org', { fresh: true })).resolves.not.toHaveProperty('cachedMarker');
  });
});
