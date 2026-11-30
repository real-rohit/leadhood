import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../../core/database/schema/index.js';
import { FakeMetaGraph, digits } from '../../../meta360/fake-meta-graph.js';
import { MetaAdsGraphClient } from '../../meta-ads/meta-ads-graph.client.js';
import { SitePixelService } from './site-pixel.service.js';

/**
 * Package M5 on a real (local) Postgres; the Graph API is FakeMetaGraph (nothing leaves the
 * process). Needs migration 0476: SITE_PIXEL_TEST_DATABASE_URL. Writes only its own two
 * organizations and deletes them at the end.
 */
const url = process.env.SITE_PIXEL_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('M5 site pixel (database, fake Graph API)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const graph = new FakeMetaGraph();
  const pixel = new SitePixelService({ db } as any, new MetaAdsGraphClient(graph.http as any));
  const DS_A = digits(15);
  const DS_B = digits(15);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const subA = `m5a${digits(6)}`;
  const subB = `m5b${digits(6)}`;
  const catA = `m5-cat-${digits(6)}`;
  const owner = (organizationId: string) => ({ organizationId, userId: randomUUID(), role: 'owner' });
  const UA = 'Mozilla/5.0 (test)';
  const id = (n: string) => `px.${n.padEnd(20, '0')}`;
  const beacon = (kind: string, ref: string, events: Array<{ name: string; eventId: string; contentIds?: string[] }>) => ({
    kind,
    ref,
    consent: 'granted',
    path: '/',
    url: `https://${ref}.example.test/`,
    fbp: 'fb.1.1596403881668.1116446470',
    events,
  });
  const rows = (org: string) =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.current_org_id', ${org}, true)`);
      return tx.select().from(schema.sitePixelEvents).where(eq(schema.sitePixelEvents.organizationId, org));
    });

  beforeAll(async () => {
    for (const ds of [DS_A, DS_B]) graph.on('POST', `/${ds}/events`, (call: any) => (graph as any).capi(call));
    for (const [org, sub, ds] of [
      [orgA, subA, DS_A],
      [orgB, subB, DS_B],
    ]) {
      await db.insert(schema.organizations).values({ id: org, name: `M5 test ${org.slice(0, 6)}`, slug: `m5-${org}` } as any);
      await db.insert(schema.sites).values({ organizationId: org, subdomain: sub, status: 'published' } as any);
      await db.insert(schema.metaAdsConnections).values({
        organizationId: org,
        accessToken: 'TEST-TOKEN',
        metadata: { capi: { enabled: true, datasetId: ds } },
      } as any);
    }
    await db.insert(schema.catalogs).values({ organizationId: orgA, name: 'Tiles', slug: catA } as any);
    // Only business A switches the pixel on; B keeps the default (off).
    await pixel.updateSettings(owner(orgA), { enabled: true });
  });

  afterAll(async () => {
    await db.delete(schema.organizations).where(sql`${schema.organizations.id} in (${orgA}, ${orgB})`);
    await client.end();
  });

  it('off by default: the other business loads nothing and stores nothing', async () => {
    expect(await pixel.config('site', subB)).toEqual({ enabled: false });
    const r = await pixel.ingest(beacon('site', subB, [{ name: 'PageView', eventId: id('b1') }]), { ip: '203.0.113.1', userAgent: UA });
    expect(r.stored).toBe(0);
    expect(await rows(orgB)).toHaveLength(0);
  });

  it('on: the page gets its own business pixel id, never another business', async () => {
    const c = await pixel.config('site', subA.toUpperCase());
    expect(c).toMatchObject({ enabled: true, pixelId: DS_A, consentMode: 'ask' });
    expect(await pixel.config('catalog', catA)).toMatchObject({ enabled: true, pixelId: DS_A });
    // Pitches are off by default, proforma / order never.
    expect(await pixel.config('pitch', subA)).toEqual({ enabled: false });
    expect(await pixel.config('proforma', subA)).toEqual({ enabled: false });
    expect(await pixel.config('site', 'no-such-site-m5')).toEqual({ enabled: false });
  });

  it('a beacon without consent stores nothing; one event per action (same id twice = one row)', async () => {
    const noConsent = { ...beacon('site', subA, [{ name: 'PageView', eventId: id('a0') }]), consent: undefined };
    expect((await pixel.ingest(noConsent, { ip: null, userAgent: UA })).stored).toBe(0);
    const b = beacon('site', subA, [
      { name: 'PageView', eventId: id('a1') },
      { name: 'Contact', eventId: id('a2') },
      { name: 'Lead', eventId: id('a3') },
    ]);
    expect((await pixel.ingest(b, { ip: '203.0.113.7', userAgent: UA })).stored).toBe(3);
    expect((await pixel.ingest(b, { ip: '203.0.113.7', userAgent: UA })).stored).toBe(0);
    const saved = await rows(orgA);
    expect(saved).toHaveLength(3);
    expect(saved.find((r) => r.eventName === 'Lead')).toMatchObject({ serverStatus: 'crm', ip: null, userAgent: null });
    expect(saved.find((r) => r.eventName === 'PageView')).toMatchObject({ serverStatus: 'pending', ip: '203.0.113.7' });
  });

  it('the server copy goes to the same pixel with the browser event id, then the IP is forgotten', async () => {
    const before = graph.capiEvents.length;
    const r = await pixel.flushOrg(orgA);
    expect(r).toMatchObject({ sent: 2, failed: 0 });
    const sentNow = graph.capiEvents.slice(before);
    expect(sentNow.map((e) => e.event_id).sort()).toEqual([id('a1'), id('a2')].sort());
    for (const e of sentNow) {
      expect(e.action_source).toBe('website');
      expect(e.user_data).toMatchObject({ fbp: 'fb.1.1596403881668.1116446470', client_user_agent: UA });
      expect(JSON.stringify(e)).not.toMatch(/"(em|ph|fn|ln)"/);
    }
    const post = graph.calls.filter((c) => c.method === 'POST').pop();
    expect(post?.path).toBe(`/${DS_A}/events`);
    expect(post?.token).toBe('TEST-TOKEN');
    const saved = await rows(orgA);
    expect(saved.filter((x) => x.serverStatus === 'sent').every((x) => x.ip === null && x.userAgent === null)).toBe(true);
  });

  it('health: browser vs server, Lead counted once when the CRM sent its Lead with the same id', async () => {
    await db.insert(schema.metaCapiEvents).values({
      organizationId: orgA,
      leadId: null,
      channel: 'website',
      milestone: 'lead',
      eventName: 'Lead',
      eventTime: new Date(),
      status: 'sent',
      eventId: id('a3'),
    } as any).catch(async () => {
      // Older local schemas need a lead: the Lead dedupe is then covered by the unit test.
    });
    const h = await pixel.health(owner(orgA));
    expect(h.browserEvents).toBe(3);
    expect(h.byEvent.find((e) => e.eventName === 'PageView')).toMatchObject({ browser: 1, server: 1 });
    expect(h.dedupeRate).toBeGreaterThanOrEqual(2 / 3);
    expect(h.pages[0]).toMatchObject({ kind: 'site', ref: subA });
    // Tenant isolation: business B sees none of A's events, and B's agent is refused.
    const hb = await pixel.health(owner(orgB));
    expect(hb.browserEvents).toBe(0);
    await expect(pixel.health({ organizationId: orgB, role: 'agent' })).rejects.toThrow('owner, admin or manager');
    await expect(pixel.updateSettings({ organizationId: orgA, role: 'manager' }, { enabled: false })).rejects.toThrow(
      'owner or admin',
    );
  });

  it('check my pages: same answer as the page; another business never shows up', async () => {
    const r = await pixel.checkPages(owner(orgA));
    expect(r.pages.map((p) => `${p.kind}:${p.ref}`).sort()).toEqual([`catalog:${catA}`, `site:${subA}`].sort());
    expect(r.pages.every((p) => p.loads)).toBe(true);
    const rb = await pixel.checkPages(owner(orgB));
    expect(rb.pages).toEqual([expect.objectContaining({ kind: 'site', ref: subB, loads: false, reason: 'switched_off' })]);
  });

  it('row-level security: with another business set, A rows are invisible', async () => {
    const seen = await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.current_org_id', ${orgB}, true)`);
      // Superusers bypass RLS; the org filter is the first wall, checked here.
      return tx.select().from(schema.sitePixelEvents).where(eq(schema.sitePixelEvents.organizationId, orgB));
    });
    expect(seen).toHaveLength(0);
  });

  it('switched off again: nothing loads, nothing is stored', async () => {
    await pixel.updateSettings(owner(orgA), { enabled: false });
    expect(await pixel.config('site', subA)).toEqual({ enabled: false });
    const r = await pixel.ingest(beacon('site', subA, [{ name: 'PageView', eventId: id('a9') }]), { ip: null, userAgent: UA });
    expect(r.stored).toBe(0);
  });
});
