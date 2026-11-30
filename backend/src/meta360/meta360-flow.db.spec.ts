import { randomUUID } from 'node:crypto';
import { HttpService } from '@nestjs/axios';
import { getQueueToken } from '@nestjs/bullmq';
import { EventEmitter2, EventEmitterModule } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { DatabaseService } from '../core/database/database.service.js';
import * as schema from '../core/database/schema/index.js';
import { EventBusService } from '../core/events/event-bus.service.js';
import { RedisService } from '../core/redis/redis.service.js';
import { RealtimeGateway } from '../infrastructure/realtime/realtime.gateway.js';
import { AiEmployeesV2FlagService } from '../modules/ai-employees/ai-employees-v2-flag.service.js';
import { DomainEventsService } from '../modules/ai-employees/events/domain-events.service.js';
import { WhatsappInstancesService } from '../modules/evolution/services/whatsapp-instances.service.js';
import { WhatsappTemplateSendService } from '../modules/evolution/services/whatsapp-template-send.service.js';
import { WhatsappTemplatesService } from '../modules/evolution/services/whatsapp-templates.service.js';
import { InboxService } from '../modules/inbox/inbox.service.js';
import { InstagramGraphService } from '../modules/instagram/services/instagram-graph.service.js';
import { InstagramInstancesService } from '../modules/instagram/services/instagram-instances.service.js';
import { LeadRoutingService } from '../modules/leads/routing/lead-routing.service.js';
import { MessengerGraphService } from '../modules/messenger/services/messenger-graph.service.js';
import { MessengerInstancesService } from '../modules/messenger/services/messenger-instances.service.js';
import { MessengerWebhookService } from '../modules/messenger/services/messenger-webhook.service.js';
import { MetaAdsGraphClient } from '../modules/meta-ads/meta-ads-graph.client.js';
import { MetaAdsSyncService } from '../modules/meta-ads/meta-ads-sync.service.js';
import { CAPI_SEND_JOB, MetaCapiRealtimeService } from '../modules/meta-ads/meta-capi-realtime.service.js';
import { MetaCapiService } from '../modules/meta-ads/meta-capi.service.js';
import { MetaConnectionStore } from '../modules/meta-connection/meta-connection.store.js';
import { MetaTokenService } from '../modules/meta-connection/meta-token.service.js';
import { MetaLeadgenSettingsService } from '../modules/meta-leadgen/meta-leadgen-settings.service.js';
import { MetaLeadgenListener } from '../modules/meta-leadgen/meta-leadgen.listener.js';
import { META_LEADGEN_QUEUE, MetaLeadgenProcessor } from '../modules/meta-leadgen/meta-leadgen.processor.js';
import { MetaLeadgenService } from '../modules/meta-leadgen/meta-leadgen.service.js';
import { NotificationsService } from '../modules/notifications/notifications.service.js';
import { MetaBusinessConnectionService } from '../modules/social/accounts/meta-business-connection.service.js';
import { decryptToken } from '../modules/social/accounts/social-crypto.util.js';
import { META_CAPI_SIGNAL_EVENT } from '../shared/events/meta-capi.event.js';
import { FakeMetaGraph, digits } from './fake-meta-graph.js';

/**
 * Meta 360 end to end, on a real (local) Postgres with every Meta Graph call answered by
 * FakeMetaGraph: connect once → a form lead becomes a CRM lead with its first reply → the lead's
 * stage, quote and payments reach Meta as Conversions API events. The real services run; only
 * the network, Redis, the queues and the WhatsApp sender are stand-ins.
 *
 * Needs a local DB with migrations 0316, 0320, 0322 and 0328 (META360_TEST_DATABASE_URL).
 * Writes only its own two test organizations and deletes them at the end.
 */
const url = process.env.META360_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(120_000);

describeDb('Meta 360: connect → lead → Conversions API (database, mocked Meta)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const legacyOrgId = randomUUID();
  const owner = { userId: null, role: 'owner' };

  // What the Facebook account owns (ids look like Meta's: digits only).
  const BIZ = digits(15);
  const PAGE = digits(15);
  const IG = digits(17);
  const ACT = digits(15);
  const WABA = digits(15);
  const PHONE_ID = digits(15);
  const CATALOG = digits(15);
  const DATASET = digits(15);
  const FORM = digits(15);
  const BIZ_TOKEN = `BIZ-TOKEN-${digits(6)}`;
  const PAGE_TOKEN = `PT-${PAGE}`;
  const OLD_PAGE_TOKEN = `OLD-PUBLISHING-TOKEN-${digits(6)}`;

  const graph = new FakeMetaGraph();
  const instanceId = randomUUID();
  const providerInstanceId = `meta360-${instanceId}`;
  const stage: Record<'new' | 'qualified' | 'won' | 'lost', string> = { new: '', qualified: '', won: '', lost: '' };

  const leadgenJobs: Array<{ name: string; data: any; opts: any }> = [];
  const capiJobs: Array<{ name: string; data: any; opts: any }> = [];
  const routing = { onLeadCreated: jest.fn(async () => null) };
  // Like the real inbox: the sent message is in the chat afterwards.
  const inbox = {
    sendMessage: jest.fn(async (org: string, _user: string, conversationId: string, content: string) => {
      await db.insert(schema.messages).values({ organizationId: org, conversationId, senderType: 'user', content } as any);
      return { id: 'sent' };
    }),
  };
  const whatsapp = {
    connectMetaCloudWithToken: jest.fn(async (org: string, input: { wabaId: string; phoneNumberId: string; accessToken: string }) => {
      await db.insert(schema.whatsappInstances).values({
        organizationId: org,
        name: 'Cloud number',
        provider: 'meta_cloud',
        providerInstanceId: input.phoneNumberId,
        status: 'CONNECTED',
        metadata: { wabaId: input.wabaId, accessToken: input.accessToken },
      } as any);
      return { id: input.phoneNumberId };
    }),
    listMetaTemplates: jest.fn(async () => ({ templates: [] })),
  };
  const redisStore = new Map<string, string>();
  const redis = {
    set: async (k: string, v: string) => (redisStore.set(k, v), 'OK'),
    get: async (k: string) => redisStore.get(k) ?? null,
    del: async (k: string) => (redisStore.delete(k) ? 1 : 0),
    setIfNotExists: async () => true,
  };

  let moduleRef: TestingModule;
  let connect: MetaBusinessConnectionService;
  let tokens: MetaTokenService;
  let leadSettings: MetaLeadgenSettingsService;
  let leadgen: MetaLeadgenService;
  let leadgenProcessor: MetaLeadgenProcessor;
  let messengerWebhook: MessengerWebhookService;
  let capi: MetaCapiService;
  let capiRealtime: MetaCapiRealtimeService;
  let domainEvents: DomainEventsService;
  let emitter: EventEmitter2;
  const workersFlag = process.env.DISABLE_BACKGROUND_WORKERS;
  const savedEnv = {
    META_APP_ID: process.env.META_APP_ID,
    META_APP_SECRET: process.env.META_APP_SECRET,
    META_UNIFIED_CONFIG_ID: process.env.META_UNIFIED_CONFIG_ID,
  };

  let seq = 0;
  const phone = () => `98${digits(6)}${String(++seq).padStart(2, '0')}`;
  /** A leadgen id as Meta makes them (15–17 digits; the Conversions API only takes those). */
  const leadgenId = () => `4${digits(15)}`;
  const formLead = (id: string, over: { phone?: string; name?: string; test?: boolean } = {}) => ({
    id,
    created_time: new Date(Date.now() - 5000).toISOString(),
    form_id: FORM,
    ad_id: '120210000000001',
    ad_name: 'Marble ad',
    adset_id: '120210000000002',
    adset_name: 'Jaipur builders',
    campaign_id: '120210000000003',
    campaign_name: 'Diwali',
    platform: 'fb',
    is_organic: false,
    field_data: over.test
      ? [
          { name: 'full_name', values: ['<test lead: dummy data for full_name>'] },
          { name: 'phone_number', values: ['<test lead: dummy data for phone_number>'] },
        ]
      : [
          { name: 'full_name', values: [over.name ?? 'Ravi Kumar'] },
          { name: 'phone_number', values: [over.phone ?? `+91${phone()}`] },
          { name: 'email', values: ['ravi@example.com'] },
        ],
  });
  const leadgenWebhook = (id: string) => ({
    object: 'page',
    entry: [
      {
        id: PAGE,
        time: Date.now(),
        changes: [{ field: 'leadgen', value: { leadgen_id: id, page_id: PAGE, form_id: FORM, created_time: Math.floor(Date.now() / 1000) } }],
      },
    ],
  });
  const until = async (check: () => boolean, what: string) => {
    for (let i = 0; i < 200; i += 1) {
      if (check()) return;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error(`Timed out waiting for ${what}`);
  };
  /** Page webhook → event → queue job → the worker's handler, as on the server. */
  const deliverLeadgenWebhook = async (id: string) => {
    const before = leadgenJobs.length;
    await messengerWebhook.processWebhook(leadgenWebhook(id));
    await until(() => leadgenJobs.length > before, 'the leadgen queue job');
    const job = leadgenJobs[leadgenJobs.length - 1];
    const results = await leadgenProcessor.process({ name: job.name, data: job.data } as any);
    return { job, result: results![0] };
  };
  const attribution = async (id: string) => {
    const a = schema.metaAdAttributions;
    const [r] = await db.select().from(a).where(and(eq(a.organizationId, orgId), eq(a.metaLeadId, id)));
    return r;
  };
  const leadRow = async (id: string) => (await db.select().from(schema.leads).where(eq(schema.leads.id, id)))[0];
  const adsConnection = async (org = orgId) =>
    (await db.select().from(schema.metaAdsConnections).where(eq(schema.metaAdsConnections.organizationId, org)))[0];
  const capiRows = async (leadId: string) =>
    db
      .select()
      .from(schema.metaCapiEvents)
      .where(and(eq(schema.metaCapiEvents.organizationId, orgId), eq(schema.metaCapiEvents.leadId, leadId)));
  /** One Conversions API run; returns the events Meta received in it. */
  const sendCapi = async () => {
    const from = graph.capiEvents.length;
    const summary = await capi.sendPending(orgId, { trigger: 'realtime' });
    return { summary, events: graph.capiEvents.slice(from) };
  };
  const moveStage = async (leadId: string, to: 'qualified' | 'won' | 'lost', name: string) => {
    const [before] = await db.select({ stageId: schema.leads.stageId }).from(schema.leads).where(eq(schema.leads.id, leadId));
    await db.update(schema.leads).set({ stageId: stage[to], updatedAt: new Date() }).where(eq(schema.leads.id, leadId));
    await db.insert(schema.leadActivities).values({
      organizationId: orgId,
      leadId,
      type: 'stage_change',
      description: `Stage updated to ${name}`,
      metadata: { toStageId: stage[to] },
    } as any);
    await domainEvents.leadStageChanged({ organizationId: orgId, leadId, fromStageId: before.stageId, toStageId: stage[to], source: 'person' });
  };

  beforeAll(async () => {
    process.env.META_APP_ID = 'app1';
    process.env.META_APP_SECRET = 'secret1';
    process.env.META_UNIFIED_CONFIG_ID = 'cfg1';
    // Only the real-time signal reads this at call time; every queue here is a stand-in.
    delete process.env.DISABLE_BACKGROUND_WORKERS;

    for (const id of [orgId, legacyOrgId]) {
      await client`INSERT INTO organizations (id, slug) VALUES (${id}, ${'meta360-' + id})`;
    }
    const stages = await db
      .insert(schema.leadStages)
      .values([
        { organizationId: orgId, name: 'New', order: 0 },
        { organizationId: orgId, name: 'Qualified', order: 1, countsAsQualified: true },
        { organizationId: orgId, name: 'Won', order: 2, kind: 'won' },
        { organizationId: orgId, name: 'Lost', order: 3, kind: 'lost' },
      ] as any)
      .returning({ id: schema.leadStages.id, name: schema.leadStages.name });
    for (const s of stages) stage[s.name.toLowerCase() as keyof typeof stage] = s.id;
    await db.insert(schema.whatsappInstances).values({
      id: instanceId,
      organizationId: orgId,
      name: 'Sales',
      provider: 'evolution',
      providerInstanceId,
      status: 'CONNECTED',
    } as any);

    graph.account({
      businessToken: BIZ_TOKEN,
      business: { id: BIZ, name: 'Stone Expert' },
      page: { id: PAGE, name: 'Stone Shop', token: PAGE_TOKEN, instagram: { id: IG, username: 'stone' } },
      adAccount: { id: ACT, name: 'Main ads', currency: 'INR' },
      waba: { id: WABA, name: 'Stone WA', phoneNumberId: PHONE_ID },
      catalog: { id: CATALOG, name: 'Products' },
      dataset: { id: DATASET, name: 'CRM dataset' },
    });
    // The old publishing token has no lead permission: Meta refuses lead reads with it.
    graph.refuseLeadReadsWith(OLD_PAGE_TOKEN);

    const queue = (jobs: typeof leadgenJobs) => ({
      add: jest.fn(async (name: string, data: any, opts: any) => {
        jobs.push({ name, data, opts });
      }),
    });
    const graphStub = {
      subscribePageMessagingFields: jest.fn(async () => undefined),
      // Instagram token check on save: Meta confirms the account behind the token.
      validateUserToken: jest.fn(async (_token: string, igId: string) => ({ id: igId, username: 'stone' })),
    };
    moduleRef = await Test.createTestingModule({
      imports: [EventEmitterModule.forRoot()],
      providers: [
        { provide: DatabaseService, useValue: { db } },
        { provide: HttpService, useValue: graph.http },
        { provide: RedisService, useValue: redis },
        { provide: NotificationsService, useValue: { createNotification: jest.fn(async () => undefined) } },
        { provide: MessengerGraphService, useValue: graphStub },
        { provide: InstagramGraphService, useValue: graphStub },
        { provide: WhatsappInstancesService, useValue: whatsapp },
        { provide: WhatsappTemplatesService, useValue: { list: jest.fn(async () => []), get: jest.fn() } },
        { provide: WhatsappTemplateSendService, useValue: { send: jest.fn(async () => ({})) } },
        { provide: InboxService, useValue: inbox },
        { provide: LeadRoutingService, useValue: routing },
        { provide: RealtimeGateway, useValue: { emitToOrganization: jest.fn() } },
        { provide: AiEmployeesV2FlagService, useValue: { isOn: async () => false } },
        { provide: getQueueToken(META_LEADGEN_QUEUE), useValue: queue(leadgenJobs) },
        { provide: getQueueToken('meta-ads-sync'), useValue: queue(capiJobs) },
        { provide: getQueueToken('outbound-messages'), useValue: queue([]) },
        { provide: getQueueToken('message-processing'), useValue: queue([]) },
        EventBusService,
        DomainEventsService,
        MetaTokenService,
        MetaConnectionStore,
        MessengerInstancesService,
        InstagramInstancesService,
        MessengerWebhookService,
        MetaBusinessConnectionService,
        MetaAdsGraphClient,
        MetaCapiService,
        MetaCapiRealtimeService,
        MetaAdsSyncService,
        MetaLeadgenSettingsService,
        MetaLeadgenService,
        MetaLeadgenListener,
        MetaLeadgenProcessor,
      ],
    }).compile();
    await moduleRef.init();

    connect = moduleRef.get(MetaBusinessConnectionService);
    tokens = moduleRef.get(MetaTokenService);
    leadSettings = moduleRef.get(MetaLeadgenSettingsService);
    leadgen = moduleRef.get(MetaLeadgenService);
    leadgenProcessor = moduleRef.get(MetaLeadgenProcessor);
    messengerWebhook = moduleRef.get(MessengerWebhookService);
    capi = moduleRef.get(MetaCapiService);
    capiRealtime = moduleRef.get(MetaCapiRealtimeService);
    domainEvents = moduleRef.get(DomainEventsService);
    emitter = moduleRef.get(EventEmitter2);
  });

  afterAll(async () => {
    if (workersFlag === undefined) delete process.env.DISABLE_BACKGROUND_WORKERS;
    else process.env.DISABLE_BACKGROUND_WORKERS = workersFlag;
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await moduleRef?.close();
    await client`DELETE FROM organizations WHERE id IN ${client([orgId, legacyOrgId])}`;
    await client.end();
  });

  // ── (e) Token order before anything is connected: the old per-feature tokens ──────────────

  describe('token resolution, old sources only', () => {
    const page = digits(15);
    const ig = digits(17);
    const waba = digits(15);

    beforeAll(async () => {
      await db.insert(schema.metaAdsConnections).values({ organizationId: legacyOrgId, accessToken: 'PASTED-ADS-TOKEN', adAccountId: 'act_1' } as any);
      await db.insert(schema.messengerInstances).values({
        organizationId: legacyOrgId, name: 'Old page', appId: 'a', appSecret: '', pageId: page, pageAccessToken: 'MESSENGER-PAGE-TOKEN', verifyToken: digits(12), status: 'CONNECTED',
      } as any);
      await db.insert(schema.instagramInstances).values({
        organizationId: legacyOrgId, name: 'Old ig', appId: 'a', appSecret: '', pageId: digits(15), instagramAccountId: ig, pageAccessToken: 'INSTAGRAM-PAGE-TOKEN', verifyToken: digits(12), status: 'CONNECTED',
      } as any);
      await db.insert(schema.whatsappInstances).values({
        organizationId: legacyOrgId, name: 'Old cloud number', provider: 'meta_cloud', providerInstanceId: digits(15), status: 'CONNECTED', metadata: { wabaId: waba, accessToken: 'WHATSAPP-TOKEN' },
      } as any);
    });

    it('an org that never used Connect Meta keeps its old token for every purpose', async () => {
      expect(await tokens.unified(legacyOrgId)).toBeNull();
      for (const purpose of ['ads', 'leads', 'catalog', 'dataset'] as const) {
        expect(await tokens.get(legacyOrgId, purpose)).toEqual({ token: 'PASTED-ADS-TOKEN', source: 'meta_ads' });
      }
      expect(await tokens.get(legacyOrgId, { page })).toEqual({ token: 'MESSENGER-PAGE-TOKEN', source: 'messenger' });
      expect(await tokens.get(legacyOrgId, { ig })).toEqual({ token: 'INSTAGRAM-PAGE-TOKEN', source: 'instagram' });
      expect(await tokens.get(legacyOrgId, { waba })).toEqual({ token: 'WHATSAPP-TOKEN', source: 'whatsapp' });
      expect(await tokens.get(legacyOrgId, { page: digits(15) })).toBeNull();
      expect(await tokens.get(orgId, 'ads')).toBeNull();
    });
  });

  // ── (a) One-click connect ─────────────────────────────────────────────────────────────────

  describe('one-click connect', () => {
    let saved: Awaited<ReturnType<MetaBusinessConnectionService['save']>>;

    it('sign-in lists every asset, saving sets up the connection, the accounts and Meta Ads', async () => {
      const found = await connect.discover(orgId, owner, { code: 'login-code' });
      expect(found.pages.map((p) => [p.id, p.instagram?.id])).toEqual([[PAGE, IG]]);
      expect(found.adAccounts.map((a) => a.id)).toEqual([`act_${ACT}`]);
      expect(found.whatsappAccounts[0].phoneNumbers.map((n) => n.id)).toEqual([PHONE_ID]);
      expect(JSON.stringify(found)).not.toContain(BIZ_TOKEN);

      saved = await connect.save(orgId, owner, found.sessionId, {
        businessId: BIZ,
        pages: [PAGE],
        instagram: [IG],
        adAccounts: [`act_${ACT}`],
        whatsappNumbers: [{ wabaId: WABA, phoneNumberId: PHONE_ID }],
        catalogs: [CATALOG],
        datasets: [DATASET],
      });
      expect(saved.warnings).toEqual([]);
      expect(saved.saved).toEqual({
        pages: 1, pagesAdded: 1, leadWebhooks: 1, instagram: 1, adAccounts: 1, whatsappNumbers: 1, catalogs: 1, datasets: 1,
      });
      expect(saved.connection).toMatchObject({ connected: true, status: 'connected', needsReconnect: false, tokenType: 'business_integration' });
      // No token ever goes back to the browser.
      expect(JSON.stringify(saved)).not.toMatch(new RegExp(`${BIZ_TOKEN}|${PAGE_TOKEN}`));
    });

    it('meta_business_connections holds the ticks and only encrypted tokens', async () => {
      const [row] = await db.select().from(schema.metaBusinessConnections).where(eq(schema.metaBusinessConnections.organizationId, orgId));
      expect(row).toMatchObject({
        metaBusinessId: BIZ,
        status: 'connected',
        tokenType: 'business_integration',
        expiresAt: null,
        selectedAssets: {
          wabas: [{ id: WABA, phoneNumberIds: [PHONE_ID] }],
          pages: [PAGE],
          instagram: [IG],
          adAccounts: [`act_${ACT}`],
          catalogs: [CATALOG],
          datasets: [DATASET],
        },
      });
      expect(row.grantedScopes).toEqual(expect.arrayContaining(['leads_retrieval', 'ads_management', 'pages_messaging']));
      expect(row.accessTokenEnc).not.toContain(BIZ_TOKEN);
      expect(decryptToken(row.accessTokenEnc)).toBe(BIZ_TOKEN);
      expect(row.pageTokensEnc).not.toContain(PAGE_TOKEN);
      expect(JSON.parse(decryptToken(row.pageTokensEnc)!)).toEqual({ [PAGE]: { business: PAGE_TOKEN } });
    });

    it('the Page inbox, the Instagram account and the WhatsApp number exist', async () => {
      const [page] = await db.select().from(schema.messengerInstances).where(eq(schema.messengerInstances.organizationId, orgId));
      expect(page).toMatchObject({ pageId: PAGE, name: 'Stone Shop', status: 'CONNECTED', pageAccessToken: PAGE_TOKEN });
      const [ig] = await db.select().from(schema.instagramInstances).where(eq(schema.instagramInstances.organizationId, orgId));
      expect(ig).toMatchObject({ instagramAccountId: IG, pageId: PAGE, status: 'CONNECTED' });
      expect(whatsapp.connectMetaCloudWithToken).toHaveBeenCalledTimes(1);
      expect(whatsapp.connectMetaCloudWithToken).toHaveBeenCalledWith(
        orgId,
        expect.objectContaining({ wabaId: WABA, phoneNumberId: PHONE_ID, accessToken: BIZ_TOKEN, register: false }),
      );
    });

    it('Meta Ads is on with the ad account, Page, dataset and catalog and no pasted token', async () => {
      const ads = await adsConnection();
      expect(ads).toMatchObject({ adAccountId: `act_${ACT}`, pageId: PAGE, enabled: true, status: 'connected', accessToken: null });
      const meta = ads.metadata as Record<string, any>;
      expect(meta.capi).toMatchObject({ datasetId: DATASET, wabaId: WABA });
      expect(meta.catalog).toMatchObject({ catalogId: CATALOG });
      expect(meta.metaLogin).toMatchObject({ adAccountIds: [`act_${ACT}`], datasetIds: [DATASET], wabaIds: [WABA], catalogIds: [CATALOG] });
    });

    it('the Page was subscribed to messages and lead forms with its own token', async () => {
      const subs = graph.calls.filter((c) => c.method === 'POST' && c.path === `/${PAGE}/subscribed_apps`);
      expect(subs.length).toBeGreaterThanOrEqual(1);
      expect(subs[0].token).toBe(PAGE_TOKEN);
      expect(String(subs[0].params.subscribed_fields).split(',')).toEqual(expect.arrayContaining(['messages', 'feed', 'leadgen']));
    });

    // ── (e) Token order once connected ───────────────────────────────────────────────────────

    it('Connect Meta wins over the old tokens, and the old ones come back when it stops working', async () => {
      // An older pasted token is still saved next to the new connection.
      await db.update(schema.metaAdsConnections).set({ accessToken: 'PASTED-ADS-TOKEN' }).where(eq(schema.metaAdsConnections.organizationId, orgId));
      for (const purpose of ['ads', 'leads', 'catalog', 'dataset'] as const) {
        expect(await tokens.get(orgId, purpose)).toEqual({ token: BIZ_TOKEN, source: 'unified' });
      }
      expect(await tokens.get(orgId, { page: PAGE })).toEqual({ token: PAGE_TOKEN, source: 'unified_page' });
      expect(await tokens.get(orgId, { ig: IG })).toEqual({ token: PAGE_TOKEN, source: 'unified_page' });
      expect(await tokens.get(orgId, { waba: WABA })).toEqual({ token: BIZ_TOKEN, source: 'unified' });
      expect(await tokens.tokenOr(orgId, 'ads', 'PASTED-ADS-TOKEN')).toBe(BIZ_TOKEN);
      // A WhatsApp account that was not ticked: its own saved token.
      expect(await tokens.get(orgId, { waba: digits(15) })).toBeNull();

      const c = schema.metaBusinessConnections;
      const set = async (values: Record<string, unknown>) => {
        await db.update(c).set(values as any).where(eq(c.organizationId, orgId));
        tokens.forget(orgId);
      };
      // Meta said the token is no longer valid → every reader falls back.
      await set({ status: 'invalid' });
      expect(await tokens.get(orgId, 'ads')).toEqual({ token: 'PASTED-ADS-TOKEN', source: 'meta_ads' });
      expect(await tokens.get(orgId, { page: PAGE })).toEqual({ token: PAGE_TOKEN, source: 'messenger' });
      expect(await tokens.get(orgId, { waba: WABA })).toEqual({ token: BIZ_TOKEN, source: 'whatsapp' });
      expect(await tokens.tokenOr(orgId, 'ads', 'PASTED-ADS-TOKEN')).toBe('PASTED-ADS-TOKEN');
      // Expired business token: the Page tokens it handed out are still used, the rest falls back.
      await set({ status: 'expiring', expiresAt: new Date(Date.now() - 60_000) });
      expect(await tokens.get(orgId, 'ads')).toEqual({ token: 'PASTED-ADS-TOKEN', source: 'meta_ads' });
      expect(await tokens.get(orgId, { page: PAGE })).toEqual({ token: PAGE_TOKEN, source: 'unified_page' });
      // Back to healthy; the pasted token is removed so the rest of the suite runs on Connect Meta alone.
      await set({ status: 'connected', expiresAt: null });
      await db.update(schema.metaAdsConnections).set({ accessToken: null }).where(eq(schema.metaAdsConnections.organizationId, orgId));
      expect(await tokens.get(orgId, 'ads')).toEqual({ token: BIZ_TOKEN, source: 'unified' });
    });
  });

  // ── (b) Lead form webhook → CRM lead → first reply → attribution ──────────────────────────

  describe('lead form webhook', () => {
    const first = leadgenId();
    const customerPhone = `+91${phone()}`;
    let leadId: string;

    beforeAll(async () => {
      // The Page inbox still holds the older publishing token (no lead permission): the lead can
      // only be read with the Page token of the Connect Meta sign-in.
      await db.update(schema.messengerInstances).set({ pageAccessToken: OLD_PAGE_TOKEN }).where(eq(schema.messengerInstances.organizationId, orgId));
      await capi.updateSettings(orgId, { enabled: true });
      capiRealtime.forget(orgId);
    });

    it('settings: lead creation and the auto-reply are switched on, the Page is subscribed', async () => {
      const before = graph.calls.length;
      const res = await leadSettings.update(orgId, {
        createLeads: true,
        autoReply: { enabled: true, whatsappInstanceId: instanceId, text: 'Hi {{name}}, thanks for your enquiry.' },
      });
      expect(res.settings).toMatchObject({ createLeads: true, autoReply: { enabled: true, whatsappInstanceId: instanceId } });
      expect(res.pageId).toBe(PAGE);
      expect(res.webhook).toMatchObject({ ok: true });
      const sub = graph.calls.slice(before).find((c) => c.path === `/${PAGE}/subscribed_apps`);
      expect(sub?.token).toBe(PAGE_TOKEN);
    });

    it('a new form submission becomes a lead with its chat, routing, first reply and attribution', async () => {
      graph.lead(formLead(first, { phone: customerPhone }));
      const { job, result } = await deliverLeadgenWebhook(first);
      // One job per leadgen id: Meta's webhook retries add nothing while it waits.
      expect(job).toMatchObject({ name: 'ingest', data: { leadgenId: first, source: 'webhook', pageId: PAGE, formId: FORM } });
      expect(job.opts.jobId).toBe(`leadgen-page-${first}`);
      expect(result).toMatchObject({ organizationId: orgId, status: 'created', autoReply: 'queued' });
      leadId = result.leadId!;

      // The lead was read from Meta with the Connect Meta Page token, not the old inbox token.
      const reads = graph.calls.filter((c) => c.method === 'GET' && c.path === `/${first}`);
      expect(reads.map((c) => c.token)).toEqual([PAGE_TOKEN]);

      const lead = await leadRow(leadId);
      expect(lead).toMatchObject({ name: 'Ravi Kumar', source: 'meta_form', email: 'ravi@example.com', stageId: stage.new });
      expect(lead.phone).toBe(customerPhone.replace('+', ''));
      expect(lead.conversationId).toBeTruthy();
      expect((lead.customerData as any).metaForm).toMatchObject({ leadgenId: first, formId: FORM, adName: 'Marble ad' });

      expect(await attribution(first)).toMatchObject({
        leadId,
        source: 'lead_ads',
        formId: FORM,
        pageId: PAGE,
        adId: '120210000000001',
        adName: 'Marble ad',
        adsetName: 'Jaipur builders',
        campaignName: 'Diwali',
        ingestStatus: 'created',
        ingestSource: 'webhook',
        qualityFlags: {},
        autoReplyStatus: 'queued',
        autoReplyError: null,
      });

      expect(routing.onLeadCreated).toHaveBeenCalledWith(orgId, leadId);
      expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
      expect(inbox.sendMessage).toHaveBeenCalledWith(
        orgId,
        'system',
        lead.conversationId,
        'Hi Ravi, thanks for your enquiry.',
        expect.objectContaining({ source: 'meta_lead_form_auto_reply', metaLeadId: first }),
        providerInstanceId,
      );
      // "AI first": no task for a new form lead.
      expect(await db.select().from(schema.tasks).where(eq(schema.tasks.leadId, leadId))).toHaveLength(0);
    });

    it('the new ad lead queues one Conversions API send, on the Connect Meta token alone', async () => {
      expect((await adsConnection()).accessToken).toBeNull();
      await until(() => capiJobs.length > 0, 'the Conversions API job');
      expect(capiJobs[0]).toMatchObject({ name: CAPI_SEND_JOB, data: { organizationId: orgId } });
      expect(capiJobs[0].opts).toMatchObject({ delay: 45_000 });
      expect(capiJobs[0].opts.jobId).toMatch(new RegExp(`^meta-capi-${orgId}-\\d+$`));
    });

    it("Meta's webhook retry and the hourly poll add nothing", async () => {
      const retry = await deliverLeadgenWebhook(first);
      expect(retry.result).toMatchObject({ status: 'duplicate', leadId });
      const [poll] = await leadgen.handleReceived({ leadgenId: first, source: 'poll', organizationId: orgId, pageId: PAGE, formId: FORM });
      expect(poll).toMatchObject({ status: 'duplicate', leadId });
      const leads = await db.select({ id: schema.leads.id }).from(schema.leads).where(eq(schema.leads.organizationId, orgId));
      expect(leads).toHaveLength(1);
      expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
      expect(routing.onLeadCreated).toHaveBeenCalledTimes(1);
    });

    it('the same person filling the form again joins the lead, flagged duplicate, with no second message', async () => {
      const again = leadgenId();
      graph.lead(formLead(again, { phone: customerPhone }));
      const { result } = await deliverLeadgenWebhook(again);
      expect(result).toMatchObject({ status: 'merged', leadId, autoReply: 'skipped' });
      expect(await attribution(again)).toMatchObject({ leadId, ingestStatus: 'merged', qualityFlags: { duplicate: true }, autoReplyError: 'chat_active' });
      expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
      // The form answers are added to the lead as an object (never as text).
      const lead = await leadRow(leadId);
      expect(Array.isArray(lead.customerData)).toBe(false);
      expect((lead.customerData as any).metaForm.leadgenId).toBe(again);
    });

    it("Meta's test lead is kept as a row with its flags but makes no lead", async () => {
      const test = leadgenId();
      graph.lead(formLead(test, { test: true }));
      const { result } = await deliverLeadgenWebhook(test);
      expect(result).toMatchObject({ status: 'skipped', reason: 'test_lead' });
      expect(await attribution(test)).toMatchObject({ leadId: null, ingestStatus: 'skipped', ingestReason: 'test_lead', qualityFlags: expect.objectContaining({ test: true }) });
    });

    it('a lead Meta cannot hand over yet fails the job so the queue retries it', async () => {
      const missing = leadgenId();
      const before = leadgenJobs.length;
      await messengerWebhook.processWebhook(leadgenWebhook(missing));
      await until(() => leadgenJobs.length > before, 'the leadgen queue job');
      const job = leadgenJobs[leadgenJobs.length - 1];
      expect(job.opts).toMatchObject({ attempts: 5 });
      await expect(leadgenProcessor.process({ name: job.name, data: job.data } as any)).rejects.toThrow(/Could not read lead/);
      expect(await attribution(missing)).toBeUndefined();
    });

    // ── (c) Stage, quote, order and payment → Conversions API ──────────────────────────────

    describe('Conversions API', () => {
      const eventId = (milestone: string) => `lead_ads:${leadId}:${milestone}`;
      let firstPi: string;

      it('Lead goes out once, to the dataset, with the business token and the leadgen id as a number', async () => {
        const { summary, events } = await sendCapi();
        expect(summary).toMatchObject({ sent: 1, failed: 0, blocked: 0, trigger: 'realtime' });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          event_name: 'Lead',
          event_id: eventId('lead'),
          action_source: 'system_generated',
          custom_data: { event_source: 'crm', lead_event_source: 'Leadhood' },
        });
        expect(events[0].custom_data.value).toBeUndefined();
        expect(events[0].user_data.ph).toHaveLength(1);
        const post = graph.calls.filter((c) => c.path === `/${DATASET}/events`).pop()!;
        expect(post.token).toBe(BIZ_TOKEN);
        // The second form of the same person did not hide the lead; the id is sent unquoted.
        expect(String(post.body)).toMatch(/"lead_id":4\d{15}[,}]/);
        expect(JSON.parse(String(post.body)).partner_agent).toBe('Leadhood');

        const again = await sendCapi();
        expect(again.events).toEqual([]);
        expect(again.summary).toMatchObject({ sent: 0 });
      });

      it('stage → Qualified sends "Qualified" once', async () => {
        const jobs = capiJobs.length;
        await moveStage(leadId, 'qualified', 'Qualified');
        await until(() => capiJobs.length > jobs, 'the stage-change signal');
        const { events } = await sendCapi();
        expect(events.map((e) => [e.event_name, e.event_id])).toEqual([['Qualified', eventId('qualified')]]);
        expect((await sendCapi()).events).toEqual([]);
      });

      it('PI sent → InitiateCheckout with the PI total in the PI currency', async () => {
        const [pi] = await db
          .insert(schema.proformaInvoices)
          .values({ organizationId: orgId, leadId, kind: 'proforma', status: 'sent', currency: 'USD', grandTotal: '1250.50', sentAt: new Date(), data: {} } as any)
          .returning({ id: schema.proformaInvoices.id });
        firstPi = pi.id;
        const jobs = capiJobs.length;
        emitter.emit(META_CAPI_SIGNAL_EVENT, { organizationId: orgId, leadId, reason: 'proforma_sent' });
        await until(() => capiJobs.length > jobs, 'the PI signal');
        const { events } = await sendCapi();
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          event_name: 'InitiateCheckout',
          event_id: eventId(`checkout:${firstPi}`),
          custom_data: { value: 1250.5, currency: 'USD', order_id: firstPi },
        });
      });

      it('PI accepted → Purchase with the order value; a payment → AddPaymentInfo with the amount', async () => {
        await db.update(schema.proformaInvoices).set({ status: 'accepted', acceptedAt: new Date(), updatedAt: new Date() } as any).where(eq(schema.proformaInvoices.id, firstPi));
        const accepted = await sendCapi();
        expect(accepted.events).toHaveLength(1);
        expect(accepted.events[0]).toMatchObject({
          event_name: 'Purchase',
          event_id: eventId(`purchase:${firstPi}`),
          custom_data: { value: 1250.5, currency: 'USD', order_id: firstPi },
        });

        const [payment] = await db
          .insert(schema.proformaPayments)
          .values({ organizationId: orgId, proformaId: firstPi, amount: '500', receivedOn: new Date().toISOString().slice(0, 10) } as any)
          .returning({ id: schema.proformaPayments.id });
        await db.update(schema.proformaInvoices).set({ receivedTotal: '500', updatedAt: new Date() } as any).where(eq(schema.proformaInvoices.id, firstPi));
        const paid = await sendCapi();
        expect(paid.events).toHaveLength(1);
        expect(paid.events[0]).toMatchObject({
          event_name: 'AddPaymentInfo',
          event_id: eventId(`payment:${payment.id}`),
          custom_data: { value: 500, currency: 'USD', order_id: payment.id },
        });
        expect((await sendCapi()).events).toEqual([]);
      });

      it('a repeat order is a new Purchase; a send Meta refuses is retried, never doubled', async () => {
        const [second] = await db
          .insert(schema.proformaInvoices)
          .values({ organizationId: orgId, leadId, kind: 'proforma', status: 'accepted', currency: 'INR', grandTotal: '80000', sentAt: new Date(), acceptedAt: new Date(), data: {} } as any)
          .returning({ id: schema.proformaInvoices.id });

        // The batch and the one-by-one retry of both events are refused.
        graph.failCapiPosts(3, '(#2) Service temporarily unavailable');
        const failed = await sendCapi();
        expect(failed.summary).toMatchObject({ sent: 0 });
        expect((failed.summary as { failed?: number }).failed).toBe(2);

        const retried = await sendCapi();
        expect(retried.events.map((e) => [e.event_name, e.event_id, e.custom_data.value, e.custom_data.currency]).sort()).toEqual(
          [
            ['InitiateCheckout', eventId(`checkout:${second.id}`), 80000, 'INR'],
            ['Purchase', eventId(`purchase:${second.id}`), 80000, 'INR'],
          ].sort(),
        );
        expect((await sendCapi()).events).toEqual([]);

        // Everything Meta accepted, once each.
        const accepted = graph.capiEvents.map((e) => e.event_id).filter((id) => id.startsWith(`lead_ads:${leadId}:`));
        expect(new Set(accepted).size).toBe(accepted.length);
        expect(accepted).toHaveLength(7);
      });

      it('the dedupe table holds every event with its value and currency', async () => {
        const rows = await capiRows(leadId);
        expect(rows.every((r) => r.status === 'sent' && r.channel === 'lead_ads')).toBe(true);
        const by = Object.fromEntries(rows.map((r) => [r.milestone, r]));
        expect(Object.keys(by)).toHaveLength(7);
        expect(Object.keys(by)).toEqual(expect.arrayContaining(['lead', 'qualified', `checkout:${firstPi}`, `purchase:${firstPi}`]));
        expect(by.lead).toMatchObject({ eventName: 'Lead', value: null, currency: null });
        expect(by[`purchase:${firstPi}`]).toMatchObject({ eventName: 'Purchase', value: '1250.50', currency: 'USD' });
        expect(rows.filter((r) => r.eventName === 'Purchase')).toHaveLength(2);
        // The refused order events were tried twice.
        expect(Math.max(...rows.map((r) => r.attempts))).toBe(2);

        const status = await capi.getStatus(orgId);
        expect(status).toMatchObject({ enabled: true, realtime: true, datasetId: DATASET });
        expect(status.valueSent30Days).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ eventName: 'Purchase', currency: 'USD', value: 1250.5 }),
            expect.objectContaining({ eventName: 'Purchase', currency: 'INR', value: 80000 }),
          ]),
        );
      });

      it('an old CRM lead that fills a form gets no "Lead" event, but its later stages are sent', async () => {
        const local = phone();
        const [existing] = await db
          .insert(schema.leads)
          .values({ organizationId: orgId, name: 'Walk-in customer', phone: `91${local}`, source: 'manual', stageId: stage.new } as any)
          .returning({ id: schema.leads.id });
        const form = leadgenId();
        graph.lead(formLead(form, { phone: `+91${local}`, name: 'Walk-in customer' }));
        const { result } = await deliverLeadgenWebhook(form);
        expect(result).toMatchObject({ status: 'merged', leadId: existing.id });
        expect((await attribution(form)).qualityFlags).toEqual({ duplicate: true });

        expect((await sendCapi()).events).toEqual([]);
        await moveStage(existing.id, 'qualified', 'Qualified');
        const { events } = await sendCapi();
        expect(events.map((e) => [e.event_name, e.event_id])).toEqual([['Qualified', `lead_ads:${existing.id}:qualified`]]);
      });

      it('a lost ad lead is reported as Disqualified', async () => {
        const form = leadgenId();
        graph.lead(formLead(form, { name: 'Lost Customer' }));
        const { result } = await deliverLeadgenWebhook(form);
        expect(result.status).toBe('created');
        const lead = (await sendCapi()).events;
        expect(lead.map((e) => e.event_id)).toEqual([`lead_ads:${result.leadId}:lead`]);
        await moveStage(result.leadId!, 'lost', 'Lost');
        const { events } = await sendCapi();
        expect(events.map((e) => [e.event_name, e.event_id])).toEqual([['Disqualified', `lead_ads:${result.leadId}:lost`]]);
      });

      it('a lead that did not come from an ad queues nothing', async () => {
        const [manual] = await db
          .insert(schema.leads)
          .values({ organizationId: orgId, name: 'Referral', phone: `91${phone()}`, source: 'manual', stageId: stage.new } as any)
          .returning({ id: schema.leads.id });
        expect(await capiRealtime.signal({ organizationId: orgId, leadId: manual.id, reason: 'stage_changed' })).toEqual({ queued: false, reason: 'not_ad_lead' });
        expect(await capiRealtime.signal({ organizationId: legacyOrgId, reason: 'attribution' })).toEqual({ queued: false, reason: 'off' });
      });
    });
  });
});
