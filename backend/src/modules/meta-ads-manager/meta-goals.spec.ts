/**
 * Package M1 (aim the ads at buyers): goal rules, payloads per ad type, the migration guide and the
 * owner's money caps. Services run against the Meta 360 fake Graph API (meta360/fake-meta-graph.ts)
 * through a small adapter, with an in-memory store: nothing leaves the process.
 */
jest.mock('../ai/services/ai-core.service.js', () => ({
  AiCoreService: class {},
}));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { FakeMetaGraph } from '../../meta360/fake-meta-graph.js';
import {
  MetaAdsManagerGraph,
  type GraphMethod,
} from './meta-ads-manager.graph.js';
import {
  MetaAdChangesService,
  type AdsActor,
} from './meta-ad-changes.service.js';
import { MetaGoalsService } from './meta-goals.service.js';
import { MetaAdsOptimizerService } from './meta-ads-optimizer.service.js';
import {
  buildCampaignPlan,
  campaignIssues,
  mergeCampaignSpec,
  readCampaignSpec,
} from './meta-campaign.util.js';
import {
  budgetGuard,
  DEFAULT_BUDGET_CAPS,
  goalCatalog,
  goalCopyPayload,
  goalProposals,
  migrationRows,
  pickStage,
  resumeGuard,
  stageReadiness,
  type GoalSignals,
  type LiveGoalAdset,
  type StageStat,
} from './meta-goals.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const ORG_B = '99999999-9999-4999-8999-999999999999';
const OWNER: AdsActor = {
  userId: '22222222-2222-4222-8222-222222222222',
  role: 'owner',
  source: 'web',
};
const MANAGER: AdsActor = {
  userId: '33333333-3333-4333-8333-333333333333',
  role: 'manager',
  source: 'web',
};
const AUTO: AdsActor = { userId: null, role: 'system', source: 'auto' };
const ACT = 'act_1000001';
const PAGE = '5550001';
const DATASET = '424242424242424';

const stat = (
  stage: StageStat['stage'],
  over: Partial<StageStat> = {},
): StageStat => ({
  stage,
  cohortLeads: 500,
  reachedIn28Days: 0,
  share: 0,
  medianDays: null,
  eventsLast28Days: 0,
  sentLast28Days: 0,
  ...over,
});

/** Stone eXpert-like: ~4% reach Qualified, 1% Visit, almost nobody Purchase. */
const goodSignals = (over: Partial<GoalSignals> = {}): GoalSignals => ({
  capiEnabled: true,
  datasetId: DATASET,
  formLeadsLast28Days: 260,
  leadAdsSentLast7Days: 40,
  lastLeadAdsError: null,
  stages: [
    stat('qualified', {
      reachedIn28Days: 20,
      share: 0.04,
      medianDays: 3.5,
      eventsLast28Days: 15,
      sentLast28Days: 9,
    }),
    stat('visit', {
      reachedIn28Days: 3,
      share: 0.006,
      medianDays: 9,
      eventsLast28Days: 2,
      sentLast28Days: 0,
    }),
    stat('purchase', {
      reachedIn28Days: 1,
      share: 0.002,
      medianDays: 21,
      eventsLast28Days: 0,
      sentLast28Days: 0,
    }),
  ],
  ...over,
});

// ------------------------------------------------------------------------------- pure rules

describe('M1 readiness rules', () => {
  it('Qualified at 4% with events flowing is ready and is the recommended stage', () => {
    const pick = pickStage(goodSignals());
    expect(pick.recommended).toBe('qualified');
    expect(pick.stages.find((s) => s.stage === 'qualified')!.ready).toBe(true);
    expect(pick.why).toContain('Qualified');
  });

  it("picks the deepest stage that fits Meta's 1% to 40%", () => {
    const s = goodSignals();
    s.stages[1] = stat('visit', {
      reachedIn28Days: 40,
      share: 0.08,
      eventsLast28Days: 12,
      sentLast28Days: 5,
    });
    expect(pickStage(s).recommended).toBe('visit');
  });

  it('no dataset: blocked with a plain reason, nothing recommended', () => {
    const r = stageReadiness(
      goodSignals({ capiEnabled: false, datasetId: null }),
      'qualified',
    );
    expect(r.ready).toBe(false);
    expect(r.reasons[0]).toContain('Conversions API');
    expect(
      pickStage(goodSignals({ capiEnabled: false, datasetId: null }))
        .recommended,
    ).toBeNull();
  });

  it('no events reached Meta in 7 days: blocked, the last error is shown', () => {
    const r = stageReadiness(
      goodSignals({
        leadAdsSentLast7Days: 0,
        lastLeadAdsError: 'Invalid lead_id',
      }),
      'qualified',
    );
    expect(r.ready).toBe(false);
    expect(r.checks.find((c) => c.key === 'flowing')).toMatchObject({
      ok: false,
      level: 'block',
    });
    expect(r.reasons.join(' ')).toContain('Invalid lead_id');
  });

  it('too few stage events in 28 days blocks; a stage Meta never received blocks', () => {
    const r = stageReadiness(goodSignals(), 'visit');
    expect(r.ready).toBe(false);
    expect(r.checks.filter((c) => !c.ok).map((c) => c.key)).toEqual(
      expect.arrayContaining(['stageEvents', 'stageSent', 'share']),
    );
  });

  it('share outside 1%–40% and fewer than 200 leads a month only warn; the picker skips such a stage', () => {
    const s = goodSignals({ formLeadsLast28Days: 120 });
    s.stages[0] = stat('qualified', {
      share: 0.55,
      eventsLast28Days: 60,
      sentLast28Days: 50,
    });
    const r = stageReadiness(s, 'qualified');
    expect(r.ready).toBe(true);
    expect(r.checks.filter((c) => !c.ok).map((c) => [c.key, c.level])).toEqual([
      ['formLeads', 'warn'],
      ['share', 'warn'],
    ]);
    expect(pickStage(s).recommended).toBeNull();
  });

  it('a stage mostly reached at the form fill (automatic stage rule) warns, but does not block', () => {
    const s = goodSignals();
    s.stages[0] = {
      ...s.stages[0],
      reachedIn28Days: 295,
      reachedWithinHour: 257,
      share: 0.32,
    };
    const r = stageReadiness(s, 'qualified');
    expect(r.ready).toBe(true);
    expect(r.checks.find((c) => c.key === 'instant')).toMatchObject({
      ok: false,
      level: 'warn',
    });
    expect(r.reasons.at(-1)).toContain('automatic stage rule');
  });

  it('chat ads: no documented quality goal, a clear note and the doc it rests on', () => {
    for (const objective of [
      'whatsapp',
      'messenger',
      'instagram_dm',
    ] as const) {
      const g = goalCatalog().find((x) => x.objective === objective)!;
      expect(g.qualityAvailable).toBe(false);
      expect(g.goals.map((x) => x.optimizationGoal)).toEqual(['CONVERSATIONS']);
      expect(g.note).toMatch(/Conversations goal/);
      expect(g.docs.length).toBeGreaterThan(0);
    }
    expect(
      goalCatalog()
        .find((x) => x.objective === 'instant_form')!
        .goals.map((x) => x.optimizationGoal),
    ).toEqual(['QUALITY_LEAD', 'LEAD_GENERATION']);
  });
});

describe('M1 goal payloads per ad type', () => {
  const base = {
    pageId: '1234567890',
    whatsappNumber: '9829012345',
    formId: '777777777',
    instagramUserId: '888888888',
    catalogId: '666666666',
    productSetId: '555555555',
    dailyBudget: 800,
    creative: {
      mediaType: 'image',
      mediaUrl: 'https://media.example.com/1.jpg',
      primaryText: 'Marble.',
      headline: 'Marble',
      link: 'https://shop.example.com',
    },
  };
  const plan = (patch: Record<string, unknown>) =>
    buildCampaignPlan(mergeCampaignSpec(null, { ...base, ...patch }), {
      name: 'X',
      currency: 'INR',
      audiences: {},
      datasetId: DATASET,
    });

  it('instant form, Quality leads: QUALITY_LEAD with the Page and the dataset as pixel_id', () => {
    expect(
      plan({
        objective: 'instant_form',
        leadGoal: 'quality',
        conversionStage: 'visit',
      }).adset,
    ).toMatchObject({
      optimization_goal: 'QUALITY_LEAD',
      destination_type: 'ON_AD',
      promoted_object: { page_id: '1234567890', pixel_id: DATASET },
    });
  });

  it('instant form, Most leads: exactly as before (no dataset, LEAD_GENERATION)', () => {
    const p = plan({ objective: 'instant_form', leadGoal: 'volume' });
    expect(p.adset.optimization_goal).toBe('LEAD_GENERATION');
    expect(p.adset.promoted_object).toEqual({ page_id: '1234567890' });
  });

  it.each([
    ['whatsapp', 'CONVERSATIONS', 'WHATSAPP'],
    ['messenger', 'CONVERSATIONS', 'MESSENGER'],
    ['instagram_dm', 'CONVERSATIONS', 'INSTAGRAM_DIRECT'],
  ])(
    '%s keeps %s (a chosen stage changes nothing)',
    (objective, goal, dest) => {
      const a = plan({ objective });
      const b = plan({
        objective,
        leadGoal: 'quality',
        conversionStage: 'purchase',
      });
      expect(a.adset).toMatchObject({
        optimization_goal: goal,
        destination_type: dest,
      });
      expect(b.adset).toEqual(a.adset);
      expect(a.adset.promoted_object).not.toHaveProperty('pixel_id');
    },
  );

  it('a draft saved before M1 (no stage) reads with Qualified and builds the same plan', () => {
    const old = { ...base, objective: 'whatsapp' };
    const spec = readCampaignSpec(old);
    expect(spec.conversionStage).toBe('qualified');
    expect(
      buildCampaignPlan(spec, { name: 'X', currency: 'INR', audiences: {} })
        .adset,
    ).toEqual(
      buildCampaignPlan(mergeCampaignSpec(null, old), {
        name: 'X',
        currency: 'INR',
        audiences: {},
      }).adset,
    );
  });

  it('issues: without readiness the old CAPI check holds; with readiness a blocked stage blocks with its reason', () => {
    const spec = mergeCampaignSpec(null, {
      ...base,
      objective: 'instant_form',
      leadGoal: 'quality',
    });
    expect(
      campaignIssues(spec, { audiences: {}, capiReady: true }).find(
        (i) => i.field === 'leadGoal',
      ),
    ).toBeUndefined();
    expect(
      campaignIssues(spec, { audiences: {}, capiReady: false }).find(
        (i) => i.field === 'leadGoal',
      ),
    ).toBeDefined();
    const blocked = stageReadiness(
      goodSignals({ leadAdsSentLast7Days: 0 }),
      'qualified',
    );
    const issue = campaignIssues(spec, {
      audiences: {},
      capiReady: true,
      quality: blocked,
    }).find((i) => i.field === 'leadGoal');
    expect(issue?.message).toContain('not ready');
  });

  it('goal copy of a running form ad set: new PAUSED ad set, same campaign, targeting and budget', () => {
    const p = goalCopyPayload(
      {
        name: 'Form set',
        campaign_id: '120',
        targeting: { age_min: 25 },
        daily_budget: '50000',
        billing_event: 'IMPRESSIONS',
        promoted_object: { page_id: PAGE },
      },
      DATASET,
    );
    expect(p).toEqual({
      name: 'Form set · Conversion leads',
      campaign_id: '120',
      status: 'PAUSED',
      billing_event: 'IMPRESSIONS',
      optimization_goal: 'QUALITY_LEAD',
      destination_type: 'ON_AD',
      promoted_object: { page_id: PAGE, pixel_id: DATASET },
      targeting: { age_min: 25 },
      daily_budget: 50000,
    });
  });
});

describe('M1 migration guide', () => {
  const live = (over: Partial<LiveGoalAdset>): LiveGoalAdset => ({
    id: '700001',
    name: 'Set',
    campaignId: '120',
    campaignName: 'Campaign',
    campaignObjective: 'OUTCOME_LEADS',
    effectiveStatus: 'ACTIVE',
    optimizationGoal: 'LEAD_GENERATION',
    destinationType: 'ON_AD',
    promotedObject: { page_id: PAGE },
    ...over,
  });

  it('form → move, chat → not available, already → already, paused → not listed', () => {
    const rows = migrationRows(
      [
        live({ id: '1' }),
        live({
          id: '2',
          optimizationGoal: 'CONVERSATIONS',
          destinationType: 'WHATSAPP',
        }),
        live({
          id: '3',
          optimizationGoal: 'QUALITY_LEAD',
          promotedObject: { page_id: PAGE, pixel_id: DATASET },
        }),
        live({ id: '4', effectiveStatus: 'PAUSED' }),
        live({
          id: '5',
          optimizationGoal: 'CONVERSATIONS',
          destinationType: 'INSTAGRAM_DIRECT',
        }),
      ],
      pickStage(goodSignals()),
      DATASET,
    );
    expect(rows.map((r) => [r.adsetId, r.verdict])).toEqual([
      ['1', 'move'],
      ['2', 'not_available'],
      ['3', 'already'],
      ['5', 'not_available'],
    ]);
    const props = goalProposals(rows, pickStage(goodSignals()));
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({
      kind: 'switch_goal',
      objectId: '1',
      proposed: { optimizationGoal: 'QUALITY_LEAD', stage: 'qualified' },
    });
  });

  it('nothing is proposed while no stage is ready', () => {
    const pick = pickStage(
      goodSignals({ capiEnabled: false, datasetId: null }),
    );
    const rows = migrationRows([live({})], pick, null);
    expect(rows[0].verdict).toBe('not_ready');
    expect(goalProposals(rows, pick)).toEqual([]);
  });
});

describe('M1 owner money caps', () => {
  const caps = { ...DEFAULT_BUDGET_CAPS, accountDailyBudgetCeiling: 10000 };
  const g = (over: Partial<Parameters<typeof budgetGuard>[0]> = {}) =>
    budgetGuard({
      caps,
      before: 1000,
      next: 1200,
      automated: true,
      totalActiveDaily: 5000,
      objectActive: true,
      changesToday: 0,
      currency: 'INR',
      ...over,
    });

  it('no increase without a ceiling, for anyone', () => {
    expect(g({ caps: DEFAULT_BUDGET_CAPS })).toContain('ceiling');
    expect(g({ caps: DEFAULT_BUDGET_CAPS, automated: false })).toContain(
      'ceiling',
    );
    expect(g({ caps: DEFAULT_BUDGET_CAPS, next: 800 })).toBeNull();
  });
  it('total above the ceiling is refused', () => {
    expect(g({ totalActiveDaily: 9900 })).toContain('above your ceiling');
    expect(g({ totalActiveDaily: 9800 })).toBeNull();
  });
  it('proposed / automatic changes: at most 20% and once a day; a person on the web is not step-capped', () => {
    expect(g({ next: 1300 })).toContain('step limit');
    expect(g({ next: 700 })).toContain('step limit');
    expect(g({ changesToday: 1 })).toContain('as many');
    expect(g({ next: 1300, automated: false })).toBeNull();
  });
  it('resume: refused above the ceiling; automatic starts need a ceiling', () => {
    expect(
      resumeGuard({
        caps,
        dailyBudget: 6000,
        totalActiveDaily: 5000,
        automated: false,
        currency: 'INR',
      }),
    ).toContain('above your ceiling');
    expect(
      resumeGuard({
        caps: DEFAULT_BUDGET_CAPS,
        dailyBudget: 600,
        totalActiveDaily: 5000,
        automated: true,
        currency: 'INR',
      }),
    ).toContain('ceiling');
    expect(
      resumeGuard({
        caps: DEFAULT_BUDGET_CAPS,
        dailyBudget: 600,
        totalActiveDaily: 5000,
        automated: false,
        currency: 'INR',
      }),
    ).toBeNull();
  });
});

// ------------------------------------------------------------------------------- services + fake Graph

/** The ads manager's Graph door, answered by the Meta 360 fake (DELETE goes as POST ?method=delete). */
class Meta360Graph extends MetaAdsManagerGraph {
  constructor(private readonly fake: FakeMetaGraph) {
    super();
  }
  override async call(
    method: GraphMethod,
    path: string,
    token: string,
    params: Record<string, unknown> = {},
  ): Promise<any> {
    const url = `https://graph.facebook.com/v23.0/${path.replace(/^\//, '')}`;
    const p = {
      ...params,
      access_token: token,
      ...(method === 'DELETE' ? { method: 'delete' } : {}),
    };
    const res: any = await firstValueFrom(
      method === 'GET'
        ? this.fake.http.get(url, { params: p })
        : this.fake.http.post(url, null, { params: p }),
    ).catch((e: any) => {
      throw new BadRequestException(
        e?.response?.data?.error?.message ?? e?.message ?? 'Meta error',
      );
    });
    return res.data;
  }
}

/** In-memory store, every row carries its org; every read filters by it. */
class MemStore {
  metadata: Record<string, Record<string, any>> = {
    [ORG]: {
      adAccountCurrency: 'INR',
      capi: { enabled: true, datasetId: DATASET },
      optimizer: { accountDailyBudgetCeiling: 20000 },
    },
    [ORG_B]: {
      adAccountCurrency: 'INR',
      capi: { enabled: true, datasetId: '111111111111111' },
    },
  };
  signals: Record<string, GoalSignals> = {
    [ORG]: goodSignals(),
    [ORG_B]: goodSignals(),
  };
  recs = new Map<string, any>();
  changes = new Map<string, any>();
  private n = 0;
  private id() {
    this.n += 1;
    return `aaaaaaaa-aaaa-4aaa-8aaa-${String(this.n).padStart(12, '0')}`;
  }
  async connectionRow(org: string) {
    return {
      adAccountId: org === ORG ? ACT : 'act_2000002',
      pageId: PAGE,
      metadata: this.metadata[org] ?? {},
    };
  }
  async saveMetaKey(org: string, key: string, value: unknown) {
    this.metadata[org] = { ...this.metadata[org], [key]: value };
  }
  async orgInfo() {
    return { name: 'Stone eXpert', timezone: 'Asia/Kolkata' };
  }
  async ownerAdminIds() {
    return [OWNER.userId!];
  }
  async goalSignals(org: string) {
    return this.signals[org];
  }
  async saveRecommendations(
    org: string,
    day: string,
    drafts: any[],
    kinds: string[] = ['pause', 'raise_budget', 'refresh_creative'],
  ) {
    for (const r of this.recs.values())
      if (
        r.organizationId === org &&
        r.status === 'open' &&
        kinds.includes(r.kind)
      )
        r.status = 'expired';
    for (const d of drafts) {
      const id = this.id();
      this.recs.set(id, {
        id,
        organizationId: org,
        day,
        status: 'open',
        auto: false,
        appliedChangeId: null,
        appliedAt: null,
        error: null,
        ...d,
      });
    }
  }
  async listRecommendations(
    org: string,
    status?: string,
    kinds: string[] = ['pause', 'raise_budget', 'refresh_creative'],
  ) {
    return [...this.recs.values()].filter(
      (r) =>
        r.organizationId === org &&
        kinds.includes(r.kind) &&
        (status ? r.status === status : r.status !== 'expired'),
    );
  }
  async getRecommendation(org: string, id: string) {
    const r = this.recs.get(id);
    return r && r.organizationId === org ? r : null;
  }
  async updateRecommendation(org: string, id: string, patch: any) {
    const r = this.recs.get(id);
    if (r && r.organizationId === org) Object.assign(r, patch);
  }
  async insertChange(v: any) {
    const row = { id: this.id(), undoneAt: null, createdAt: new Date(), ...v };
    this.changes.set(row.id, row);
    return row;
  }
  async getChange(org: string, id: string) {
    const c = this.changes.get(id);
    return c && c.organizationId === org ? c : null;
  }
  async listChanges(org: string) {
    return [...this.changes.values()].filter((c) => c.organizationId === org);
  }
  async markChangeUndone(_org: string, id: string, userId: string | null) {
    Object.assign(this.changes.get(id), {
      undoneAt: new Date(),
      undoneBy: userId,
    });
  }
  async budgetChangesSince(org: string, objectId: string, since: Date) {
    return [...this.changes.values()].filter(
      (c) =>
        c.organizationId === org &&
        c.objectId === objectId &&
        c.action === 'set_budget' &&
        !c.undoneAt &&
        c.createdAt >= since,
    ).length;
  }
}

function setup() {
  const fake = new FakeMetaGraph();
  const graph = new Meta360Graph(fake);
  const store = new MemStore();
  const tokens = {
    get: jest.fn(async () => ({ token: 'ads-token', source: 'unified' })),
    unified: jest.fn(async () => null),
  };
  const changes = new MetaAdChangesService(store as any, graph, tokens as any);
  const goals = new MetaGoalsService(store as any, graph, changes);
  const dashboard = {
    getDashboard: jest.fn(async () => ({
      summary: { spend: 0, leads: 0, funnel: { qualified: 0 } },
      byCampaign: [],
      byAdset: [],
      byAd: [],
    })),
  };
  const optimizer = new MetaAdsOptimizerService(
    store as any,
    graph,
    changes,
    dashboard as any,
    { setIfNotExists: jest.fn(async () => true) } as any,
    { createNotification: jest.fn(async () => undefined) } as any,
  );
  const deleted: string[] = [];
  const objects: Record<string, any> = {
    '700001': {
      account_id: '1000001',
      name: 'Marble form set',
      campaign_id: '120000',
      status: 'ACTIVE',
      effective_status: 'ACTIVE',
      targeting: { geo_locations: { countries: ['IN'] } },
      billing_event: 'IMPRESSIONS',
      daily_budget: 100000,
      optimization_goal: 'LEAD_GENERATION',
      destination_type: 'ON_AD',
      promoted_object: { page_id: PAGE },
    },
  };
  let seq = 0;
  fake.on('GET', `/${ACT}/adsets`, (c: any) => ({
    data: [
      {
        id: '700001',
        name: 'Marble form set',
        campaign_id: '120000',
        effective_status: 'ACTIVE',
        optimization_goal: 'LEAD_GENERATION',
        destination_type: 'ON_AD',
        promoted_object: { page_id: PAGE },
        daily_budget: 100000,
        campaign: { name: 'Forms', objective: 'OUTCOME_LEADS' },
      },
      {
        id: '700002',
        name: 'WhatsApp set',
        campaign_id: '120001',
        effective_status: 'ACTIVE',
        optimization_goal: 'CONVERSATIONS',
        destination_type: 'WHATSAPP',
        promoted_object: { page_id: PAGE },
        daily_budget: 50000,
        campaign: { name: 'Chats', objective: 'OUTCOME_LEADS' },
      },
    ].filter(() => c.params.access_token === 'ads-token'),
  }));
  fake.on('GET', `/${ACT}/campaigns`, { data: [] });
  fake.on('GET', `/${ACT}/ads`, { data: [] });
  fake.on('GET', `/${ACT}/insights`, { data: [] });
  // Org B's own ad account: running ad sets of its own, none of org A's.
  fake.on('GET', '/act_2000002/adsets', { data: [] });
  fake.on('GET', '/700001', () => objects['700001']);
  fake.on('GET', '/700001/ads', {
    data: [
      {
        id: '800001',
        name: 'Ad A',
        creative: { id: '900001' },
        effective_status: 'ACTIVE',
      },
      {
        id: '800002',
        name: 'Ad B',
        creative: { id: '900002' },
        effective_status: 'PAUSED',
      },
    ],
  });
  fake.on('POST', `/${ACT}/adsets`, (c: any) => {
    const id = String(710000 + ++seq);
    objects[id] = {
      account_id: '1000001',
      name: c.params.name,
      status: c.params.status,
      daily_budget: c.params.daily_budget,
    };
    fake.on('GET', `/${id}`, () => objects[id]);
    fake.on('POST', `/${id}`, (d: any) => {
      if (d.params.method === 'delete') deleted.push(id);
      else Object.assign(objects[id], d.params);
      return { success: true };
    });
    return { id };
  });
  fake.on('POST', `/${ACT}/ads`, () => ({ id: String(810000 + ++seq) }));
  fake.on('POST', '/700001', (c: any) => {
    Object.assign(objects['700001'], c.params);
    return { success: true };
  });
  const writes = () => fake.calls.filter((c) => c.method === 'POST');
  return {
    fake,
    graph,
    store,
    changes,
    goals,
    optimizer,
    objects,
    deleted,
    writes,
  };
}

describe('MetaGoalsService (fake Graph API)', () => {
  it('readiness: stage picker with share and median days, recommended stage, chat notes', async () => {
    const { goals } = setup();
    const r = await goals.readiness(ORG);
    expect(r.recommendedStage).toBe('qualified');
    expect(r.stages.find((s) => s.stage === 'qualified')!.stat).toMatchObject({
      share: 0.04,
      medianDays: 3.5,
    });
    expect(
      r.catalog.find((c) => c.objective === 'whatsapp')!.qualityAvailable,
    ).toBe(false);
  });

  it('migration guide is read-only on Meta; refresh saves proposals that never auto-apply', async () => {
    const { goals, optimizer, store, writes } = setup();
    const view = await goals.migration(ORG);
    expect(view.rows.map((r) => [r.adsetId, r.verdict])).toEqual([
      ['700001', 'move'],
      ['700002', 'not_available'],
    ]);
    expect(view.proposals).toEqual([]);
    const refreshed = await goals.migration(ORG, { refresh: true });
    expect(refreshed.proposals).toHaveLength(1);
    expect(writes()).toEqual([]);
    // The optimiser's own daily run (auto-apply on) never applies or expires a goal proposal.
    store.metadata[ORG].optimizer = {
      autoApply: true,
      enabled: true,
      accountDailyBudgetCeiling: 20000,
    };
    await optimizer.runDaily(ORG);
    expect(writes()).toEqual([]);
    expect(store.recs.get(refreshed.proposals[0].id).status).toBe('open');
    await expect(
      optimizer.apply(ORG, AUTO, refreshed.proposals[0].id),
    ).rejects.toThrow('goal proposal');
    await expect(
      goals.applyProposal(ORG, AUTO, refreshed.proposals[0].id),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('apply: a PAUSED copy with QUALITY_LEAD + dataset and the same ads, logged; undo deletes the copy', async () => {
    const { goals, changes, store, fake, deleted, objects } = setup();
    const { proposals } = await goals.migration(ORG, { refresh: true });
    await expect(
      goals.applyProposal(ORG, MANAGER, proposals[0].id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const out = await goals.applyProposal(ORG, OWNER, proposals[0].id);
    expect(out).toMatchObject({
      applied: true,
      adsCopied: 2,
      stage: 'qualified',
      startsPaused: true,
    });
    const adsetPost = fake.calls.find(
      (c) => c.method === 'POST' && c.path === `/${ACT}/adsets`,
    )!;
    expect(adsetPost.params).toMatchObject({
      status: 'PAUSED',
      campaign_id: '120000',
      optimization_goal: 'QUALITY_LEAD',
      promoted_object: { page_id: PAGE, pixel_id: DATASET },
      daily_budget: 100000,
    });
    const adPosts = fake.calls.filter(
      (c) => c.method === 'POST' && c.path === `/${ACT}/ads`,
    );
    expect(
      adPosts.map((c) => [c.params.status, c.params.creative.creative_id]),
    ).toEqual([
      ['PAUSED', '900001'],
      ['PAUSED', '900002'],
    ]);
    // The running ad set was not touched; nothing was switched on.
    expect(
      fake.calls.some((c) => c.method === 'POST' && c.path === '/700001'),
    ).toBe(false);
    expect(fake.calls.some((c) => c.params.status === 'ACTIVE')).toBe(false);
    expect(objects['700001'].optimization_goal).toBe('LEAD_GENERATION');
    const change = store.changes.get(out.changeId);
    expect(change).toMatchObject({
      action: 'goal_copy',
      objectId: '700001',
      after: { adsetId: out.copyAdsetId, optimizationGoal: 'QUALITY_LEAD' },
    });
    await expect(
      goals.applyProposal(ORG, OWNER, proposals[0].id),
    ).rejects.toThrow('no longer open');
    await changes.undo(ORG, OWNER, change.id);
    expect(deleted).toEqual([out.copyAdsetId]);
  });

  it('apply is refused when the data stopped supporting it', async () => {
    const { goals, store } = setup();
    const { proposals } = await goals.migration(ORG, { refresh: true });
    store.signals[ORG] = goodSignals({ leadAdsSentLast7Days: 0 });
    await expect(
      goals.applyProposal(ORG, OWNER, proposals[0].id),
    ).rejects.toThrow('not ready');
  });

  it('tenant isolation: another org cannot see, apply or dismiss the proposal', async () => {
    const { goals } = setup();
    const { proposals } = await goals.migration(ORG, { refresh: true });
    await expect(
      goals.applyProposal(ORG_B, OWNER, proposals[0].id),
    ).rejects.toThrow('not found');
    await expect(
      goals.dismissProposal(ORG_B, OWNER, proposals[0].id),
    ).rejects.toThrow('not found');
    const b = await goals.migration(ORG_B);
    expect(b.proposals).toEqual([]);
  });

  it('caps on the live change path: no ceiling = no raise; AI client limited to 20% and once a day', async () => {
    const { changes, store } = setup();
    delete store.metadata[ORG].optimizer;
    await expect(
      changes.setDailyBudget(ORG, OWNER, {
        level: 'adset',
        objectId: '700001',
        dailyBudget: 1100,
      }),
    ).rejects.toThrow('ceiling');
    store.metadata[ORG].optimizer = { accountDailyBudgetCeiling: 20000 };
    const MCP: AdsActor = { ...OWNER, source: 'mcp' };
    await expect(
      changes.setDailyBudget(ORG, MCP, {
        level: 'adset',
        objectId: '700001',
        dailyBudget: 1500,
      }),
    ).rejects.toThrow('step limit');
    await changes.setDailyBudget(ORG, MCP, {
      level: 'adset',
      objectId: '700001',
      dailyBudget: 1200,
    });
    await expect(
      changes.setDailyBudget(ORG, MCP, {
        level: 'adset',
        objectId: '700001',
        dailyBudget: 1100,
      }),
    ).rejects.toThrow('as many');
    // Running per Meta: 1,000 + 500 (this ad set at 1,200 now): 19,800 takes the total to 20,100.
    await expect(
      changes.setDailyBudget(ORG, OWNER, {
        level: 'adset',
        objectId: '700001',
        dailyBudget: 19800,
      }),
    ).rejects.toThrow('above your ceiling');
  });
});
