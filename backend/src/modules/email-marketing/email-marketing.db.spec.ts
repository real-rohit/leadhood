import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, eq, inArray } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { EmailMarketingSettingsService } from './services/email-marketing-settings.service.js';
import { EmailTemplatesService } from './services/email-templates.service.js';
import { EmailAudiencesService } from './services/email-audiences.service.js';
import { EmailCampaignsService } from './services/email-campaigns.service.js';
import { EmailCampaignSenderService } from './services/email-campaign-sender.service.js';
import { EmailTrackingService } from './services/email-tracking.service.js';
import { EmailFollowupStepService } from './services/email-followup-step.service.js';
import { DefaultEmailSuppressionCheck } from './services/email-suppression.port.js';

// Needs a migrated scratch/local DB (STATUS_TEST_DATABASE_URL), like the other *.db.spec.ts files.
// The mail transport, the lead list query, the AI and the queue are fakes.
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describeDb('Email marketing (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const orgId = randomUUID();
  const domainId = randomUUID();
  const addressId = randomUUID();
  const leadIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const owner = { organizationId: orgId, userId: null, role: 'owner' };
  const agent = { organizationId: orgId, userId: randomUUID(), role: 'agent' };

  const sent: any[] = [];
  let failNext: string | null = null;
  const mailer = {
    send: jest.fn(async (mail: any) => {
      sent.push(mail);
      const address = mail.to[0].address;
      if (failNext && address === failNext) {
        return { messageId: `m-${sent.length}`, ok: false, results: [{ address, ok: false, via: 'direct', error: '550 5.1.1 user unknown', permanent: true }] };
      }
      return { messageId: `m-${sent.length}@mx.test`, ok: true, results: [{ address, ok: true, via: 'log' }] };
    }),
  };
  // Lead list = every lead of the org with the tag in leadQuery.tag.
  const leadsService = {
    listIds: jest.fn(async (org: string, query: any) => {
      const rows = await db.select({ id: schema.leads.id, tags: schema.leads.tags }).from(schema.leads).where(eq(schema.leads.organizationId, org));
      const ids = rows.filter((r) => !query.tag || (r.tags || []).includes(query.tag)).map((r) => r.id);
      return { ids, total: ids.length };
    }),
  };
  const queued: any[] = [];
  const queue = { add: jest.fn(async (_n: string, data: any, opts: any) => queued.push({ data, opts })) };
  const ai = {
    generateStructured: jest.fn(async () => ({
      subject: 'New lot for {{first_name}}',
      preheader: 'Fresh stock',
      headline: 'New Italian marble',
      sections: [{ heading: 'In stock', body: 'Hello {{first_name|there}},\n\nCome see it.', buttonLabel: 'See photos', buttonUrl: 'https://stone.example.com/lot' }],
      fillIns: [],
    })),
  };

  const settings = new EmailMarketingSettingsService(database);
  const suppression = new DefaultEmailSuppressionCheck(database);
  const templates = new EmailTemplatesService(database);
  const audiences = new EmailAudiencesService(database, leadsService as any, settings, suppression);
  const sender = new EmailCampaignSenderService(database, mailer as any, settings, suppression);
  const campaigns = new EmailCampaignsService(database, settings, audiences, templates, sender, ai as any, queue as any);
  const tracking = new EmailTrackingService(database, audiences, settings);
  const followupStep = new EmailFollowupStepService(database, templates, audiences, sender, settings, suppression);

  beforeAll(async () => {
    process.env.API_PUBLIC_URL = 'https://api.test';
    process.env.FRONTEND_URL = 'https://app.test';
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'emk-' + orgId})`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${agent.userId}, ${'agent-' + orgId + '@team.test'}, 'x', 'Agent')`;
    await db.insert(schema.emailDomains).values({
      id: domainId,
      organizationId: orgId,
      domain: `emk-${orgId.slice(0, 8)}.test`,
      dkimSelector: 'vq',
      dkimPrivateKey: 'x',
      dkimPublicKey: 'y',
    } as any);
    await db.insert(schema.emailAddresses).values({ id: addressId, organizationId: orgId, domainId, address: `news@emk-${orgId.slice(0, 8)}.test`, displayName: 'Stone Expert', kind: 'mailbox' } as any);
    const people = [
      { name: 'Asha Sharma', email: 'asha@buyer.test', tags: ['builders'] },
      { name: 'Ravi Kumar', email: 'RAVI@buyer.test', tags: ['builders'] },
      { name: 'No Mail', email: null, tags: ['builders'] },
      { name: 'Gone Away', email: 'gone@buyer.test', tags: ['builders'] },
    ];
    await db.insert(schema.leads).values(people.map((p, i) => ({ id: leadIds[i], organizationId: orgId, ...p })) as any);
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client`DELETE FROM users WHERE id = ${agent.userId}`;
    await client.end();
  });

  it('settings: footer address is required before sending; agents cannot change settings', async () => {
    await expect(settings.update(agent, { postalAddress: 'x' })).rejects.toThrow(/Agents/);
    const s = await settings.update(owner, { businessName: 'Stone Expert', postalAddress: 'RIICO, Kishangarh', sendRatePerMinute: 2, defaultFromAddressId: addressId });
    expect(s).toMatchObject({ businessName: 'Stone Expert', sendRatePerMinute: 2, defaultFromAddressId: addressId });
    expect((await settings.listFromAddresses(orgId)).map((a) => a.id)).toEqual([addressId]);
  });

  it('audience count applies email, duplicates, unsubscribes and consent', async () => {
    await audiences.setPreference(owner, 'gone@buyer.test', 'unsubscribed', 'manual');
    const count = await audiences.count(orgId, { source: 'tag', leadQuery: { tag: 'builders' } });
    expect(count).toMatchObject({ matched: 4, sendable: 2, skipReasons: { no_email: 1, unsubscribed: 1 } });
    const optIn = await audiences.count(orgId, { source: 'tag', leadQuery: { tag: 'builders' }, consentMode: 'opt_in_only' });
    expect(optIn.sendable).toBe(0);
    await expect(audiences.create(agent, { name: 'x', source: 'tag', leadQuery: { tag: 'builders' } })).rejects.toThrow(/Agents/);
  });

  it('CSV audience: imports, links leads, records consent', async () => {
    const a: any = await audiences.create(owner, {
      name: 'Expo visitors',
      source: 'csv',
      csv: 'email,name,city\nasha@buyer.test,Asha,Jaipur\nnew@visitor.test,Neha,Delhi\nbad,,',
      consentConfirmed: true,
    });
    expect(a.imported).toMatchObject({ added: 2, invalid: 1, linkedToLeads: 1 });
    const c = await audiences.count(orgId, { audienceId: a.id });
    expect(c.sendable).toBe(2);
  });

  let campaignId = '';
  it('draft → test → send: throttled batches, tracking, report', async () => {
    const audience: any = await audiences.create(owner, { name: 'Builders', source: 'tag', leadQuery: { tag: 'builders' } });
    const draft = await campaigns.aiDraftCampaign(agent, { goal: 'Invite builders to see the new marble lot', audienceId: audience.id });
    campaignId = draft.campaign.id;
    expect(draft.campaign).toMatchObject({ status: 'draft', fromAddressId: addressId, subject: 'New lot for {{first_name}}' });
    expect(draft.campaign.problems).toEqual([]);

    // Agents draft and test, but cannot send.
    await expect(campaigns.sendNow(agent, campaignId)).rejects.toThrow(/Agents/);
    const test = await campaigns.testSend(agent, campaignId, { to: ['me@team.test'] });
    expect(test.results[0].ok).toBe(true);
    expect(sent.at(-1).subject).toBe('[Test] New lot for Asha');

    sent.length = 0;
    const started: any = await campaigns.sendNow(owner, campaignId);
    expect(started.status).toBe('sending');
    expect(started.prepared).toMatchObject({ total: 3, sendable: 2 });

    // Rate 2/min: the first batch sends both, the next sends nothing.
    const first = await campaigns.runBatch(orgId, campaignId);
    expect(first).toMatchObject({ sent: 2, remaining: 0, done: true });
    expect(sent.map((m) => m.to[0].address).sort()).toEqual(['asha@buyer.test', 'ravi@buyer.test']);
    const mail = sent.find((m) => m.to[0].address === 'asha@buyer.test');
    expect(mail.subject).toBe('New lot for Asha');
    expect(mail.headers['List-Unsubscribe']).toMatch(/^<https:\/\/api\.test\/api\/public\/email\/u\/[\w-]+>$/);
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(mail.html).toContain('RIICO, Kishangarh');
    expect(mail.html).toMatch(/https:\/\/api\.test\/api\/public\/email\/o\/[\w-]+\.gif/);
    expect((await campaigns.getRow(orgId, campaignId)).status).toBe('sent');

    const [asha] = await db.select().from(schema.emailCampaignRecipients).where(and(eq(schema.emailCampaignRecipients.campaignId, campaignId), eq(schema.emailCampaignRecipients.email, 'asha@buyer.test')));
    await tracking.open(asha.token, 'Mozilla/5.0 (iPhone)');
    const target = await tracking.click(asha.token, 0);
    expect(target).toBe('https://stone.example.com/lot');
    expect(await tracking.click(asha.token, 9)).toBeNull();
    await tracking.unsubscribe(asha.token, 'one_click');
    const replied = await tracking.recordReply({ organizationId: orgId, inReplyTo: `<${asha.messageId}>`, from: 'asha@buyer.test', snippet: 'Price?' });
    expect(replied).toBe(true);

    const report = await campaigns.report(orgId, campaignId);
    expect(report.totals).toMatchObject({ sent: 2, skipped: 1, opened: 1, clicked: 1, unsubscribed: 1, replied: 1 });
    expect(report.rates.openRate).toBe(50);
    expect(report.links[0]).toMatchObject({ url: 'https://stone.example.com/lot', clicks: 1 });

    const timeline = await db.select().from(schema.leadActivities).where(eq(schema.leadActivities.leadId, leadIds[0]));
    expect(timeline.map((t) => t.metadata?.event).sort()).toEqual(['click', 'reply', 'unsubscribe']);
    // The unsubscribe is now on the org list.
    const { unsubscribed } = await audiences.preferences(orgId, ['asha@buyer.test']);
    expect(unsubscribed.has('asha@buyer.test')).toBe(true);
  });

  it('hard bounces are suppressed for the next campaign; pause / resume / cancel', async () => {
    const audience: any = await audiences.create(owner, { name: 'Builders 2', source: 'tag', leadQuery: { tag: 'builders' } });
    const c = await campaigns.create(owner, { name: 'Second', audienceId: audience.id, subject: 'Hi', blocks: [{ type: 'text', body: 'Hello' }] });
    failNext = 'ravi@buyer.test';
    await campaigns.sendNow(owner, c.id);
    // The org already used its 2 mails this minute: nothing goes, the next batch is queued later.
    const throttled = await campaigns.runBatch(orgId, c.id);
    expect(throttled).toMatchObject({ sent: 0, allowance: 0, done: false });
    expect(queued.at(-1).opts.delay).toBe(15_000);
    await settings.update(owner, { sendRatePerMinute: 100 });
    await campaigns.runBatch(orgId, c.id);
    failNext = null;
    const [ravi] = await db.select().from(schema.emailCampaignRecipients).where(and(eq(schema.emailCampaignRecipients.campaignId, c.id), eq(schema.emailCampaignRecipients.email, 'ravi@buyer.test')));
    expect(ravi).toMatchObject({ status: 'failed' });
    expect(ravi.bouncedAt).toBeTruthy();
    const next = await audiences.count(orgId, { audienceId: audience.id });
    expect(next.skipReasons).toMatchObject({ suppressed: 1, unsubscribed: 2 });

    const third = await campaigns.duplicate(owner, c.id);
    await expect(campaigns.schedule(owner, third.id, new Date(Date.now() + 10_000).toISOString())).rejects.toThrow(/minute/);
    const scheduled = await campaigns.schedule(owner, third.id, new Date(Date.now() + 3600_000).toISOString());
    expect(scheduled.status).toBe('scheduled');
    expect(queued.at(-1).opts.delay).toBeGreaterThan(3500_000);
    await campaigns.cancel(owner, third.id);
    expect((await campaigns.getRow(orgId, third.id)).status).toBe('cancelled');
    await campaigns.remove(owner, third.id);
  });

  it('follow-up campaign email step mails a template and refuses unsubscribed leads', async () => {
    const t = await templates.create(owner, { name: 'Follow-up', subject: 'Still looking, {{first_name}}?', blocks: [{ type: 'text', body: 'Hello' }] });
    const [fc] = await db
      .insert(schema.followupCampaigns)
      .values({ organizationId: orgId, name: 'Builders nurture', productSource: 'products', channel: 'email', emailTemplateId: t.id } as any)
      .returning();
    sent.length = 0;
    // Asha unsubscribed above; Ravi bounced; a fresh lead works.
    expect(await followupStep.send({ organizationId: orgId, leadId: leadIds[0], followupCampaignId: fc.id, emailTemplateId: t.id })).toMatchObject({ ok: false, outcome: 'email_unsubscribed' });
    const fresh = randomUUID();
    await db.insert(schema.leads).values({ id: fresh, organizationId: orgId, name: 'Kiran Patel', email: 'kiran@buyer.test' } as any);
    expect(await followupStep.send({ organizationId: orgId, leadId: fresh, followupCampaignId: fc.id, emailTemplateId: t.id })).toEqual({ ok: true, outcome: 'email_sent' });
    expect(sent.at(-1).subject).toBe('Still looking, Kiran?');
    const holders = await db.select().from(schema.emailCampaigns).where(and(eq(schema.emailCampaigns.organizationId, orgId), inArray(schema.emailCampaigns.goal, [`followup_campaign:${fc.id}`])));
    expect(holders).toHaveLength(1);
  });
});
