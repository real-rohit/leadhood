/**
 * Ads manager services against a recorded fake of the Graph API and an in-memory store: no network,
 * no database. Covers the rules that protect the ad account's money.
 */
jest.mock('../ai/services/ai-core.service.js', () => ({ AiCoreService: class {} }));

import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { MetaAdChangesService, type AdsActor } from './meta-ad-changes.service.js';
import { MetaCampaignBuilderService, META_AD_COPY_OP } from './meta-campaign-builder.service.js';
import { MetaAdsOptimizerService } from './meta-ads-optimizer.service.js';
import { MetaGoalsService } from './meta-goals.service.js';
import { mergeCampaignSpec } from './meta-campaign.util.js';
import { DEFAULT_OPTIMIZER_SETTINGS, type RecommendationDraft } from './meta-optimizer.util.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const OWNER: AdsActor = { userId: '22222222-2222-4222-8222-222222222222', role: 'owner', source: 'web' };
const MANAGER: AdsActor = { userId: '33333333-3333-4333-8333-333333333333', role: 'manager', source: 'web' };
const ACT = 'act_1000001';

type Call = { method: string; path: string; params: Record<string, any> };

/** Answers like the Marketing API and remembers every call. */
class FakeGraph {
  calls: Call[] = [];
  failOn: string | null = null;
  objects: Record<string, Record<string, any>> = {};
  lists: Record<string, any[]> = {};
  private seq = 100;

  async call(method: string, path: string, _token: string, params: Record<string, any> = {}): Promise<any> {
    this.calls.push({ method, path, params });
    if (this.failOn && method === 'POST' && path.endsWith(this.failOn)) throw new BadRequestException('Meta says no');
    if (method === 'GET') {
      if (path === ACT) return { name: 'Stone account', currency: 'INR', account_status: 1 };
      if (path.endsWith('/generatepreviews') || path.endsWith('/previews')) return { data: [{ body: '<iframe src="https://meta/preview"></iframe>' }] };
      if (this.lists[path]) return { data: this.lists[path] };
      return { account_id: ACT.replace('act_', ''), name: `Object ${path}`, ...(this.objects[path] ?? {}) };
    }
    if (method === 'POST') {
      const edge = path.split('/')[1];
      if (edge && path.startsWith(ACT)) {
        const id = `${edge}_${++this.seq}`.replace(/\D/g, '') || String(++this.seq);
        const madeId = String(900000 + this.seq);
        this.objects[madeId] = { status: params.status ?? 'PAUSED', daily_budget: params.daily_budget };
        return { id: madeId, _edge: id };
      }
      this.objects[path] = { ...(this.objects[path] ?? {}), ...params };
      return { success: true };
    }
    return { success: true };
  }

  async list(path: string, token: string, params: Record<string, any> = {}) {
    return (await this.call('GET', path, token, params)).data ?? [];
  }

  posts(suffix: string) {
    return this.calls.filter((c) => c.method === 'POST' && c.path.endsWith(suffix));
  }
}

class FakeStore {
  metadata: Record<string, any> = { adAccountCurrency: 'INR', audiences: { enabled: true }, audienceState: { seedId: '111', seedSent: 300, exclusionId: '333', exclusionSent: 900 } };
  drafts = new Map<string, any>();
  recs = new Map<string, any>();
  changes = new Map<string, any>();
  private n = 0;
  private id() {
    this.n += 1;
    return `aaaaaaaa-aaaa-4aaa-8aaa-${String(this.n).padStart(12, '0')}`;
  }

  async connectionRow() {
    return { adAccountId: ACT, pageId: '5550001', metadata: this.metadata };
  }
  async saveMetaKey(_org: string, key: string, value: unknown) {
    this.metadata = { ...this.metadata, [key]: value };
  }
  async orgInfo() {
    return { name: 'Stone eXpert', timezone: 'Asia/Kolkata' };
  }
  async ownerAdminIds() {
    return [OWNER.userId!];
  }
  async whatsappNumbers() {
    return [{ id: 'w1', name: 'Sales', phoneNumber: '+91 98290 12345', provider: 'meta_cloud' }];
  }
  async creativeSubject() {
    return { name: 'Statuario', description: 'White marble', price: null };
  }
  async insertDraft(v: any) {
    const row = { id: this.id(), status: 'draft', metaCampaignId: null, metaAdsetId: null, metaCreativeId: null, metaAdId: null, error: null, publishedAt: null, createdAt: new Date(), updatedAt: new Date(), ...v };
    this.drafts.set(row.id, row);
    return row;
  }
  async getDraft(_org: string, id: string) {
    return this.drafts.get(id) ?? null;
  }
  async listDrafts() {
    return [...this.drafts.values()];
  }
  async updateDraft(_org: string, id: string, patch: any) {
    const row = { ...this.drafts.get(id), ...patch };
    this.drafts.set(id, row);
    return row;
  }
  async saveRecommendations(organizationId: string, day: string, drafts: RecommendationDraft[]) {
    for (const r of this.recs.values()) if (r.status === 'open') r.status = 'expired';
    for (const d of drafts) {
      const id = this.id();
      this.recs.set(id, { id, organizationId, day, status: 'open', auto: false, appliedChangeId: null, appliedAt: null, error: null, ...d });
    }
  }
  async listRecommendations(_org: string, status?: string) {
    return [...this.recs.values()].filter((r) => (status ? r.status === status : r.status !== 'expired'));
  }
  async getRecommendation(_org: string, id: string) {
    return this.recs.get(id) ?? null;
  }
  async updateRecommendation(_org: string, id: string, patch: any) {
    Object.assign(this.recs.get(id), patch);
  }
  async insertChange(v: any) {
    const row = { id: this.id(), undoneAt: null, createdAt: new Date(), ...v };
    this.changes.set(row.id, row);
    return row;
  }
  async getChange(_org: string, id: string) {
    return this.changes.get(id) ?? null;
  }
  async listChanges() {
    return [...this.changes.values()];
  }
  async markChangeUndone(_org: string, id: string, userId: string | null) {
    Object.assign(this.changes.get(id), { undoneAt: new Date(), undoneBy: userId });
  }
  async budgetChangesSince(_org: string, objectId: string, since: Date) {
    return [...this.changes.values()].filter((c) => c.objectId === objectId && c.action === 'set_budget' && !c.undoneAt && c.createdAt >= since).length;
  }
  /** M1 readiness input; tests set it (null = no form leads at all). */
  signals: any = null;
  async goalSignals() {
    return (
      this.signals ?? {
        capiEnabled: false,
        datasetId: null,
        formLeadsLast28Days: 0,
        leadAdsSentLast7Days: 0,
        lastLeadAdsError: null,
        stages: [],
      }
    );
  }
}

const emptyRevenue: { orders: number; revenue: number; roas: number | null } = { orders: 0, revenue: 0, roas: null };
const dashRow = (objectId: string, spend: number, leads: number, qualified: number, revenue = emptyRevenue) => ({
  objectId,
  objectName: `Name ${objectId}`,
  spend,
  leads,
  cpl: leads ? spend / leads : null,
  funnel: { qualified, costPerQualified: qualified ? spend / qualified : null, won: 0 },
  revenue,
});

function setup() {
  const graph = new FakeGraph();
  const store = new FakeStore();
  const tokens = {
    get: jest.fn(async (_org: string, purpose: unknown) => (purpose === 'ads' ? { token: 'ads-token', source: 'unified' } : { token: 'page-token', source: 'unified_page' })),
    unified: jest.fn(async () => null),
  };
  const dashboard = {
    getDashboard: jest.fn(async () => ({
      summary: { spend: 10000, leads: 50, funnel: { qualified: 10 } },
      byCampaign: [],
      byAdset: [dashRow('700200', 5000, 20, 6, { orders: 2, revenue: 20000, roas: 4 })],
      byAd: [dashRow('700100', 900, 0, 0)],
    })),
  };
  const ai = { generateStructured: jest.fn(async () => ({ variants: [{ primaryText: 'Fresh lot of Statuario.', headline: 'Statuario marble', description: 'Message us' }] })) };
  const redis = { setIfNotExists: jest.fn(async () => true) };
  const notifications = { createNotification: jest.fn(async () => undefined) };
  const changes = new MetaAdChangesService(store as any, graph as any, tokens as any);
  const goals = new MetaGoalsService(store as any, graph as any, changes);
  const builder = new MetaCampaignBuilderService(store as any, graph as any, changes, tokens as any, dashboard as any, ai as any, goals);
  builder.videoPollMs = 0;
  const optimizer = new MetaAdsOptimizerService(store as any, graph as any, changes, dashboard as any, redis as any, notifications as any);
  return { graph, store, tokens, dashboard, ai, notifications, changes, builder, optimizer, goals };
}

const readySpec = (patch: Record<string, unknown> = {}) =>
  mergeCampaignSpec(
    mergeCampaignSpec(null, {
      objective: 'whatsapp',
      pageId: '5550001',
      whatsappNumber: '9829012345',
      dailyBudget: 800,
      creative: { mediaType: 'image', mediaUrl: 'https://media.example.com/1.jpg', primaryText: 'Italian marble.', headline: 'Marble' },
    }),
    patch,
  );

describe('MetaCampaignBuilderService', () => {
  it('a draft is saved in Leadhood only: no write reaches Meta', async () => {
    const { builder, graph } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Diwali', spec: readySpec() });
    expect(draft).toMatchObject({ status: 'draft', ready: true, objective: 'whatsapp', currency: 'INR' });
    expect(graph.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('fills the Page and the WhatsApp number from the connection when the draft leaves them out', async () => {
    const { builder } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Bare', spec: { dailyBudget: 600 } });
    expect(draft.spec).toMatchObject({ pageId: '5550001', whatsappNumber: '919829012345', dailyBudget: 600 });
    expect(draft.ready).toBe(false);
    expect(draft.issues.map((i) => i.field)).toEqual(expect.arrayContaining(['creative.mediaUrl', 'creative.primaryText']));
  });

  it('publish without activate: campaign, ad set, creative and ad are created PAUSED and stay paused', async () => {
    const { builder, graph, store } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Diwali', spec: readySpec() });
    const out = await builder.publish(ORG, OWNER, draft.id, { activate: false });
    expect(out).toMatchObject({ status: 'created', published: false });
    const made = graph.calls.filter((c) => c.method === 'POST').map((c) => c.path.replace(`${ACT}/`, ''));
    expect(made).toEqual(['campaigns', 'adsets', 'adcreatives', 'ads']);
    expect(graph.posts('/campaigns')[0].params).toMatchObject({ status: 'PAUSED', daily_budget: 80000, objective: 'OUTCOME_LEADS' });
    expect(graph.posts('/adsets')[0].params).toMatchObject({ status: 'PAUSED', destination_type: 'WHATSAPP' });
    expect(graph.posts('/adsets')[0].params.targeting.excluded_custom_audiences).toEqual([{ id: '333' }]);
    expect(graph.posts('/ads')[0].params.status).toBe('PAUSED');
    expect(graph.calls.some((c) => c.params.status === 'ACTIVE')).toBe(false);
    expect(store.changes.size).toBe(0);
    expect(out.meta.adsManagerUrl).toContain('act=1000001');
  });

  it('publish with activate: switched on after creation and logged so it can be undone', async () => {
    const { builder, graph, store, changes } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Diwali', spec: readySpec() });
    const out = await builder.publish(ORG, OWNER, draft.id, { activate: true });
    expect(out).toMatchObject({ status: 'published', published: true });
    const activations = graph.calls.filter((c) => c.method === 'POST' && c.params.status === 'ACTIVE').map((c) => c.path);
    // Ad and ad set first, the campaign last.
    expect(activations).toEqual([out.meta.adId, out.meta.adsetId, out.meta.campaignId]);
    const [change] = [...store.changes.values()];
    expect(change).toMatchObject({ action: 'publish', level: 'campaign', objectId: out.meta.campaignId, before: { status: 'PAUSED' }, after: { status: 'ACTIVE' } });

    await changes.undo(ORG, OWNER, change.id);
    expect(graph.calls.at(-1)).toMatchObject({ method: 'POST', path: out.meta.campaignId, params: { status: 'PAUSED' } });
    await expect(changes.undo(ORG, OWNER, change.id)).rejects.toThrow('already undone');
  });

  it('a video is uploaded and processed before the creative is made', async () => {
    const { builder, graph } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Video', spec: readySpec({ creative: { mediaType: 'video', mediaUrl: 'https://media.example.com/v.mp4' } }) });
    const original = graph.call.bind(graph);
    graph.call = async (method, path, token, params = {}) => {
      const res = await original(method, path, token, params);
      return method === 'GET' && params.fields === 'status,picture' ? { status: { video_status: 'ready' }, picture: 'https://thumb/1.jpg' } : res;
    };
    await builder.publish(ORG, OWNER, draft.id, { activate: false });
    expect(graph.posts('/advideos')[0].params.file_url).toBe('https://media.example.com/v.mp4');
    expect(graph.posts('/adcreatives')[0].params.object_story_spec.video_data).toMatchObject({ image_url: 'https://thumb/1.jpg' });
  });

  it('when Meta refuses a step the half-made campaign is deleted and the draft says why', async () => {
    const { builder, graph, store } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Diwali', spec: readySpec() });
    graph.failOn = '/adcreatives';
    await expect(builder.publish(ORG, OWNER, draft.id, { activate: true })).rejects.toThrow('Meta says no');
    const campaignId = store.drafts.get(draft.id).metaCampaignId;
    expect(campaignId).toBeNull();
    expect(graph.calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
    expect(store.drafts.get(draft.id)).toMatchObject({ status: 'failed', error: 'Meta says no' });
    expect(graph.calls.some((c) => c.params.status === 'ACTIVE')).toBe(false);
  });

  it('an unfinished draft is not sent, and only an owner or admin can make or publish', async () => {
    const { builder, graph } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Empty', spec: { dailyBudget: 600 } });
    await expect(builder.publish(ORG, OWNER, draft.id, { activate: true })).rejects.toThrow(/Not ready/);
    await expect(builder.publish(ORG, MANAGER, draft.id, { activate: false })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(builder.createDraft(ORG, MANAGER, { name: 'x' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(graph.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('a campaign already on Meta cannot be edited here; a running one cannot be deleted', async () => {
    const { builder, graph } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Diwali', spec: readySpec() });
    await builder.publish(ORG, OWNER, draft.id, { activate: false });
    await expect(builder.updateDraft(ORG, OWNER, draft.id, { spec: { dailyBudget: 5000 } })).rejects.toThrow(/already on Meta/);
    const second = await builder.createDraft(ORG, OWNER, { name: 'Running', spec: readySpec() });
    await builder.publish(ORG, OWNER, second.id, { activate: true });
    await expect(builder.deleteDraft(ORG, OWNER, second.id)).rejects.toThrow(/running/);
    // The paused one is removed on Meta too.
    await builder.deleteDraft(ORG, OWNER, draft.id);
    expect(graph.calls.filter((c) => c.method === 'DELETE')).toHaveLength(1);
  });

  it('preview shows the plan and Meta\'s own ad preview without creating anything', async () => {
    const { builder, graph } = setup();
    const draft = await builder.createDraft(ORG, OWNER, { name: 'Diwali', spec: readySpec() });
    const p = await builder.preview(ORG, draft.id);
    expect(p.plan).toMatchObject({ objective: 'OUTCOME_LEADS', destination: 'WHATSAPP', startsPaused: true });
    expect(p.previewHtml).toContain('iframe');
    expect(graph.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('ad text comes from the org AI model, in English, under its own usage label', async () => {
    const { builder, ai } = setup();
    const out = await builder.writeCopy(ORG, { objective: 'whatsapp', sourceType: 'product', sourceId: 'p1', notes: 'new lot' });
    expect(out.variants[0]).toEqual({ primaryText: 'Fresh lot of Statuario.', headline: 'Statuario marble', description: 'Message us' });
    const [org, op, prompt, , system] = ai.generateStructured.mock.calls[0] as unknown as string[];
    expect([org, op]).toEqual([ORG, META_AD_COPY_OP]);
    expect(prompt).toContain('Statuario');
    expect(system).toMatch(/English/);
  });

  it('a new lead form always asks name and phone and needs a privacy link', async () => {
    const { builder, graph } = setup();
    await expect(builder.createLeadForm(ORG, OWNER, { pageId: '5550001', name: 'Quote', privacyPolicyUrl: 'nope' })).rejects.toThrow(/privacy/);
    const made = await builder.createLeadForm(ORG, OWNER, { pageId: '5550001', name: 'Quote', privacyPolicyUrl: 'https://x.example/privacy', fields: ['city'], questions: ['Which stone?'] });
    expect(made.name).toBe('Quote');
    expect(graph.posts('/leadgen_forms')[0].params.questions).toEqual([
      { type: 'FULL_NAME' },
      { type: 'PHONE' },
      { type: 'CITY' },
      { type: 'CUSTOM', key: 'question_1', label: 'Which stone?' },
    ]);
  });
});

describe('MetaAdChangesService', () => {
  it('budget change is logged with the value before and undo puts it back', async () => {
    const { changes, graph, store } = setup();
    store.metadata.optimizer = { accountDailyBudgetCeiling: 50000 };
    graph.objects['700200'] = { daily_budget: '100000' };
    const out = await changes.setDailyBudget(ORG, OWNER, { level: 'adset', objectId: '700200', dailyBudget: 1200 });
    expect(out).toMatchObject({ changed: true, dailyBudget: 1200, previousDailyBudget: 1000 });
    expect(graph.calls.at(-1)).toMatchObject({ method: 'POST', path: '700200', params: { daily_budget: 120000 } });
    const change = store.changes.get((out as any).changeId);
    expect(change).toMatchObject({ action: 'set_budget', before: { dailyBudget: 1000 }, after: { dailyBudget: 1200 }, actorUserId: OWNER.userId });
    await changes.undo(ORG, OWNER, change.id);
    expect(graph.calls.at(-1)).toMatchObject({ method: 'POST', path: '700200', params: { daily_budget: 100000 } });
    expect(change.undoneAt).toBeInstanceOf(Date);
  });

  it('refuses an object from another ad account, a manager, and a budget held elsewhere', async () => {
    const { changes, graph } = setup();
    graph.objects['800001'] = { account_id: '999', status: 'ACTIVE' };
    await expect(changes.setStatus(ORG, OWNER, { level: 'ad', objectId: '800001', status: 'PAUSED' })).rejects.toThrow(/not in this ad account/);
    await expect(changes.setStatus(ORG, MANAGER, { level: 'ad', objectId: '700100', status: 'PAUSED' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(changes.setDailyBudget(ORG, OWNER, { level: 'adset', objectId: '700300', dailyBudget: 900 })).rejects.toThrow(/budget is on its campaign/);
    expect(graph.calls.filter((c) => c.method === 'POST')).toEqual([]);
  });

  it('nothing is logged when the status is already what was asked', async () => {
    const { changes, graph, store } = setup();
    graph.objects['700100'] = { status: 'PAUSED' };
    expect(await changes.setStatus(ORG, OWNER, { level: 'ad', objectId: '700100', status: 'PAUSED' })).toMatchObject({ changed: false });
    expect(store.changes.size).toBe(0);
  });
});

describe('MetaAdsOptimizerService', () => {
  function live(graph: FakeGraph) {
    graph.lists[`${ACT}/ads`] = [{ id: '700100', name: 'Loser ad', adset_id: '700200', campaign_id: '700000', effective_status: 'ACTIVE' }];
    graph.lists[`${ACT}/adsets`] = [{ id: '700200', name: 'Winner set', campaign_id: '700000', effective_status: 'ACTIVE', daily_budget: '100000' }];
    graph.lists[`${ACT}/campaigns`] = [{ id: '700000', name: 'Campaign', effective_status: 'ACTIVE' }];
    graph.lists[`${ACT}/insights`] = [];
    graph.objects['700100'] = { status: 'ACTIVE' };
    graph.objects['700200'] = { status: 'ACTIVE', daily_budget: '100000' };
  }

  it('refresh writes a pause for the loser and a budget raise for the winner, and changes nothing on Meta', async () => {
    const { optimizer, graph, store } = setup();
    live(graph);
    const view = await optimizer.refresh(ORG);
    expect(view.recommendations.map((r) => [r.kind, r.objectId, r.status, r.canApply])).toEqual([
      ['pause', '700100', 'open', true],
      ['raise_budget', '700200', 'open', true],
    ]);
    expect(view.settings.autoApply).toBe(false);
    expect(view.lastRunAt).toBeTruthy();
    expect(graph.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(store.changes.size).toBe(0);
  });

  it('apply pauses the ad, logs the change, and undo resumes it and closes the recommendation', async () => {
    const { optimizer, changes, graph, store } = setup();
    live(graph);
    const view = await optimizer.refresh(ORG);
    const pause = view.recommendations.find((r) => r.kind === 'pause')!;
    await expect(optimizer.apply(ORG, MANAGER, pause.id)).rejects.toBeInstanceOf(ForbiddenException);
    const out = await optimizer.apply(ORG, OWNER, pause.id);
    expect(graph.calls.at(-1)).toMatchObject({ method: 'POST', path: '700100', params: { status: 'PAUSED' } });
    expect(store.recs.get(pause.id)).toMatchObject({ status: 'applied', auto: false, appliedChangeId: out.changeId });
    expect(store.changes.get(out.changeId!)).toMatchObject({ action: 'pause', recommendationId: pause.id, before: { status: 'ACTIVE' } });
    await expect(optimizer.apply(ORG, OWNER, pause.id)).rejects.toThrow(/already applied/);

    await changes.undo(ORG, OWNER, out.changeId!);
    expect(graph.calls.at(-1)).toMatchObject({ method: 'POST', path: '700100', params: { status: 'ACTIVE' } });
    expect(store.recs.get(pause.id).status).toBe('dismissed');
  });

  it('apply raises the daily budget to the proposed amount', async () => {
    const { optimizer, graph, store } = setup();
    live(graph);
    store.metadata.optimizer = { accountDailyBudgetCeiling: 50000 };
    const view = await optimizer.refresh(ORG);
    const raise = view.recommendations.find((r) => r.kind === 'raise_budget')!;
    expect(raise.proposed).toMatchObject({ dailyBudget: 1200, currentDailyBudget: 1000 });
    const out = await optimizer.apply(ORG, OWNER, raise.id);
    expect(graph.calls.at(-1)).toMatchObject({ method: 'POST', path: '700200', params: { daily_budget: 120000 } });
    expect(store.changes.get(out.changeId!)).toMatchObject({ action: 'set_budget', before: { dailyBudget: 1000 }, after: { dailyBudget: 1200 } });
  });

  it('daily run with auto-apply off (the default): owners are told, nothing is applied', async () => {
    const { optimizer, graph, store, notifications } = setup();
    live(graph);
    const out = await optimizer.runDaily(ORG);
    expect(out).toMatchObject({ open: 2, applied: 0, notified: true });
    expect(graph.calls.filter((c) => c.method !== 'GET')).toEqual([]);
    expect(store.changes.size).toBe(0);
    const [, userId, title] = notifications.createNotification.mock.calls[0] as unknown as string[];
    expect(userId).toBe(OWNER.userId);
    expect(title).toBe('Meta ads: 2 new recommendations');
  });

  it('daily run with auto-apply on: both are applied as "auto" and stay undoable', async () => {
    const { optimizer, graph, store, notifications } = setup();
    live(graph);
    store.metadata.optimizer = { ...DEFAULT_OPTIMIZER_SETTINGS, enabled: true, autoApply: true, accountDailyBudgetCeiling: 50000 };
    const out = await optimizer.runDaily(ORG);
    expect(out).toMatchObject({ applied: 2, notified: true });
    const logged = [...store.changes.values()];
    expect(logged.map((c) => [c.action, c.source, c.actorUserId])).toEqual([
      ['pause', 'auto', null],
      ['set_budget', 'auto', null],
    ]);
    expect([...store.recs.values()].every((r) => r.status === 'applied' && r.auto === true)).toBe(true);
    expect((notifications.createNotification.mock.calls[0] as unknown as string[])[2]).toBe('Meta ads: 2 changes applied');
  });

  it('settings: only an owner or admin, only the given fields, auto-apply stays off unless asked', async () => {
    const { optimizer } = setup();
    await expect(optimizer.updateSettings(ORG, MANAGER, { autoApply: true })).rejects.toBeInstanceOf(ForbiddenException);
    const s = await optimizer.updateSettings(ORG, OWNER, { enabled: true, maxCostPerQualified: 1500, minRoas: undefined });
    expect(s).toMatchObject({ enabled: true, autoApply: false, maxCostPerQualified: 1500, windowDays: 7 });
    const s2 = await optimizer.updateSettings(ORG, OWNER, { autoApply: true });
    expect(s2).toMatchObject({ enabled: true, autoApply: true, maxCostPerQualified: 1500 });
  });

  it('a tired creative cannot be "applied": it needs a new ad', async () => {
    const { optimizer, store } = setup();
    await store.saveRecommendations(ORG, '2026-11-11', [
      { level: 'ad', objectId: '700100', objectName: 'Old ad', kind: 'refresh_creative', reason: 'fatigue', detail: '', metrics: {}, proposed: {} },
    ]);
    const [rec] = [...store.recs.values()];
    await expect(optimizer.apply(ORG, OWNER, rec.id)).rejects.toThrow(/new ad/);
    expect((await optimizer.dismiss(ORG, OWNER, rec.id)).dismissed).toBe(true);
  });
});
