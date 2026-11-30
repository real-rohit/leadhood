import {
  FORBIDDEN_KEYS,
  buildOrgPlan,
  isBackupTableName,
  backupTableName,
  restoreMetaMetadata,
  restoreOrgSettings,
  type OrgSnapshot,
} from './enable-all-plan.util';

const OWNER = '11111111-1111-4111-8111-111111111111';
const volume = { chatsPerDay: 10, textsPerDay: 50, newLeadsPerDay: 5, salesPerDay: 2, followupsPerDay: 8, ads: 12 };
const meta = (over: Record<string, any> = {}) => ({
  status: 'connected',
  adAccountId: 'act_1',
  hasToken: true,
  metadata: { capi: { datasetId: '123456789012345' } },
  ...over,
});

function snap(over: Partial<OrgSnapshot> = {}): OrgSnapshot {
  return {
    id: 'org-1',
    name: 'test',
    settings: {},
    ownerUserId: OWNER,
    meta: null,
    creativeSettings: null,
    pixelSettings: null,
    volume,
    ...over,
  };
}
const ENV = {} as Record<string, string | undefined>;
const areas = (p: ReturnType<typeof buildOrgPlan>) => p.steps.map((s) => s.area);
const step = (p: ReturnType<typeof buildOrgPlan>, a: string) => p.steps.find((s) => s.area === a);

describe('buildOrgPlan', () => {
  it('turns every non-Meta part on with the expected keys', () => {
    const p = buildOrgPlan(snap(), ENV);
    expect(areas(p)).toEqual([
      'modules',
      'ledger',
      'customerFile',
      'reflector',
      'moveChooser',
      'sales',
      'salesValue',
      'dataQuality',
      'followupsV3',
      'truthCards',
      'discoveryV2',
      'discoveryMedia',
    ]);
    expect(step(p, 'ledger')!.patch).toEqual({ enabled: true });
    expect(step(p, 'customerFile')!.patch).toEqual({ customerFile: true });
    expect(step(p, 'truthCards')!.patch).toEqual({ enabled: true });
    expect(step(p, 'discoveryV2')!.patch).toEqual({ enabled: true });
    expect(step(p, 'discoveryMedia')!.patch).toEqual({ enabled: true });
    expect(step(p, 'modules')!.patch).toEqual({ learningV3: true, episodesV3: true });
    expect(step(p, 'reflector')!.patch).toEqual({ enabled: true, briefingRunEnabled: true });
    expect(step(p, 'moveChooser')!.patch).toEqual({ enabled: true });
    expect(step(p, 'sales')!.patch).toEqual({ moduleOn: true, autoMarkWon: true });
    expect(step(p, 'salesValue')!.patch).toEqual({
      estimateMissing: true,
      askInGroup: true,
      digest: 'daily',
    });
    expect(step(p, 'dataQuality')!.patch).toEqual({
      structuringJob: true,
      resolverNightly: true,
    }); // resolverUseModel is already on by default
    expect(step(p, 'followupsV3')!.patch).toEqual({ enabled: true, winBack: true });
    // Defaults already on: no episodes / linking step, but they still run.
    expect(step(p, 'episodes')).toBeUndefined();
    expect(step(p, 'salesLinking')).toBeUndefined();
    expect(p.starts.join(' ')).toMatch(/morning list/);
    expect(p.usdPerDay).toBeGreaterThan(0);
  });

  it('sends only what differs and records before → after', () => {
    const p = buildOrgPlan(
      snap({
        settings: {
          enabledModules: { learningV3: true },
          episodes: { morningListEnabled: false },
          salesValue: { digest: 'weekly' },
        },
      }),
      ENV,
    );
    expect(step(p, 'modules')!.patch).toEqual({ episodesV3: true });
    expect(step(p, 'episodes')!.changes).toEqual([
      { key: 'morningListEnabled', before: false, after: true },
    ]);
    expect(step(p, 'salesValue')!.patch.digest).toBeUndefined(); // weekly kept
  });

  it('is empty for a workspace that is already fully on', () => {
    const first = buildOrgPlan(snap(), ENV);
    // Fold the patches into the settings the way the services store them.
    const s: Record<string, any> = {
      enabledModules: { learningV3: true, episodesV3: true, salesLedger: true },
      learningReflector: { enabled: true, briefingRunEnabled: true, enabledById: OWNER },
      moveChooser: { enabled: true, enabledById: OWNER },
      sales: { autoMarkWon: true },
      salesValue: { estimateMissing: true, askInGroup: true, digest: 'daily' },
      dataQuality: { structuringJob: true, resolverNightly: true, resolverUseModel: true },
      followupsV3: { enabled: true, winBack: true },
      ledger: { enabled: true },
      memory: { customerFile: true },
      truthCards: { enabled: true },
      discoveryV2: { enabled: true },
      discoveryMedia: { enabled: true },
    };
    expect(first.steps.length).toBeGreaterThan(0);
    expect(buildOrgPlan(snap({ settings: s }), ENV).steps).toEqual([]);
  });

  it('Meta parts only with a usable connection', () => {
    for (const m of [null, meta({ status: 'disconnected' }), meta({ hasToken: false }), meta({ adAccountId: null })]) {
      const p = buildOrgPlan(snap({ meta: m as any }), ENV);
      expect(areas(p).filter((a) => a.startsWith('meta') || a === 'pixel')).toEqual([]);
      expect(p.skips.map((x) => x.area)).toEqual(
        expect.arrayContaining(['metaEngine', 'metaCreative', 'metaAudiences', 'metaGoals', 'pixel']),
      );
    }
    const p = buildOrgPlan(snap({ meta: meta() }), ENV);
    expect(step(p, 'metaEngine')!.patch).toEqual({ mode: 'apply' });
    expect(step(p, 'metaCreative')!.patch).toEqual({
      weeklyReport: true,
      aiTextTagging: true,
      visionTagging: true,
      aiProposalCopy: true,
    });
    expect(step(p, 'metaAudiences')!.patch).toEqual({ enabled: true });
    expect(step(p, 'metaGoals')!.patch).toEqual({ refresh: true });
    // "ask" is already the default mode: only the switch changes.
    expect(step(p, 'pixel')!.patch).toEqual({ enabled: true });
    expect(step(p, 'pixel')!.changes).toEqual([{ key: 'enabled', before: false, after: true }]);
  });

  it('says the engine only proposes without a ceiling, and keeps the ceiling as it is', () => {
    const none = buildOrgPlan(snap({ meta: meta() }), ENV);
    expect(none.notes.join(' ')).toMatch(/propose-only until the owner sets a daily budget ceiling/);
    expect(none.caps.metaDailyBudgetCeiling).toBeNull();
    const withCeiling = buildOrgPlan(
      snap({ meta: meta({ metadata: { optimizer: { accountDailyBudgetCeiling: 5000 }, capi: { datasetId: '123456789012345' } } }) }),
      ENV,
    );
    expect(withCeiling.caps.metaDailyBudgetCeiling).toBe(5000);
    expect(withCeiling.starts.join(' ')).toMatch(/inside the ceiling 5000/);
  });

  it('never sends a cap, ceiling or budget key, whatever is stored', () => {
    const p = buildOrgPlan(
      snap({
        meta: meta({ metadata: { optimizer: { accountDailyBudgetCeiling: 100 }, metaEngine: { mode: 'propose' } } }),
        settings: {
          aiSettings: { dailySpendCapUsd: 3, monthlySpendCapUsd: 50 },
          truthCards: { defaultBudgetUsd: 1 },
          memory: { retentionDays: 30 },
          ledger: { retentionMonths: 12 },
          learningReflector: { regressionBudgetUsd: 4 },
          episodes: { maxEpisodesPerNight: 10 },
          dataQuality: { structuringMaxItems: 20 },
        },
      }),
      ENV,
    );
    for (const s of p.steps) for (const k of Object.keys(s.patch)) expect(FORBIDDEN_KEYS.has(k)).toBe(false);
    expect(p.caps).toEqual({
      aiDailyCredits: null,
      aiMonthlyCredits: null,
      aiDailyUsd: 3,
      aiMonthlyUsd: 50,
      metaDailyBudgetCeiling: 100,
    });
    // The reflector estimate uses the workspace's own (lower) budget.
    expect(p.cost.find((c) => c.area === 'reflector')!.usdPerDay).toBeCloseTo(4 / 7, 3);
    // A quiet workspace (below the minimum sample) has no paid run.
    const quiet = buildOrgPlan(snap({ volume: { ...volume, chatsPerDay: 0 } }), ENV);
    expect(quiet.cost.find((c) => c.area === 'reflector')!.usdPerDay).toBe(0);
  });

  it('customer file only with agent memory v2 on and memory not off', () => {
    const off = buildOrgPlan(snap({ settings: { enabledModules: { agentMemoryV2: false } } }), ENV);
    expect(step(off, 'customerFile')).toBeUndefined();
    expect(off.skips.find((s) => s.area === 'customerFile')!.reason).toMatch(/memory v2/);
    const modeOff = buildOrgPlan(snap({ settings: { memory: { mode: 'off' } } }), ENV);
    expect(step(modeOff, 'customerFile')).toBeUndefined();
  });

  it('Meta signals only where the Conversions API is connected, Page id for hashed chat matching', () => {
    const p = buildOrgPlan(snap({ meta: meta({ pageId: '987654321' }) }), ENV);
    expect(step(p, 'capiSignals')!.patch).toEqual({
      salesLedgerPurchases: true,
      personAttribution: true,
      extraIdentifiers: true,
      ctwaHashedFallback: true,
      ctwaPageId: '987654321',
    });
    const noPage = buildOrgPlan(snap({ meta: meta() }), ENV);
    expect(step(noPage, 'capiSignals')!.patch.ctwaHashedFallback).toBeUndefined();
    const noCapi = buildOrgPlan(snap({ meta: meta({ metadata: {} }) }), ENV);
    expect(step(noCapi, 'capiSignals')).toBeUndefined();
    expect(noCapi.skips.find((s) => s.area === 'capiSignals')!.reason).toMatch(/Conversions API/);
    const switchedOff = buildOrgPlan(
      snap({ meta: meta({ metadata: { capi: { datasetId: '123456789012345', enabled: false } } }) }),
      ENV,
    );
    expect(step(switchedOff, 'capiSignals')).toBeUndefined();
  });

  it('lists brain v3, the policy gate and Bot review without changing them', () => {
    const p = buildOrgPlan(snap({ settings: { chatBrainV3: { mode: 'off' } } }), ENV);
    expect(p.listed.map((l) => l.item)).toEqual(
      expect.arrayContaining(['chat brain v3', 'policy gate / negotiation / hand-over summary', 'Bot review']),
    );
    for (const st of p.steps) expect(JSON.stringify(st.patch)).not.toMatch(/chatBrainV3|maxPercent|discount/);
  });

  it('never sends a credit cap', () => {
    for (const k of ['dailySpendCapCredits', 'monthlySpendCapCredits', 'serviceDailyCapCredits'])
      expect(FORBIDDEN_KEYS.has(k)).toBe(true);
    const p = buildOrgPlan(snap({ settings: { aiSettings: { dailySpendCapCredits: 500 } } }), ENV);
    expect(p.caps.aiDailyCredits).toBe(500);
  });

  it('needs the owner for paid runs and Meta', () => {
    const p = buildOrgPlan(snap({ ownerUserId: null, meta: meta() }), ENV);
    expect(areas(p)).not.toContain('reflector');
    expect(areas(p)).not.toContain('moveChooser');
    expect(areas(p).some((a) => a.startsWith('meta') || a === 'pixel')).toBe(false);
    expect(p.skips.find((s) => s.area === 'reflector')!.reason).toMatch(/owner/);
    // Settings-only parts still go on.
    expect(areas(p)).toEqual(expect.arrayContaining(['modules', 'sales', 'dataQuality', 'followupsV3']));
  });

  it('respects the server kill switch', () => {
    const p = buildOrgPlan(snap(), { LEARNING_V3: 'false' });
    expect(step(p, 'modules')!.patch).toEqual({ episodesV3: true });
    expect(areas(p)).not.toContain('reflector');
    expect(p.skips.map((s) => s.area)).toEqual(expect.arrayContaining(['modules', 'reflector', 'moveChooser']));
  });

  it('keeps a pixel consent mode a person chose, skips the pixel with no dataset', () => {
    const chosen = buildOrgPlan(snap({ meta: meta(), pixelSettings: { consentMode: 'off' } }), ENV);
    expect(step(chosen, 'pixel')!.patch).toEqual({ enabled: true });
    const noDataset = buildOrgPlan(snap({ meta: meta({ metadata: {} }) }), ENV);
    expect(step(noDataset, 'pixel')).toBeUndefined();
    expect(noDataset.skips.find((s) => s.area === 'pixel')!.reason).toMatch(/dataset/);
  });
});

describe('undo', () => {
  it('restores exactly the touched keys and module switches', () => {
    const before = {
      enabledModules: { learningV3: false, crm: true },
      dataQuality: { structuringJob: false },
      aiSettings: { dailySpendCapUsd: 5 },
      other: 1,
    };
    const after = {
      ...before,
      enabledModules: { learningV3: true, episodesV3: true, salesLedger: true, crm: true },
      dataQuality: { structuringJob: true },
      followupsV3: { enabled: true },
      learningReflector: { enabled: true, enabledById: OWNER },
      sales: { autoMarkWon: true, enabledAt: 'x' },
    };
    expect(restoreOrgSettings(after, before)).toEqual(before);
    // A change a person made since (outside the touched keys) is kept.
    expect(restoreOrgSettings({ ...after, other: 2 }, before)).toEqual({ ...before, other: 2 });
    // No enabledModules before → none after.
    expect(restoreOrgSettings({ enabledModules: { learningV3: true } }, {})).toEqual({});
  });

  it('restores the Meta engine and audience keys only', () => {
    const before = { optimizer: { accountDailyBudgetCeiling: 10 }, capi: { a: 1 } };
    const after = { ...before, metaEngine: { mode: 'apply' }, audiences: { enabled: true } };
    expect(restoreMetaMetadata(after, before)).toEqual(before);
    const was = { metaEngine: { mode: 'propose' } };
    expect(restoreMetaMetadata({ metaEngine: { mode: 'apply' }, audiences: {} }, was)).toEqual(was);
  });

  it('puts shared objects (memory, capi) back whole, keeping what others write there', () => {
    // The memory service saves the whole object; backfilledAt is written later by the scheduler.
    const before = { ledger: { retentionMonths: 24 } };
    const after = {
      memory: { mode: 'live', surfaces: {}, customerFile: true, backfilledAt: 'later' },
      ledger: { retentionMonths: 24, enabled: true },
    };
    expect(restoreOrgSettings(after, before)).toEqual({
      memory: { backfilledAt: 'later' },
      ledger: { retentionMonths: 24 },
    });
    // Nothing written there since → exactly as before.
    expect(restoreOrgSettings({ memory: { mode: 'live', customerFile: true } }, {})).toEqual({});
    const metaBefore = { capi: { datasetId: '1', whatsappAccessToken: 'x', realtime: true } };
    const metaAfter = {
      capi: { datasetId: '2', whatsappAccessToken: 'y', realtime: true, salesLedgerPurchases: true, ctwaPageId: '9' },
    };
    // A dataset / token changed since stays; the switches go back.
    expect(restoreMetaMetadata(metaAfter, metaBefore)).toEqual({
      capi: { datasetId: '2', whatsappAccessToken: 'y', realtime: true },
    });
  });

  it('names backup tables safely', () => {
    expect(backupTableName(new Date('2026-11-25T10:00:00Z'))).toBe('org_settings_backup_enable_all_20261125');
    expect(isBackupTableName('org_settings_backup_enable_all_20261125')).toBe(true);
    expect(isBackupTableName('org_settings_backup_enable_all_20261125_2')).toBe(true);
    expect(isBackupTableName('organizations; drop table x')).toBe(false);
  });
});
