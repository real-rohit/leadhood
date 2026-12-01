import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import * as schema from '../../core/database/schema/index.js';
import { EmailMarketingSettingsService } from './services/email-marketing-settings.service.js';
import { EmailTemplatesService } from './services/email-templates.service.js';
import { EmailAudiencesService } from './services/email-audiences.service.js';
import { EmailCampaignsService } from './services/email-campaigns.service.js';
import { EmailCampaignSenderService } from './services/email-campaign-sender.service.js';
import { DefaultEmailSuppressionCheck } from './services/email-suppression.port.js';
import { ColdEmailService } from './services/cold-email.service.js';
import { COLD_STOP_REASONS } from './utils/cold-email.util.js';

// Needs a migrated scratch/local DB (STATUS_TEST_DATABASE_URL), like the other *.db.spec.ts files.
// The mail transport, the AI and the queue are fakes; only Date is faked (the send window).
const url = process.env.STATUS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

// 2026-11-16 is a Monday; 05:00 UTC = 10:30 in India (the org's default time zone).
const MONDAY_1030_IST = new Date('2026-11-16T05:00:00Z');
const SUNDAY_1130_IST = new Date('2026-11-15T06:00:00Z');
const THURSDAY_1030_IST = new Date('2026-11-19T05:00:00Z');

describeDb('Cold email to a Prospecting list (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const orgId = randomUUID();
  const ownerId = randomUUID();
  const mainDomainId = randomUUID();
  const coldDomainId = randomUUID();
  const mainAddressId = randomUUID();
  const coldAddressId = randomUUID();
  const listId = randomUUID();
  const owner = { organizationId: orgId, userId: ownerId, role: 'owner' };
  const manager = { organizationId: orgId, userId: null, role: 'manager' };

  const sent: any[] = [];
  const mailer = {
    send: jest.fn(async (mail: any) => {
      sent.push(mail);
      return { messageId: `m-${sent.length}@mx.test`, ok: true, results: [{ address: mail.to[0].address, ok: true, via: 'log' }] };
    }),
  };
  const queued: any[] = [];
  const queue = { add: jest.fn(async (_n: string, data: any, opts: any) => queued.push({ data, opts })) };

  const settings = new EmailMarketingSettingsService(database);
  const suppression = new DefaultEmailSuppressionCheck(database);
  const templates = new EmailTemplatesService(database);
  const audiences = new EmailAudiencesService(database, {} as any, settings, suppression);
  const cold = new ColdEmailService(database, settings);
  const sender = new EmailCampaignSenderService(database, mailer as any, settings, suppression, cold);
  const campaigns = new EmailCampaignsService(database, settings, audiences, templates, sender, {} as any, queue as any, cold);

  const setNow = (d: Date) => jest.setSystemTime(d);
  let audienceId = '';
  let campaignId = '';

  beforeAll(async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'hrtime', 'performance'] });
    setNow(MONDAY_1030_IST);
    delete process.env.COLD_EMAIL_SENDING;
    process.env.API_PUBLIC_URL = 'https://api.test';
    process.env.FRONTEND_URL = 'https://app.test';
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'cold-' + orgId})`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${ownerId}, ${'owner-' + orgId + '@team.test'}, 'x', 'Owner One')`;
    const tag = orgId.slice(0, 8);
    await db.insert(schema.emailDomains).values([
      { id: mainDomainId, organizationId: orgId, domain: `main-${tag}.test`, dkimSelector: 'vq', dkimPrivateKey: 'x', dkimPublicKey: 'y' },
      { id: coldDomainId, organizationId: orgId, domain: `mail-${tag}.test`, dkimSelector: 'vq', dkimPrivateKey: 'x', dkimPublicKey: 'y' },
    ] as any);
    await db.insert(schema.emailAddresses).values([
      { id: mainAddressId, organizationId: orgId, domainId: mainDomainId, address: `sales@main-${tag}.test`, kind: 'mailbox' },
      { id: coldAddressId, organizationId: orgId, domainId: coldDomainId, address: `asha@mail-${tag}.test`, displayName: 'Asha', kind: 'mailbox' },
    ] as any);
    await settings.update(owner, { businessName: 'Stone Expert', postalAddress: 'RIICO, Kishangarh', sendRatePerMinute: 600 });
    await db.insert(schema.prospectLists).values({ id: listId, organizationId: orgId, name: 'Pune builders', filters: { titles: ['Owner'] }, status: 'ready' } as any);
    // 22 people with a usable email, one without.
    await db.insert(schema.prospects).values([
      ...Array.from({ length: 22 }, (_, i) => ({
        organizationId: orgId,
        listId,
        providerRef: `p${i}`,
        name: `Person${i} Builder`,
        title: 'Head of Purchase',
        company: `Builder ${i}`,
        email: `p${i}@builder${i}.test`,
        emailStatus: 'valid',
        stage: 'verified',
      })),
      { organizationId: orgId, listId, providerRef: 'none', name: 'No Mail', stage: 'no_email' },
    ] as any);
  });

  afterAll(async () => {
    jest.useRealTimers();
    delete process.env.COLD_EMAIL_SENDING;
    await client`DELETE FROM organizations WHERE id = ${orgId}`;
    await client`DELETE FROM users WHERE id = ${ownerId}`;
    await client.end();
  });

  it('a prospect list is an audience of its usable emails, with title and company to merge', async () => {
    const a: any = await audiences.create(manager, { name: 'Pune builders', source: 'prospect_list', prospectListId: listId });
    audienceId = a.id;
    const c = await audiences.count(orgId, { audienceId });
    expect(c).toMatchObject({ matched: 22, sendable: 22 });
    await expect(audiences.create(manager, { name: 'x', source: 'prospect_list', prospectListId: randomUUID() })).rejects.toThrow('Prospect list not found');
  });

  it('a normal campaign may not mail a prospect list', async () => {
    const c = await campaigns.create(manager, { name: 'Newsletter', audienceId, subject: 'Hi', blocks: [{ type: 'text', body: 'Hi' }] });
    expect(c.problems).toContain('prospect_audience_cold_only');
  });

  it('a cold campaign lists every missing switch, and does not start while the server switch is off', async () => {
    const c = await campaigns.create(manager, {
      name: 'Pune intro',
      kind: 'cold',
      audienceId,
      fromAddressId: mainAddressId,
      subject: 'Marble for {{company}}',
      blocks: [
        { type: 'text', body: 'Hi {{first_name}}, as {{title}} at {{company}} you may like our Makrana lot.' },
        { type: 'image', imageUrl: 'https://x.test/a.png' },
      ],
      steps: [
        { afterDays: 3, blocks: [{ type: 'text', body: 'Just checking in, {{first_name}}.' }] },
        { afterDays: 4, subject: 'Last note', blocks: [{ type: 'text', body: 'Closing the loop.' }] },
      ],
    });
    campaignId = c.id;
    expect(c.kind).toBe('cold');
    expect(c.steps).toHaveLength(2);
    expect(c.problems).toEqual(expect.arrayContaining(['cold_not_enabled', 'cold_domain', 'cold_blocks', 'cold_sending_off']));

    await expect(cold.update(manager, { enabled: true, confirm: true })).rejects.toThrow('Only the owner');
    await expect(cold.update(owner, { enabled: true })).rejects.toThrow('lawful basis');
    const st = await cold.update(owner, { enabled: true, confirm: true });
    expect(st).toMatchObject({ enabled: true, confirmedByName: 'Owner One', sendingOn: false });
    await cold.setDomainCold(owner, coldDomainId, true);
    const fixed = await campaigns.update(manager, campaignId, {
      fromAddressId: coldAddressId,
      blocks: [{ type: 'text', body: 'Hi {{first_name}}, as {{title}} at {{company}} you may like our Makrana lot.' }],
    });
    expect(fixed.problems).toEqual(['cold_sending_off']);
    await expect(campaigns.sendNow(owner, campaignId)).rejects.toThrow(/not ready/);
    expect(sent).toHaveLength(0);
  });

  it('with the server switch on: warm-up cap of 20 a day, inside the window only', async () => {
    process.env.COLD_EMAIL_SENDING = 'on';
    expect((await campaigns.get(orgId, campaignId)).problems).toEqual([]);
    await campaigns.sendNow(owner, campaignId);
    const first = await campaigns.runBatch(orgId, campaignId);
    expect(first).toMatchObject({ sent: 20 });
    expect(sent).toHaveLength(20);
    expect(sent[0].from.address).toMatch(/^asha@mail-/);
    expect(sent[0].subject).toMatch(/^Marble for Builder \d+$/);
    expect(sent[0].text).toMatch(/as Head of Purchase at Builder/);
    // Cap reached: nothing more today, come back tomorrow.
    const capped = await campaigns.runBatch(orgId, campaignId);
    expect(capped).toMatchObject({ sent: 0 });
    expect((capped as any).waitMs).toBeGreaterThan(0);
    // Sunday: outside the window.
    setNow(SUNDAY_1130_IST);
    expect(await campaigns.runBatch(orgId, campaignId)).toMatchObject({ sent: 0 });
    setNow(MONDAY_1030_IST);
  });

  it('follow-ups go out when due, in the same thread, and stop for whoever replied', async () => {
    // Tuesday: the last 2 first mails go out (new day, cap again).
    setNow(new Date('2026-11-17T05:00:00Z'));
    expect(await campaigns.runBatch(orgId, campaignId)).toMatchObject({ sent: 2 });
    const firstReply = (await db
      .select()
      .from(schema.emailCampaignRecipients)
      .where(and(eq(schema.emailCampaignRecipients.campaignId, campaignId), isNotNull(schema.emailCampaignRecipients.nextStepAt)))
      // A Monday mail (its follow-up is due Thursday), not one of Tuesday's.
      .orderBy(asc(schema.emailCampaignRecipients.nextStepAt)))[0];
    await db.update(schema.emailCampaignRecipients).set({ repliedAt: new Date() }).where(eq(schema.emailCampaignRecipients.id, firstReply.id));

    // Thursday: the Monday mails are 3 days old; 19 follow-ups due (one replied), cap 20.
    setNow(THURSDAY_1030_IST);
    const before = sent.length;
    const r = await campaigns.runBatch(orgId, campaignId);
    expect(r).toMatchObject({ sent: 19 });
    const followups = sent.slice(before);
    expect(followups.every((m) => m.subject.startsWith('Re: Marble for'))).toBe(true);
    expect(followups.some((m) => m.to[0].address === firstReply.email)).toBe(false);
    expect((await campaigns.get(orgId, campaignId)).status).toBe('sending');
  });

  it('a spam report pauses the campaign; so does the server switch going off', async () => {
    const [rcpt] = await db.select().from(schema.emailCampaignRecipients).where(eq(schema.emailCampaignRecipients.campaignId, campaignId)).limit(1);
    await db.insert(schema.emailCampaignEvents).values({ campaignId, recipientId: rcpt.id, organizationId: orgId, type: 'complaint' } as any);
    setNow(new Date('2026-11-20T05:00:00Z'));
    await campaigns.runBatch(orgId, campaignId);
    let c = await campaigns.get(orgId, campaignId);
    expect(c).toMatchObject({ status: 'paused', lastError: COLD_STOP_REASONS.complaint });

    await db.delete(schema.emailCampaignEvents).where(eq(schema.emailCampaignEvents.campaignId, campaignId));
    await campaigns.resume(owner, campaignId);
    delete process.env.COLD_EMAIL_SENDING;
    const before = sent.length;
    await campaigns.runBatch(orgId, campaignId);
    c = await campaigns.get(orgId, campaignId);
    expect(c).toMatchObject({ status: 'paused', lastError: COLD_STOP_REASONS.sendingOff });
    expect(sent.length).toBe(before);
  });

  it('the status card shows the sender warm-up', async () => {
    const st = await cold.status(orgId);
    expect(st.domains.find((d) => d.id === coldDomainId)?.cold).toBe(true);
    // Friday: 4 days after the first cold mail, the warm-up allows 30 a day.
    expect(st.senders).toEqual([expect.objectContaining({ id: coldAddressId, capToday: 30, ready: true })]);
    expect(st.senders[0].warmupStartedAt).toBeTruthy();
  });
});
