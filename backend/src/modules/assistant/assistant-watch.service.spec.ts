import { AssistantWatchService, firstRunDigestKey, firstRunKey, lastTickKey, STALLED_AFTER_MS } from './assistant-watch.service';
import { resolveWatchSettings } from './assistant-watch.util';

/**
 * Agent Watch service: the parts WS-C added — stored event items, quiet map ("Fewer like this"),
 * the daily interjection budget, kindLabel/iconHint on every item, the per-org last-tick marker.
 * Collect SQL is exercised in supertest; here the DB / Redis are doubles.
 */
function harness(opts: { quiet?: unknown; perDay?: number | null; lastTick?: string | null; schedules?: unknown } = {}) {
  const store = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK' as const;
    }),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    setIfNotExists: jest.fn(async () => true),
    getClient: () => ({
      scan: async (_c: string, _m: string, pattern: string) => {
        const re = new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$');
        return ['0', [...store.keys()].filter((k) => re.test(k))];
      },
      mget: async (...keys: string[]) => keys.map((k) => store.get(k) ?? null),
      incrby: async (k: string, n: number) => {
        const v = Number(store.get(k) || 0) + n;
        store.set(k, String(v));
        return v;
      },
      expire: async () => 1,
    }),
  };
  const executed: string[] = [];
  const database = {
    db: {
      execute: jest.fn(async (q: { queryChunks?: unknown[] }) => {
        const text = JSON.stringify(q);
        executed.push(text);
        if (text.includes('aiAgentQuiet')) return [{ quiet: opts.quiet ?? null }];
        if (text.includes('aiAgentSchedules')) return [{ s: opts.schedules ?? null }];
        if (text.includes('aiAgentNudgesPerDay')) return [{ n: opts.perDay ?? null }];
        return [];
      }),
    },
  };
  const realtime = { emitToUser: jest.fn() };
  const context = { languageOf: jest.fn(async () => 'hinglish' as const) };
  const suggestions = { result: jest.fn(async () => ({ ok: true })), stamp: jest.fn(async (_o: string, _u: string, items: unknown[]) => items) };
  const svc = new AssistantWatchService(
    database as never,
    redis as never,
    realtime as never,
    {} as never,
    {} as never,
    context as never,
    {} as never,
    undefined,
    suggestions as never,
  );
  if (opts.lastTick) store.set(lastTickKey('org'), opts.lastTick);
  return { svc, redis, store, realtime, executed, suggestions };
}

describe('AssistantWatchService — stored event items', () => {
  it('upsertItem keeps since/storedAt, storedItems lists them, resolveItem drops item + ladder state', async () => {
    const { svc, store } = harness();
    const a = await svc.upsertItem('org', 'u1', { key: 'handoff:c1', kind: 'handoff', urgency: 'important', title: 'A', conversationId: 'c1' });
    expect(a.since).toBeTruthy();
    const b = await svc.upsertItem('org', 'u1', { key: 'handoff:c1', kind: 'handoff', urgency: 'important', title: 'A2', detail: 'brief', conversationId: 'c1' });
    expect(b.since).toBe(a.since);
    expect(b.storedAt).toBe(a.storedAt);
    expect(b.detail).toBe('brief');
    await svc.upsertItem('org', 'u1', { key: 'quote_waiting:q1', kind: 'quote_waiting', urgency: 'info', title: 'Q' }, { silent: true });
    await svc.upsertItem('org', 'u2', { key: 'handoff:c9', kind: 'handoff', urgency: 'important', title: 'other member' });
    const mine = await svc.storedItems('org', 'u1');
    expect(mine.map((i) => i.key).sort()).toEqual(['handoff:c1', 'quote_waiting:q1']);
    expect(mine.find((i) => i.key === 'quote_waiting:q1')?.silent).toBe(true);
    await svc.touch('org', 'u1', 'handoff:c1');
    expect(store.has('assistant:nudge:org:u1:handoff:c1')).toBe(true);
    await svc.resolveItem('org', 'u1', 'handoff:c1');
    expect(await svc.storedItem('org', 'u1', 'handoff:c1')).toBeNull();
    expect(store.has('assistant:nudge:org:u1:handoff:c1')).toBe(false);
  });

  it('remind: reminder flag on the ladder state + an immediate in-app nudge with kindLabel in the member language', async () => {
    const { svc, realtime, store } = harness();
    expect(await svc.remind('org', 'u1', 'handoff:none')).toBe(false);
    await svc.upsertItem('org', 'u1', { key: 'handoff:c1', kind: 'handoff', urgency: 'important', title: 'A', conversationId: 'c1' });
    expect(await svc.remind('org', 'u1', 'handoff:c1')).toBe(true);
    expect(JSON.parse(store.get('assistant:nudge:org:u1:handoff:c1')!).remindAt).toBeGreaterThan(0);
    const [, , event, payload] = realtime.emitToUser.mock.calls[0];
    expect(event).toBe('assistant:nudge');
    expect(payload.reminder).toBe(true);
    expect(payload.top.kindLabel).toBe('Aapko diya gaya');
    expect(payload.top.iconHint).toBe('handoff');
  });
});

describe('AssistantWatchService — quiet map and budget', () => {
  it('fewer() writes aiAgentQuiet[kind] for 7 days with jsonb_set, marks the telemetry row, rejects bad kinds', async () => {
    const { svc, executed, suggestions } = harness();
    const res = await svc.fewer('org', 'u1', 'going_cold', '11111111-1111-4111-8111-111111111111');
    expect(res.kind).toBe('going_cold');
    expect(new Date(res.until).getTime() - Date.now()).toBeGreaterThan(6.9 * 24 * 3600_000);
    const write = executed.find((q) => q.includes('aiAgentQuiet') && q.includes('UPDATE organization_memberships'))!;
    expect(write).toContain('jsonb_set');
    expect(write).toContain('going_cold');
    expect(suggestions.result).toHaveBeenCalledWith('org', 'u1', '11111111-1111-4111-8111-111111111111', 'fewer');
    await expect(svc.fewer('org', 'u1', 'Drop Table')).rejects.toThrow('Unknown kind');
  });

  it('quietMap drops expired entries (weekly reset) and isKindQuiet reads it', async () => {
    const past = new Date(Date.now() - 1000).toISOString();
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const { svc } = harness({ quiet: { going_cold: { until: past }, quote_waiting: { until: future } } });
    expect(await svc.quietMap('org', 'u1')).toEqual({ quote_waiting: { until: future } });
    expect(await svc.isKindQuiet('org', 'u1', 'quote_waiting')).toBe(true);
    expect(await svc.isKindQuiet('org', 'u1', 'going_cold')).toBe(false);
  });

  it('member schedule overrides: scheduleOn + isKindQuiet honour aiAgentSchedules', async () => {
    const { svc } = harness({ schedules: { coachPrecompute: { on: false }, 'nudge.going_cold': { on: false } } });
    expect(await svc.scheduleOn('org', 'u1', 'coachPrecompute')).toBe(false);
    expect(await svc.scheduleOn('org', 'u1', 'edition')).toBe(true);
    expect(await svc.isKindQuiet('org', 'u1', 'going_cold')).toBe(true);
    expect(await svc.isKindQuiet('org', 'u1', 'quote_waiting')).toBe(false);
  });

  it('first run: the first pass marks it, it stays until the edition takes the digest line', async () => {
    const { svc, store } = harness();
    expect(await svc.firstRunActive('org', 'u1')).toBe(true);
    expect(store.has(firstRunKey('org', 'u1'))).toBe(true);
    expect(await svc.firstRunActive('org', 'u1')).toBe(true);
    store.set(firstRunDigestKey('org', 'u1'), JSON.stringify({ line: '2 things are waiting for you: A · B', count: 2, at: 'now' }));
    expect(await svc.takeFirstRunDigest('org', 'u1')).toEqual({ line: '2 things are waiting for you: A · B', count: 2, at: 'now' });
    expect(await svc.firstRunActive('org', 'u1')).toBe(false);
    expect(await svc.takeFirstRunDigest('org', 'u1')).toBeNull();
  });

  it('budgetLeft = org dailyInterjections ∩ member aiAgentNudgesPerDay − spent today; spend() counts', async () => {
    const s = resolveWatchSettings({ dailyInterjections: 4 });
    const { svc } = harness({ perDay: 2 });
    expect(await svc.budgetLeft('org', 'u1', s, '2026-11-02')).toBe(2);
    expect(await svc.spend('org', 'u1', '2026-11-02', 1)).toBe(1);
    expect(await svc.budgetLeft('org', 'u1', s, '2026-11-02')).toBe(1);
    await svc.spend('org', 'u1', '2026-11-02', 5);
    expect(await svc.budgetLeft('org', 'u1', s, '2026-11-02')).toBe(0);
    const org = harness({ perDay: null });
    expect(await org.svc.budgetLeft('org', 'u1', s, '2026-11-02')).toBe(4);
  });

  it('lastTickAt reads the per-org marker', async () => {
    const at = new Date(Date.now() - STALLED_AFTER_MS - 60_000).toISOString();
    const { svc } = harness({ lastTick: at });
    expect(await svc.lastTickAt('org')).toBe(at);
    expect(await harness().svc.lastTickAt('org')).toBeNull();
  });
});
