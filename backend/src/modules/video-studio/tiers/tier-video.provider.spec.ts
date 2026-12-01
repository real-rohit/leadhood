import { TierVideoProvider } from './tier-video.provider';
import { TIER_UNAVAILABLE_MESSAGE, defaultTiersConfig, type StudioClipTierConfig } from './studio-tiers.util';

const ORG = '00000000-0000-0000-0000-000000000001';

/** In-memory StudioTiersService. */
function fakeStore(tiers: StudioClipTierConfig[]) {
  const rows: any[] = [];
  return {
    rows,
    config: async () => ({ tiers }),
    tier: async (id: string) => tiers.find((t) => t.id === id) ?? null,
    visibleFor: async (_org: string, id: string) => tiers.find((t) => t.id === id && t.enabled) ?? null,
    healthy: async () => true,
    logAttempt: async (r: any) => {
      rows.push({ id: `row${rows.length}`, ...r, creditsQuoted: r.creditsQuoted == null ? null : String(r.creditsQuoted) });
    },
    chain: async (chainId: string) =>
      rows.filter((r) => r.chainId === chainId).sort((a, b) => b.attempt - a.attempt),
    finish: async (id: string, status: string, extra: any = {}) => {
      const r = rows.find((x) => x.id === id);
      if (!r || r.status !== 'started') return false;
      Object.assign(r, { status, ...extra });
      return true;
    },
  };
}

function engine(id: string, behaviour: { start?: 'fail'; poll?: 'fail' | 'ok'; logsOwnUsage?: boolean; costUsd?: number } = {}) {
  return {
    id,
    label: id,
    logsOwnUsage: behaviour.logsOwnUsage,
    started: [] as any[],
    models: () => [],
    isAvailable: async () => true,
    estimateUsd: () => 0,
    start: jest.fn(async (_org: string, req: any) => {
      if (behaviour.start === 'fail') throw new Error(`${id} is down`);
      return { jobId: `${id}-job-${req.modelId}`, dryRun: false };
    }),
    poll: jest.fn(async () =>
      behaviour.poll === 'fail'
        ? { done: true, error: `${id} refused the prompt` }
        : { done: true, video: { buffer: Buffer.from('x') }, mime: 'video/mp4', costUsd: behaviour.costUsd ?? 0.3 },
    ),
  };
}

function build(engines: Record<string, ReturnType<typeof engine>>, tierOver: Partial<StudioClipTierConfig> = {}) {
  const tiers = defaultTiersConfig().tiers.map((t) =>
    t.id === 'good'
      ? {
          ...t,
          ...tierOver,
          engines: Object.keys(engines).map((p) => ({ provider: p, model: `${p}-model`, enabled: true })),
        }
      : t,
  );
  const store = fakeStore(tiers);
  const registry = {
    register: jest.fn(),
    get: (id: string) => {
      if (!engines[id]) throw new Error('unknown');
      return engines[id];
    },
    usable: async () => true,
  };
  const ai = {
    estimateCredits: async (usd: number) => usd * 100, // 100 credits per USD
    logExternalMediaUsage: jest.fn(async () => ({ logged: true })),
  };
  const provider = new TierVideoProvider(registry as any, store as any, ai as any);
  return { provider, store, ai, registry };
}

const REQ = { modelId: 'good', prompt: 'a marble floor', aspect: '9:16' as const, seconds: 5 };

describe('TierVideoProvider (FR-22)', () => {
  it('starts on the first engine and charges the tier price', async () => {
    const a = engine('alpha', { costUsd: 0.25 });
    const b = engine('beta');
    const { provider, store, ai } = build({ alpha: a, beta: b });
    const started = await provider.start(ORG, REQ);
    expect(started.jobId).toMatch(/^tier:[0-9a-f-]{36}$/);
    expect(a.start).toHaveBeenCalledTimes(1);
    expect(b.start).not.toHaveBeenCalled();
    const done = await provider.poll(ORG, 'good', started.jobId);
    expect(done.done).toBe(true);
    // 70 credits at 100 credits / USD = $0.70, whatever the engine cost.
    expect(done.costUsd).toBeCloseTo(0.7);
    expect(ai.logExternalMediaUsage).toHaveBeenCalledTimes(1);
    const call = (ai.logExternalMediaUsage.mock.calls[0] as any[])[1];
    expect(call).toMatchObject({ provider: 'tier', model: 'studio-tier:good', costUsd: 0.7 });
    expect(call.meta).toMatchObject({ providerCostUsd: 0.25, tierCredits: 70, fallbacks: 0 });
    expect(store.rows.map((r) => r.status)).toEqual(['ok']);
    // A second poll does not charge again.
    await provider.poll(ORG, 'good', started.jobId);
    expect(ai.logExternalMediaUsage).toHaveBeenCalledTimes(1);
  });

  it('falls back when an engine fails to start, logging the failure', async () => {
    const a = engine('alpha', { start: 'fail' });
    const b = engine('beta');
    const { provider, store } = build({ alpha: a, beta: b });
    await provider.start(ORG, REQ);
    expect(b.start).toHaveBeenCalledTimes(1);
    expect(store.rows.map((r) => [r.provider, r.status, r.attempt])).toEqual([
      ['alpha', 'failed', 0],
      ['beta', 'started', 1],
    ]);
    expect(store.rows[0].reason).toBe('alpha is down');
  });

  it('a refusal at poll time restarts on the next engine of the same tier', async () => {
    const a = engine('alpha', { poll: 'fail' });
    const b = engine('beta');
    const { provider, store } = build({ alpha: a, beta: b });
    const started = await provider.start(ORG, REQ);
    expect(await provider.poll(ORG, 'good', started.jobId)).toEqual({ done: false });
    expect(b.start).toHaveBeenCalledWith(ORG, expect.objectContaining({ modelId: 'beta-model', prompt: 'a marble floor' }));
    const done = await provider.poll(ORG, 'good', started.jobId);
    expect(done.done).toBe(true);
    expect(done.error).toBeUndefined();
    expect(store.rows.map((r) => [r.provider, r.status])).toEqual([
      ['alpha', 'failed'],
      ['beta', 'ok'],
    ]);
  });

  it('stops after 2 fallbacks with a message that names no provider', async () => {
    const engines = {
      alpha: engine('alpha', { poll: 'fail' }),
      beta: engine('beta', { poll: 'fail' }),
      gamma: engine('gamma', { poll: 'fail' }),
      delta: engine('delta'),
    };
    const { provider } = build(engines);
    const started = await provider.start(ORG, REQ);
    expect((await provider.poll(ORG, 'good', started.jobId)).done).toBe(false);
    expect((await provider.poll(ORG, 'good', started.jobId)).done).toBe(false);
    const last = await provider.poll(ORG, 'good', started.jobId);
    expect(last).toEqual({ done: true, error: TIER_UNAVAILABLE_MESSAGE, costUsd: 0 });
    expect(engines.delta.start).not.toHaveBeenCalled();
  });

  it('every engine down: a readable 400 without provider names', async () => {
    const { provider } = build({ alpha: engine('alpha', { start: 'fail' }), beta: engine('beta', { start: 'fail' }) });
    await expect(provider.start(ORG, REQ)).rejects.toThrow(TIER_UNAVAILABLE_MESSAGE);
  });

  it('an engine that bills itself (Veo) is topped up to the tier price only', async () => {
    const { provider, ai } = build({ alpha: engine('alpha', { logsOwnUsage: true, costUsd: 0.5 }) });
    const started = await provider.start(ORG, REQ);
    await provider.poll(ORG, 'good', started.jobId);
    const call = (ai.logExternalMediaUsage.mock.calls[0] as any[])[1];
    expect(call.costUsd).toBeCloseTo(0.2);
    expect(call.meta.topUp).toBe(true);
  });

  it('a hidden or switched-off tier cannot start', async () => {
    const { provider } = build({ alpha: engine('alpha') }, { enabled: false });
    await expect(provider.start(ORG, REQ)).rejects.toThrow(/quality/);
  });

  it('models are the tiers, priced from the credits', async () => {
    const { provider } = build({ alpha: engine('alpha') });
    await provider.quoteUsd('good', 5);
    const models = provider.models();
    expect(models.map((m) => m.id)).toEqual(['smart_mix', 'budget', 'good', 'best']);
    expect(await provider.quoteUsd('best', 10)).toBeCloseTo(2.7);
  });
});
