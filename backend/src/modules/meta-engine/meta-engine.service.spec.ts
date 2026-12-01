import { MetaEngineService, type EngineActor } from './meta-engine.service.js';
import { MetaEngineScheduler } from './meta-engine.scheduler.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const OLD = '2026-10-01T00:00:00Z';
const owner: EngineActor = { userId: '22222222-2222-4222-8222-222222222222', role: 'owner', source: 'web' };

function row(objectId: string, spend: number, leads: number, qualified: number, won = 0) {
  return {
    objectId,
    objectName: objectId,
    spend,
    leads,
    cpl: leads ? spend / leads : null,
    funnel: { qualified, visited: 0, won, saleValue: 0, costPerQualified: qualified ? spend / qualified : null },
    revenue: { orders: 0, revenue: 0, roas: null },
  };
}

function setup(metaEngine: Record<string, unknown> | undefined, optimizerSettings: Record<string, unknown> = { accountDailyBudgetCeiling: 10000 }) {
  const calls: Record<string, unknown[]> = { graph: [], save: [], apply: [], notify: [], insertRun: [], finishRun: [] };
  const metadata = { metaEngine, optimizer: optimizerSettings, adAccountCurrency: 'INR' };
  const store = {
    connectionRow: async () => ({ adAccountId: 'act_1', pageId: null, metadata }),
    saveMetaKey: async (_o: string, k: string, v: unknown) => {
      (metadata as any)[k] = v;
    },
    orgInfo: async () => ({ name: 'T', timezone: 'Asia/Kolkata' }),
    ownerAdminIds: async () => ['u1'],
    listRecommendations: async (_o: string, status?: string, kinds?: string[]) =>
      kinds?.includes('switch_goal')
        ? []
        : status === 'open'
          ? []
          : (calls.save as any[]).flat().map((d: any, i: number) => ({ id: `33333333-3333-4333-8333-33333333333${i}`, day: '2026-11-24', objectId: d.objectId, kind: d.kind, status: 'open' })),
    saveRecommendations: async (_o: string, _d: string, drafts: unknown[]) => {
      calls.save.push(drafts);
    },
    getRecommendation: async () => null,
  };
  const graph = {
    list: async (path: string) => {
      calls.graph.push(path);
      if (path.endsWith('/ads'))
        return [
          { id: '11111', name: 'A', adset_id: '51111', campaign_id: '91111', effective_status: 'ACTIVE', created_time: OLD },
          { id: '11112', name: 'B', adset_id: '51111', campaign_id: '91111', effective_status: 'ACTIVE', created_time: OLD },
        ];
      if (path.endsWith('/adsets'))
        return [{ id: '51111', name: 'S', campaign_id: '91111', effective_status: 'ACTIVE', daily_budget: 100000, created_time: OLD, learning_stage_info: { status: 'SUCCESS' } }];
      if (path.endsWith('/campaigns')) return [{ id: '91111', name: 'C', effective_status: 'ACTIVE' }];
      return [];
    },
  };
  const dash = {
    summary: { spend: 20000, leads: 100, funnel: { qualified: 20, visited: 3, won: 1, saleValue: 50000 } },
    byAd: [row('11111', 6000, 12, 0), row('11112', 3000, 20, 6)],
    byAdset: [row('51111', 9000, 32, 6)],
  };
  const repo = {
    insertRun: async (v: unknown) => {
      calls.insertRun.push(v);
      return '44444444-4444-4444-8444-444444444444';
    },
    finishRun: async (_o: string, _id: string, f: unknown) => {
      calls.finishRun.push(f);
    },
    getRun: async () => ({ id: 'run', ...(calls.finishRun.at(-1) as object) }),
    listRuns: async () => [],
    adLeadSales: async () => ({ sales: 1, value: 50000, missingValue: 0, otherCurrency: 0 }),
    budgetChangesSince: async () => ({}),
    engineOrgIds: async () => [ORG],
  };
  const changes = {
    account: async () => ({ act: 'act_1', token: 't', currency: 'INR', pageId: null, metadata, audiences: {} }),
    list: async () => ({ changes: [] }),
    undo: async () => ({ undone: true }),
  };
  const optimizer = {
    apply: async (_o: string, actor: unknown, id: string) => {
      calls.apply.push({ actor, id });
      return { applied: true, changeId: 'c1' };
    },
    dismiss: async () => ({ dismissed: true }),
    updateSettings: async (_o: string, _a: unknown, p: Record<string, unknown>) => Object.assign(metadata.optimizer, p),
  };
  const svc = new MetaEngineService(
    repo as any,
    store as any,
    graph as any,
    changes as any,
    optimizer as any,
    { readiness: async () => ({ signals: { capiEnabled: true, datasetLinked: true } }) } as any,
    { getDashboard: async () => dash } as any,
    { status: async () => ({ switchState: 'on' }) } as any,
    { createNotification: async (...a: unknown[]) => calls.notify.push(a) } as any,
    { get: () => ({ listProposals: async () => ({ proposals: [] }) }) } as any,
  );
  return { svc, calls, metadata, repo, store };
}

describe('MetaEngineService: off by default', () => {
  it('a real run is refused while the engine is off: no Meta read, no run row', async () => {
    const { svc, calls } = setup(undefined);
    await expect(svc.run(ORG, owner, { trigger: 'manual' })).rejects.toThrow('The Meta engine is off');
    expect(calls.graph).toHaveLength(0);
    expect(calls.insertRun).toHaveLength(0);
    expect(calls.apply).toHaveLength(0);
  });

  it('the scheduler runs nothing for an org whose engine is off', async () => {
    const { svc, repo, store } = setup({ mode: 'off' });
    const redis = { setIfNotExists: async () => true };
    const spy = jest.spyOn(svc, 'runDaily');
    const sched = new MetaEngineScheduler(repo as any, store as any, svc, redis as any);
    const now = new Date('2026-11-24T03:30:00Z'); // 09:00 in Asia/Kolkata
    expect(await sched.tick(now)).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('the scheduler does not start its timer when background workers are off', () => {
    const prev = process.env.DISABLE_BACKGROUND_WORKERS;
    process.env.DISABLE_BACKGROUND_WORKERS = 'true';
    const setInt = jest.spyOn(global, 'setInterval');
    const { svc, repo, store } = setup({ mode: 'apply' });
    new MetaEngineScheduler(repo as any, store as any, svc, {} as any).onModuleInit();
    expect(setInt).not.toHaveBeenCalled();
    setInt.mockRestore();
    process.env.DISABLE_BACKGROUND_WORKERS = prev;
  });
});

describe('MetaEngineService: runs', () => {
  it('a dry run decides and records, saves no proposal and changes nothing', async () => {
    const { svc, calls } = setup(undefined);
    await svc.run(ORG, owner, { dryRun: true, now: new Date('2026-11-24T05:00:00Z') });
    expect(calls.save).toHaveLength(0);
    expect(calls.apply).toHaveLength(0);
    expect(calls.notify).toHaveLength(0);
    const f = calls.finishRun[0] as any;
    expect(f.status).toBe('done');
    expect(f.decisions.find((d: any) => d.objectId === '11111').kind).toBe('pause');
    expect(f.picture.yesterday.costPerQualified).toBe(1000);
  });

  it('apply mode with a ceiling applies the clear pause through the optimiser as the auto actor and tells the owner', async () => {
    const { svc, calls } = setup({ mode: 'apply' });
    await svc.run(ORG, { userId: null, role: 'system', source: 'auto' }, { trigger: 'daily', now: new Date('2026-11-24T05:00:00Z') });
    expect(calls.apply).toHaveLength(1);
    expect((calls.apply[0] as any).actor.source).toBe('auto');
    expect(calls.notify).toHaveLength(1);
  });

  it('apply mode without a ceiling only proposes', async () => {
    const { svc, calls } = setup({ mode: 'apply' }, {});
    await svc.run(ORG, owner, { now: new Date('2026-11-24T05:00:00Z') });
    expect(calls.save).toHaveLength(1);
    expect(calls.apply).toHaveLength(0);
  });

  it('the kill switch stops automatic changes', async () => {
    const { svc, calls } = setup({ mode: 'apply', killSwitch: true });
    await svc.run(ORG, owner, { now: new Date('2026-11-24T05:00:00Z') });
    expect(calls.apply).toHaveLength(0);
  });
});

describe('MetaEngineService: roles', () => {
  it('agents cannot read; managers cannot run or change settings', async () => {
    const { svc } = setup({ mode: 'propose' });
    await expect(svc.report(ORG, { userId: 'x', role: 'agent', source: 'web' })).rejects.toThrow('Only an owner, admin or manager');
    await expect(svc.run(ORG, { userId: 'x', role: 'manager', source: 'web' }, { dryRun: true })).rejects.toThrow('Only an owner or admin');
    await expect(svc.updateSettings(ORG, { userId: 'x', role: 'manager', source: 'web' }, { mode: 'apply' })).rejects.toThrow('Only an owner or admin');
  });

  it('the automatic actor cannot approve, undo or change settings', async () => {
    const { svc } = setup({ mode: 'apply' });
    const auto: EngineActor = { userId: null, role: 'system', source: 'auto' };
    await expect(svc.approve(ORG, auto, '33333333-3333-4333-8333-333333333333')).rejects.toThrow('Only a person');
    await expect(svc.undo(ORG, auto, '33333333-3333-4333-8333-333333333333')).rejects.toThrow('Only a person');
    await expect(svc.updateSettings(ORG, auto, { mode: 'off' })).rejects.toThrow('Only a person');
  });

  it('settings: only given fields change; the ceiling goes to the shared optimiser cap', async () => {
    const { svc, metadata } = setup({ mode: 'propose', minLeadsForPause: 15 });
    const out = await svc.updateSettings(ORG, owner, { killSwitch: true, dailyBudgetCeiling: 5000, bogus: 1 });
    expect(out.settings).toMatchObject({ mode: 'propose', killSwitch: true, minLeadsForPause: 15 });
    expect((metadata.optimizer as any).accountDailyBudgetCeiling).toBe(5000);
    expect((metadata.metaEngine as any).switchedBy).toBe(owner.userId);
    expect((metadata.metaEngine as any).bogus).toBeUndefined();
  });
});

describe('optimiser and the M4 kill switch', () => {
  // Lazy import keeps this block independent of the engine fakes above.
  const { MetaAdsOptimizerService } = jest.requireActual('../meta-ads-manager/meta-ads-optimizer.service.js');
  const make = (metaEngine: Record<string, unknown> | undefined) => {
    const store = {
      listRecommendations: async () => [],
      connectionRow: async () => ({ adAccountId: 'act_1', pageId: null, metadata: { metaEngine } }),
      ownerAdminIds: async () => [],
    };
    const svc = new MetaAdsOptimizerService(store as any, {} as any, {} as any, {} as any, {} as any, { createNotification: async () => undefined } as any);
    jest.spyOn(svc, 'refresh').mockResolvedValue({
      settings: { autoApply: true },
      recommendations: [{ id: 'r1', status: 'open', canApply: true, objectId: '1', kind: 'pause', objectName: 'A', detail: '' }],
    } as any);
    const apply = jest.spyOn(svc, 'apply').mockResolvedValue({} as any);
    return { svc, apply };
  };

  it('auto-apply still works when the engine is not set (flag off: unchanged)', async () => {
    const { svc, apply } = make(undefined);
    await svc.runDaily(ORG);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('the kill switch stops the optimiser auto-apply too', async () => {
    const { svc, apply } = make({ killSwitch: true });
    await svc.runDaily(ORG);
    expect(apply).not.toHaveBeenCalled();
  });
});
