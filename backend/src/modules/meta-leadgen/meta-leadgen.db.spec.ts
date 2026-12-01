import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { MetaAdsSyncService } from '../meta-ads/meta-ads-sync.service.js';
import type { MetaLeadAdsLead } from '../meta-ads/meta-ads.types.js';
import { MetaLeadgenService } from './meta-leadgen.service.js';
import { readLeadFormSettings } from './meta-leadgen.util.js';

// Needs a migrated local DB with migration 0320 applied (META_LEADGEN_TEST_DATABASE_URL).
const url = process.env.META_LEADGEN_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Meta lead form → CRM lead (database)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const orgId = randomUUID();
  const instanceId = randomUUID();
  const a = schema.metaAdAttributions;

  let settings = readLeadFormSettings({ createLeads: true });
  const routing = { onLeadCreated: jest.fn(async () => null) };
  const eventBus = { dispatch: jest.fn(async () => undefined) };
  const realtime = { emitToOrganization: jest.fn() };
  const inbox = { sendMessage: jest.fn(async () => ({ id: 'm1' })) };
  const templateSend = { send: jest.fn(async () => ({})) };
  const queue = { add: jest.fn(async () => undefined) };
  const graph = { getLead: jest.fn() };
  const settingsSvc = {
    context: async () => ({ settings, defaultCountryCode: '91' }),
    pageIdFor: async () => 'P1',
    organizationsForPage: async () => [orgId],
    resolveLeadsToken: async () => ['token'],
  };
  const sync = new MetaAdsSyncService({ db } as any, {} as any, { sendPending: async () => null } as any);
  const svc = new MetaLeadgenService(
    { db } as any,
    settingsSvc as any,
    graph as any,
    sync,
    eventBus as any,
    realtime as any,
    routing as any,
    inbox as any,
    templateSend as any,
    queue as any,
  );

  let seq = 0;
  const phone = () => `98${String(Date.now()).slice(-6)}${String(++seq).padStart(2, '0')}`;
  const formLead = (over: Partial<MetaLeadAdsLead> & { phone?: string; name?: string } = {}): MetaLeadAdsLead => ({
    id: `9${Date.now()}${++seq}`,
    created_time: new Date().toISOString(),
    form_id: 'F1',
    ad_id: 'AD1',
    ad_name: 'Marble ad',
    campaign_id: 'C1',
    campaign_name: 'Diwali',
    is_organic: false,
    field_data: [
      { name: 'full_name', values: [over.name ?? 'Ravi Kumar'] },
      { name: 'phone_number', values: [over.phone ?? `+91${phone()}`] },
      { name: 'email', values: ['ravi@example.com'] },
      { name: 'your_site?', values: ['villa'] },
    ],
    ...over,
  });
  const row = async (leadgenId: string) => {
    const [r] = await db.select().from(a).where(and(eq(a.organizationId, orgId), eq(a.metaLeadId, leadgenId)));
    return r;
  };
  const orgLeads = () => db.select().from(schema.leads).where(eq(schema.leads.organizationId, orgId));

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'leadgen-' + orgId})`;
    await db.insert(schema.leadStages).values({ organizationId: orgId, name: 'New', order: 0 } as any);
    // The owner's form mapping (Meta Ads → Lead forms): this question is saved as the project type.
    await db.insert(schema.metaAdsConnections).values({
      organizationId: orgId,
      metadata: { formMapping: { F1: { 'your_site?': { field: 'project_type', answers: { villa: 'Villa' } } } } },
    } as any);
    await db.insert(schema.whatsappInstances).values({
      id: instanceId,
      organizationId: orgId,
      name: 'Sales',
      provider: 'evolution',
      providerInstanceId: `leadgen-${instanceId}`,
      status: 'CONNECTED',
    } as any);
  });
  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client.end();
  });
  beforeEach(() => {
    settings = readLeadFormSettings({ createLeads: true });
    jest.clearAllMocks();
  });

  it('creates the lead, its chat and the attribution row; routing and lead.created run once', async () => {
    const lead = formLead();
    const result = await svc.ingestLead(orgId, lead, { source: 'webhook', pageId: 'P1' });
    expect(result.status).toBe('created');

    const [crm] = await db.select().from(schema.leads).where(eq(schema.leads.id, result.leadId!));
    expect(crm).toMatchObject({ name: 'Ravi Kumar', source: 'meta_form', email: 'ravi@example.com' });
    expect(crm.phone).toMatch(/^91[6-9]\d{9}$/);
    expect(crm.conversationId).toBeTruthy();
    expect((crm.customerData as any).metaForm.answers).toEqual({ 'your_site?': 'villa' });

    const [state] = await db.select().from(schema.leadStates).where(eq(schema.leadStates.leadId, crm.id));
    expect((state.facts as any).project_type).toBe('Villa');

    const attribution = await row(lead.id);
    expect(attribution).toMatchObject({
      leadId: crm.id,
      ingestStatus: 'created',
      ingestSource: 'webhook',
      pageId: 'P1',
      adName: 'Marble ad',
      campaignName: 'Diwali',
      qualityFlags: {},
      autoReplyStatus: 'skipped',
      autoReplyError: 'off',
    });
    expect(routing.onLeadCreated).toHaveBeenCalledTimes(1);
    expect(eventBus.dispatch).toHaveBeenCalledWith('lead.created', expect.objectContaining({ leadId: crm.id, source: 'meta_form' }));
    const tasks = await db.select().from(schema.tasks).where(eq(schema.tasks.leadId, crm.id));
    expect(tasks).toHaveLength(0);
  });

  it('webhook then poll for the same leadgen id: one lead, the second is a duplicate', async () => {
    const lead = formLead();
    const before = (await orgLeads()).length;
    const first = await svc.ingestLead(orgId, lead, { source: 'webhook' });
    const second = await svc.ingestLead(orgId, lead, { source: 'poll' });
    expect(first.status).toBe('created');
    expect(second).toMatchObject({ status: 'duplicate', leadId: first.leadId });
    expect((await orgLeads()).length).toBe(before + 1);
    expect(routing.onLeadCreated).toHaveBeenCalledTimes(1);
  });

  it('webhook and poll at the same moment still make one lead', async () => {
    const lead = formLead();
    const before = (await orgLeads()).length;
    const results = await Promise.all([
      svc.ingestLead(orgId, lead, { source: 'webhook' }),
      svc.ingestLead(orgId, lead, { source: 'poll' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['created', 'duplicate']);
    expect((await orgLeads()).length).toBe(before + 1);
  });

  it('merges into the open lead with the same phone and keeps its ad source', async () => {
    const local = phone();
    const [existing] = await db
      .insert(schema.leads)
      .values({ organizationId: orgId, name: 'Ravi (WhatsApp)', phone: `91${local}`, source: 'meta_ctwa' } as any)
      .returning();
    const lead = formLead({ phone: `0${local}` });
    const result = await svc.ingestLead(orgId, lead, { source: 'webhook' });
    expect(result).toMatchObject({ status: 'merged', leadId: existing.id });
    const [crm] = await db.select().from(schema.leads).where(eq(schema.leads.id, existing.id));
    expect(crm.name).toBe('Ravi (WhatsApp)');
    expect(crm.source).toBe('meta_ctwa');
    expect(crm.email).toBe('ravi@example.com');
    expect(crm.conversationId).toBeTruthy();
    expect((await row(lead.id)).qualityFlags).toEqual({ duplicate: true });
    expect(routing.onLeadCreated).not.toHaveBeenCalled();
  });

  it('a second form from the same person joins the first lead', async () => {
    const number = `+91${phone()}`;
    const first = await svc.ingestLead(orgId, formLead({ phone: number }), { source: 'webhook' });
    const again = formLead({ phone: number });
    const second = await svc.ingestLead(orgId, again, { source: 'webhook' });
    expect(second).toMatchObject({ status: 'merged', leadId: first.leadId });
    expect((await row(again.id)).qualityFlags).toEqual({ duplicate: true });
  });

  it("skips Meta's test lead but keeps the row with its flags", async () => {
    const lead = formLead({
      is_organic: true,
      field_data: [
        { name: 'full_name', values: ['<test lead: dummy data for full_name>'] },
        { name: 'phone_number', values: ['<test lead: dummy data for phone_number>'] },
      ],
    });
    const before = (await orgLeads()).length;
    const result = await svc.ingestLead(orgId, lead, { source: 'webhook' });
    expect(result).toMatchObject({ status: 'skipped', reason: 'test_lead' });
    expect((await orgLeads()).length).toBe(before);
    expect(await row(lead.id)).toMatchObject({
      leadId: null,
      ingestStatus: 'skipped',
      ingestReason: 'test_lead',
      qualityFlags: { test: true, organic: true, invalidPhone: true, noContact: true },
    });
  });

  it('with lead creation off it only links (old behaviour) and can be created later', async () => {
    settings = readLeadFormSettings({ createLeads: false });
    const lead = formLead();
    const before = (await orgLeads()).length;
    expect((await svc.ingestLead(orgId, lead, { source: 'webhook' })).status).toBe('not_linked');
    expect((await orgLeads()).length).toBe(before);
    expect((await row(lead.id)).ingestStatus).toBeNull();

    settings = readLeadFormSettings({ createLeads: true });
    graph.getLead.mockClear();
    const [fromPoll] = await svc.handleReceived({ leadgenId: lead.id, source: 'poll', organizationId: orgId, pageId: 'P1', formId: 'F1' });
    expect(fromPoll.status).toBe('created');
    // The poll reuses the saved payload: no extra Graph call.
    expect(graph.getLead).not.toHaveBeenCalled();
  });

  it('webhook event: reads the lead from Meta and routes it by page id', async () => {
    const lead = formLead();
    graph.getLead.mockResolvedValueOnce(lead);
    const [result] = await svc.handleReceived({ leadgenId: lead.id, source: 'webhook', pageId: 'P1', formId: 'F1' });
    expect(graph.getLead).toHaveBeenCalledWith(lead.id, 'token');
    expect(result).toMatchObject({ organizationId: orgId, status: 'created' });
  });

  it('auto-reply: sent once to a fresh lead, never on top of an active chat', async () => {
    settings = readLeadFormSettings({
      createLeads: true,
      autoReply: { enabled: true, whatsappInstanceId: instanceId, text: 'Hi {{name}}, thanks for your enquiry.' },
    });
    const number = `+91${phone()}`;
    const lead = formLead({ phone: number });
    const result = await svc.ingestLead(orgId, lead, { source: 'webhook' });
    expect(result.autoReply).toBe('queued');
    expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
    expect(inbox.sendMessage).toHaveBeenCalledWith(
      orgId,
      'system',
      expect.any(String),
      'Hi Ravi, thanks for your enquiry.',
      expect.objectContaining({ source: 'meta_lead_form_auto_reply' }),
      `leadgen-${instanceId}`,
    );

    // The customer and the team are now chatting: a second form must not send again.
    const [crm] = await db.select().from(schema.leads).where(eq(schema.leads.id, result.leadId!));
    await db.insert(schema.messages).values({ organizationId: orgId, conversationId: crm.conversationId!, senderType: 'customer', content: 'Hello' } as any);
    const again = formLead({ phone: number });
    const second = await svc.ingestLead(orgId, again, { source: 'webhook' });
    expect(second).toMatchObject({ status: 'merged', autoReply: 'skipped' });
    expect((await row(again.id)).autoReplyError).toBe('chat_active');
    expect(inbox.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('backfill: dry run changes nothing, the real run creates without an auto-reply', async () => {
    settings = readLeadFormSettings({ createLeads: false, autoReply: { enabled: true, whatsappInstanceId: instanceId, text: 'Hi' } });
    const lead = formLead();
    const g = graph as any;
    g.listLeadgenForms = jest.fn(async () => [{ id: 'F1' }]);
    g.listFormLeads = jest.fn(async () => [lead]);
    const before = (await orgLeads()).length;

    const dry = await svc.importFormLeads(orgId, {});
    expect(dry).toMatchObject({ ok: true, dryRun: true, counts: expect.objectContaining({ create: 1 }) });
    expect((await orgLeads()).length).toBe(before);
    expect(await row(lead.id)).toBeUndefined();

    const real = await svc.importFormLeads(orgId, { dryRun: false });
    expect(real).toMatchObject({ ok: true, dryRun: false, counts: expect.objectContaining({ create: 1 }) });
    expect((await orgLeads()).length).toBe(before + 1);
    expect(await row(lead.id)).toMatchObject({ ingestStatus: 'created', ingestSource: 'backfill', autoReplyError: 'not_new_submission' });
    expect(inbox.sendMessage).not.toHaveBeenCalled();

    const rerun = await svc.importFormLeads(orgId, { dryRun: false });
    expect(rerun).toMatchObject({ counts: expect.objectContaining({ alreadyDone: 1, create: 0 }) });
    expect((await orgLeads()).length).toBe(before + 1);
  });
});
