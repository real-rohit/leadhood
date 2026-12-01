import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import Redis from 'ioredis';
import { ConflictException } from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { SitesService } from './sites.service.js';
import { SiteFormsService } from './site-forms.service.js';
import { SiteLandingService } from './site-landing.service.js';
import { SiteDomainService } from './site-domain.service.js';
import type { DnsResolver } from './site-domain.util.js';

// Explicit, fully migrated test DB + a Redis (db 14 is flushed!) only.
const url = process.env.SITES_TEST_DATABASE_URL;
const redisUrl = process.env.SITES_TEST_REDIS_URL_FORMS || 'redis://127.0.0.1:6379/14';
const describeDb = url ? describe : describe.skip;

describeDb('Website forms, landing pages and extra domains (database + redis)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const redisClient = new Redis(redisUrl, { maxRetriesPerRequest: 1 });
  const redis = {
    getClient: () => redisClient,
    get: (k: string) => redisClient.get(k),
    set: (k: string, v: string, ttl?: number) => (ttl ? redisClient.set(k, v, 'EX', ttl) : redisClient.set(k, v)),
  };
  const leadsService = { create: jest.fn() };
  const sites = new SitesService(
    { db } as any,
    redis as any,
    { getPublicUrl: (k: string) => `https://cdn.test/${k}` } as any,
    { get: () => 'test-secret-for-previews-1234567890' } as any,
    leadsService as any,
  );
  const forms = new SiteFormsService({ db } as any, redis as any, sites, leadsService as any);
  const ai = { generateStructured: jest.fn() };
  const content = { buildContext: jest.fn().mockResolvedValue({ facts: [{ id: 'f1', kind: 'product', label: 'Granite' }] }) };
  const landing = new SiteLandingService({ db } as any, sites, forms, ai as any, content as any);
  const domains = new SiteDomainService({ db } as any, redis as any);

  const orgId = randomUUID();
  const otherOrgId = randomUUID();
  const agentId = randomUUID();
  const owner = { userId: null, role: 'owner' };
  const sub = `forms-${orgId.slice(0, 8)}`;
  let siteId = '';
  let leadSeq = 0;
  const env = { ...process.env };

  beforeAll(async () => {
    process.env.SITES_ROOT_DOMAIN = 'ventaiq.test';
    delete process.env.CUSTOM_DOMAINS_TRAEFIK_SERVICE;
    await redisClient.flushdb();
    await client`INSERT INTO organizations (id, slug) VALUES (${orgId}, ${'f-' + orgId}), (${otherOrgId}, ${'f-' + otherOrgId})`;
    await client`INSERT INTO users (id, email, name, password_hash) VALUES (${agentId}, ${agentId + '@t.in'}, 'Agent A', 'x')`;
    await client`INSERT INTO organization_memberships (user_id, organization_id, role) VALUES (${agentId}, ${orgId}, 'agent')`;
    const [site] = await client`INSERT INTO sites (organization_id, subdomain, status, published_at, contact)
      VALUES (${orgId}, ${sub}, 'published', now(), '{"whatsapp":"919800000000"}'::jsonb) RETURNING id`;
    siteId = site.id;
    await client`INSERT INTO sites (organization_id, subdomain) VALUES (${otherOrgId}, ${'other-' + otherOrgId.slice(0, 8)})`;
    await client`INSERT INTO site_pages (site_id, organization_id, slug, title, blocks, published_blocks)
      VALUES (${siteId}, ${orgId}, '', 'Home', '[{"id":"hero-1","type":"hero","heading":"Hi"}]'::jsonb, '[{"id":"hero-1","type":"hero","heading":"Hi"}]'::jsonb)`;
    leadsService.create.mockImplementation(async (org: string, _by: unknown, dto: any) => {
      if (dto.phone === '9800000099') throw new ConflictException('taken');
      const [row] = await client`INSERT INTO leads (organization_id, name, phone, email, source, tags, assigned_user_id, customer_data)
        VALUES (${org}, ${dto.name}, ${dto.phone ?? null}, ${dto.email ?? null}, ${dto.source}, ${JSON.stringify(dto.tags ?? [])}::jsonb, ${dto.assignedUserId ?? null}, ${JSON.stringify(dto.customerData)}::jsonb) RETURNING id`;
      leadSeq++;
      return row;
    });
  });

  afterAll(async () => {
    process.env = env;
    await client`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
    await client`DELETE FROM users WHERE id = ${agentId}`;
    await client.end();
    await redisClient.flushdb();
    redisClient.disconnect();
  });

  let formId = '';
  let pageId = '';

  it('builds a form with routing to a member of this workspace only', async () => {
    await expect(forms.create(orgId, null, { name: 'Bad', fields: [{ label: 'City' }] })).rejects.toThrow('phone or email');
    await expect(
      forms.create(orgId, null, { name: 'Bad', routing: { assign: 'agent', agentId: randomUUID() } }),
    ).rejects.toThrow('not in this workspace');
    const form = await forms.create(orgId, null, {
      name: 'Diwali offer',
      fields: [
        { label: 'Name', mapTo: 'name', required: true },
        { label: 'Phone', type: 'phone', required: true },
        { label: 'City', type: 'select', options: ['Jaipur', 'Ajmer'] },
      ],
      settings: { thankYouMessage: 'Thanks! We call you today.' },
      routing: { tags: ['diwali'], assign: 'agent', agentId },
    });
    formId = form.id;
    expect(form.routing).toMatchObject({ assign: 'agent', agentId, tags: ['diwali'] });
    await expect(forms.get(otherOrgId, formId)).rejects.toThrow('Form not found');
  });

  it('makes a landing page from a goal (template when the AI fails) and publishes it on its own', async () => {
    ai.generateStructured.mockRejectedValueOnce(new Error('no key'));
    const page = await landing.generate(orgId, null, { goal: 'Granite kitchen tops in Jaipur', formId, utmSource: 'qr' });
    pageId = page.id;
    expect(page).toMatchObject({ live: false, usedAi: false, campaign: { formId, utmSource: 'qr' } });
    expect(page.blocks.map((b: any) => b.type)).toContain('form');
    expect(page.campaignUrl).toContain('utm_source=qr');
    // Draft: not public yet.
    await expect(sites.publicPage(sub, page.path)).rejects.toThrow('Page not found');
    await expect(landing.publish(orgId, pageId, { userId: null, role: 'agent' })).rejects.toThrow('Only the owner or an admin');
    const live = await landing.publish(orgId, pageId, owner);
    expect(live.live).toBe(true);
    const pub = await sites.publicPage(sub, page.path);
    expect(pub.landing).toBe(true);
    expect(Object.keys(pub.forms ?? {})).toEqual([formId]);
    expect((pub.forms as any)[formId].routing).toBeUndefined();
  });

  it('turns a submission into a routed lead with UTM tags, and drops spam', async () => {
    const path = (await landing.get(orgId, pageId)).path;
    expect(await forms.submit(sub, formId, { answers: { name: 'x' }, website: 'spam.biz' }, { ip: '1.1.1.1' })).toEqual({ ok: true });
    await expect(forms.submit(sub, formId, { answers: { name: 'Asha' }, path }, { ip: '1.1.1.2' })).rejects.toThrow('Phone is required');
    const ok = await forms.submit(
      sub,
      formId,
      { answers: { name: 'Asha', phone: '98290 12345', city: 'Jaipur' }, path, utm: { utm_campaign: 'diwali' } },
      { ip: '1.1.1.3', host: 'shop.company.in' },
    );
    expect(ok).toEqual({ ok: true, thankYouMessage: 'Thanks! We call you today.', redirectUrl: null });
    const [lead] = await client`SELECT * FROM leads WHERE organization_id = ${orgId} AND phone = '9829012345'`;
    expect(lead).toMatchObject({ assigned_user_id: agentId, source: 'website', tags: ['diwali'] });
    expect(lead.customer_data).toMatchObject({ utm: { source: 'qr', campaign: 'diwali' }, landingPage: path, websiteAnswers: { City: 'Jaipur' } });
    // A phone that already has a lead: still recorded, as existing.
    await forms.submit(sub, formId, { answers: { name: 'B', phone: '9800000099' }, path }, { ip: '1.1.1.4' });
    const subs = await client`SELECT outcome, host FROM site_form_submissions WHERE form_id = ${formId} ORDER BY created_at`;
    expect(subs.map((s) => s.outcome)).toEqual(['new', 'existing']);
    expect(subs[0].host).toBe('shop.company.in');
  });

  it('rate limits one visitor', async () => {
    const path = (await landing.get(orgId, pageId)).path;
    for (let i = 0; i < 5; i++)
      await forms.submit(sub, formId, { answers: { name: `R${i}`, phone: `98000001${i}0` }, path }, { ip: '9.9.9.9' });
    await expect(
      forms.submit(sub, formId, { answers: { name: 'R6', phone: '9800000160' }, path }, { ip: '9.9.9.9' }),
    ).rejects.toThrow('Too many messages');
  });

  it('shows all submissions to the owner and only their own leads to an agent; counts conversion', async () => {
    const all = await forms.submissions(orgId, owner, { formId });
    expect(all.total).toBe(7);
    const mine = await forms.submissions(orgId, { userId: agentId, role: 'agent' }, { formId });
    // Every new lead went to the agent; the existing-phone one has no lead here.
    expect(mine.total).toBe(6);
    const other = await forms.submissions(orgId, { userId: randomUUID(), role: 'agent' }, {});
    expect(other.total).toBe(0);
    const path = (await landing.get(orgId, pageId)).path;
    await client`INSERT INTO site_daily_stats (site_id, organization_id, day, path, kind, count) VALUES (${siteId}, ${orgId}, current_date, ${path}, 'view', 70)`;
    const conv = await forms.conversion(orgId, 30);
    expect(conv.forms.find((f) => f.formId === formId)).toMatchObject({ submissions: 7, views: 70, rate: 10 });
    expect(conv.pages.find((p) => p.pageId === pageId)).toMatchObject({ submissions: 7, views: 70, rate: 10 });
  });

  it('closes an archived form and lets only owners delete it', async () => {
    await forms.update(orgId, formId, { status: 'archived' });
    await expect(forms.submit(sub, formId, { answers: { name: 'Z', phone: '9811111111' } }, { ip: '2.2.2.2' })).rejects.toThrow('no longer open');
    await expect(forms.remove(orgId, formId, 'agent')).rejects.toThrow('Only the owner or an admin');
    await forms.remove(orgId, formId, 'owner');
    const [{ n }] = await client`SELECT count(*)::int AS n FROM site_form_submissions WHERE site_id = ${siteId}`;
    expect(n).toBe(7); // submissions are kept
  });

  it('adds extra domains: one site per domain, a landing page at the root', async () => {
    const extra = `offer-${orgId.slice(0, 8)}.company.in`;
    let cname: string[] = [];
    const resolver: DnsResolver = {
      cname: (h) => Promise.resolve(h === extra ? cname : []),
      a: () => Promise.resolve([]),
      txt: () => Promise.resolve([]),
    };
    domains.resolver = resolver;
    await expect(domains.addDomain(orgId, extra, 'agent')).rejects.toThrow('Only the owner or an admin');
    const added = await domains.addDomain(orgId, extra, 'owner', pageId);
    expect(added).toMatchObject({ domain: extra, status: 'waiting_dns', dns: { cname: { value: `${sub}.ventaiq.test` } } });
    expect(added.page?.id).toBe(pageId);
    await expect(domains.addDomain(otherOrgId, extra, 'owner')).rejects.toThrow();
    await expect(domains.byHost(extra)).rejects.toThrow();
    cname = [`${sub}.ventaiq.test`];
    expect((await domains.checkDomain(orgId, added.id)).status).toBe('certificate');
    const host = await domains.byHost(extra);
    expect(host).toMatchObject({ subdomain: sub, live: false, extra: true });
    expect((host as any).rootPath).toBe((await landing.get(orgId, pageId)).path);
    const list = await domains.listDomains(orgId);
    expect(list.extra).toHaveLength(1);
    // The main domain can't take a domain an extra one has.
    await expect(domains.set(otherOrgId, extra, 'owner')).rejects.toThrow(ConflictException);
    await domains.removeDomain(orgId, added.id, 'owner');
    expect((await domains.listDomains(orgId)).extra).toHaveLength(0);
  });
});
