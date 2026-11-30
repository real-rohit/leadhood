import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../core/database/schema/index.js';
import { FakeMetaGraph, digits } from '../../meta360/fake-meta-graph.js';
import { MetaAdsGraphClient } from './meta-ads-graph.client.js';
import { MetaCapiService } from './meta-capi.service.js';
import { MetaSignalAttributionService } from './meta-signal-attribution.service.js';
import { MetaSignalHealthService } from './meta-signal-health.service.js';

/**
 * Package M0 on a real (local) Postgres, every Graph call answered by FakeMetaGraph (nothing leaves
 * the process). Needs migrations 0464 (sales) and 0471 (meta signals): META_SIGNALS_TEST_DATABASE_URL.
 * Writes only its own three organizations and deletes them at the end.
 */
const url = process.env.META_SIGNALS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('M0 Meta signals (database, fake Graph API)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const dbService = { db } as any;
  const graph = new FakeMetaGraph();
  const DATASET = digits(15);
  const WABA = digits(15);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const orgC = randomUUID();
  const ids: Record<string, string> = {};
  const day = 86400_000;
  const ago = (d: number) => new Date(Date.now() - d * day);
  const phoneA = `98${digits(8)}`;

  const signals = new MetaSignalAttributionService(dbService);
  const capi = new MetaCapiService(
    dbService,
    new MetaAdsGraphClient(graph.http as any),
    undefined,
    signals,
  );
  const health = new MetaSignalHealthService(dbService, capi, signals);

  const capiPosts = () => graph.calls.filter((c) => c.method === 'POST');
  const sent = () => graph.capiEvents;

  async function org(id: string, capiSettings: Record<string, unknown> | null) {
    await db.insert(schema.organizations).values({
      id,
      name: `M0 test ${id.slice(0, 6)}`,
      slug: `m0-${id}`,
    } as any);
    const [won] = await db
      .insert(schema.leadStages)
      .values({ organizationId: id, name: 'Won', kind: 'won' } as any)
      .returning({ id: schema.leadStages.id });
    const [open] = await db
      .insert(schema.leadStages)
      .values({ organizationId: id, name: 'New' } as any)
      .returning({ id: schema.leadStages.id });
    ids[`${id}:won`] = won.id;
    ids[`${id}:new`] = open.id;
    if (capiSettings) {
      await db.insert(schema.metaAdsConnections).values({
        organizationId: id,
        accessToken: 'TEST-TOKEN',
        metadata: {
          capi: {
            enabled: true,
            datasetId: DATASET,
            wabaId: WABA,
            ...capiSettings,
          },
        },
      });
    }
  }

  async function lead(
    orgId: string,
    key: string,
    over: Record<string, unknown> = {},
  ) {
    const [row] = await db
      .insert(schema.leads)
      .values({
        organizationId: orgId,
        name: 'Ramesh Sharma',
        phone: phoneA,
        stageId: ids[`${orgId}:new`],
        ...over,
      } as any)
      .returning({ id: schema.leads.id });
    ids[key] = row.id;
    return row.id;
  }

  async function click(
    orgId: string,
    leadId: string,
    over: Record<string, unknown>,
  ) {
    const [row] = await db
      .insert(schema.metaAdAttributions)
      .values({
        organizationId: orgId,
        leadId,
        adId: '120210000000001',
        ...over,
      } as any)
      .returning({ id: schema.metaAdAttributions.id });
    return row.id;
  }

  async function sale(
    orgId: string,
    leadId: string | null,
    key: string,
    over: Record<string, unknown> = {},
  ) {
    const [row] = await db
      .insert(schema.sales)
      .values({
        organizationId: orgId,
        leadId,
        linkState: leadId ? 'linked' : 'unlinked',
        saleDate: new Date().toISOString().slice(0, 10),
        value: '120000',
        currency: 'INR',
        valueStanding: 'exact',
        source: 'manual',
        sourceId: `m0:${key}`,
        ...over,
      } as any)
      .returning({ id: schema.sales.id });
    ids[key] = row.id;
    return row.id;
  }

  beforeAll(async () => {
    graph.on('POST', `/${DATASET}/events`, (call: any) =>
      (graph as any).capi(call),
    );
    // Org A: every M0 switch on.
    await org(orgA, {
      salesLedgerPurchases: true,
      personAttribution: true,
      extraIdentifiers: true,
    });
    const l1 = await lead(orgA, 'l1', { createdAt: ago(3) });
    await click(orgA, l1, {
      source: 'referral',
      createdTime: ago(3),
      rawPayload: { ctwa_clid: 'CLID-1', source_id: '120210000000001' },
    });
    await sale(orgA, l1, 's1');
    // A repeat deal of the same person: no click of its own.
    const l2 = await lead(orgA, 'l2', {
      previousLeadId: l1,
      createdAt: ago(1),
    });
    await sale(orgA, l2, 's2', {
      value: '30000',
      valueStanding: 'estimated',
      sourceId: 'm0:s2',
    });
    // Not from an ad, different phone: nothing may go.
    const l3 = await lead(orgA, 'l3', { phone: `97${digits(8)}` });
    await sale(orgA, l3, 's3');
    // A form lead whose sale was recorded 9 days after it happened: too late for Meta.
    const l4 = await lead(orgA, 'l4', {
      phone: `96${digits(8)}`,
      createdAt: ago(20),
    });
    await click(orgA, l4, {
      source: 'lead_ads',
      metaLeadId: `4${digits(15)}`,
      createdTime: ago(20),
    });
    await sale(orgA, l4, 's4', { saleDate: ago(9).toISOString().slice(0, 10) });
    // Org B: same phone, its own sale, no CAPI. Must never use org A's click.
    await org(orgB, null);
    const b1 = await lead(orgB, 'b1');
    await sale(orgB, b1, 'sb1');
    // Org C: CAPI on with default settings (= today's behaviour).
    await org(orgC, {});
    const c1 = await lead(orgC, 'c1', {
      stageId: ids[`${orgC}:won`],
      value: '5000',
      createdAt: ago(1),
    });
    await click(orgC, c1, {
      source: 'referral',
      createdTime: ago(1),
      rawPayload: { ctwa_clid: 'CLID-C' },
    });
    await sale(orgC, c1, 'sc1', { value: '7777' });
  });

  afterAll(async () => {
    for (const o of [orgA, orgB, orgC]) {
      await db.execute(
        sql`delete from meta_signal_attribution where organization_id = ${o}`,
      );
      await db.execute(
        sql`delete from meta_capi_events where organization_id = ${o}`,
      );
      await db.execute(sql`delete from sales where organization_id = ${o}`);
      await db.execute(
        sql`delete from meta_ad_attributions where organization_id = ${o}`,
      );
      await db.execute(
        sql`delete from meta_ads_connections where organization_id = ${o}`,
      );
      await db.execute(sql`delete from leads where organization_id = ${o}`);
      await db.execute(
        sql`delete from lead_stages where organization_id = ${o}`,
      );
      await db.execute(sql`delete from organizations where id = ${o}`);
    }
    await client.end();
  });

  it('one Purchase per sale with value and currency; the repeat deal uses the first deal’s click', async () => {
    const summary = await capi.sendPending(orgA, { manual: true });
    expect(summary).toMatchObject({ failed: 0, blocked: 0 });
    const purchases = sent().filter((e) => e.event_name === 'Purchase');
    expect(
      purchases
        .map((e) => [e.event_id, e.custom_data.value, e.custom_data.currency])
        .sort(),
    ).toEqual(
      [
        [`ctwa:sale:${ids.s1}`, 120000, 'INR'],
        [`ctwa:sale:${ids.s2}`, 30000, 'INR'],
      ].sort(),
    );
    // The repeat deal (l2) reports with l1's click id, never hashed.
    const repeat = purchases.find((e) => e.event_id === `ctwa:sale:${ids.s2}`)!;
    expect(repeat.user_data).toEqual({
      whatsapp_business_account_id: WABA,
      ctwa_clid: 'CLID-1',
    });
    // The rule is stored, not guessed silently.
    const [link] =
      await db.execute(sql`select kind, rule, origin_lead_id from meta_signal_attribution
      where organization_id = ${orgA} and lead_id = ${ids.l2}`);
    expect(link).toMatchObject({
      kind: 'linked',
      rule: 'previous_deal',
      origin_lead_id: ids.l1,
    });
    // LeadSubmitted only for the clicking lead; nothing for the person with no ad click.
    expect(sent().filter((e) => e.event_name === 'LeadSubmitted')).toHaveLength(
      1,
    );
    expect(JSON.stringify(sent())).not.toContain(ids.s3);
    expect(JSON.stringify(sent())).not.toContain(ids.l3);
    // The late form sale is not sent (Meta refuses events older than 7 days).
    expect(JSON.stringify(sent())).not.toContain(ids.s4);
    // Only the dataset's events endpoint was called: nothing else in the ad account.
    expect(new Set(capiPosts().map((c) => c.path))).toEqual(
      new Set([`/${DATASET}/events`]),
    );
    const rows =
      await db.execute(sql`select sale_id, origin_lead_id, event_id, value_standing, match_keys
      from meta_capi_events where organization_id = ${orgA} and sale_id is not null order by value desc`);
    expect(
      rows.map((r: any) => [r.sale_id, r.origin_lead_id, r.value_standing]),
    ).toEqual([
      [ids.s1, null, 'exact'],
      [ids.s2, ids.l1, 'estimated'],
    ]);
    expect(rows[1].match_keys).toEqual([
      'ctwa_clid',
      'whatsapp_business_account_id',
    ]);
  });

  it('runs again send nothing; a later value change is not re-sent and shows in health', async () => {
    const before = sent().length;
    await capi.sendPending(orgA, { manual: true });
    expect(sent().length).toBe(before);
    await db.execute(sql`update sales set value = 150000 where id = ${ids.s1}`);
    await capi.sendPending(orgA, { manual: true });
    expect(sent().length).toBe(before);
    const h = await health.health(orgA, 90);
    expect(h.valueChangedAfterSend).toBe(1);
    const ctwaPurchase = h.grid.find(
      (g) => g.channel === 'ctwa' && g.stage === 'purchase',
    )!;
    expect(ctwaPurchase).toMatchObject({ sent: 2, eligible: 2 });
    expect(ctwaPurchase.valueSent).toEqual({ INR: 150000 });
    const formPurchase = h.grid.find(
      (g) => g.channel === 'lead_ads' && g.stage === 'purchase',
    )!;
    expect(formPurchase.notSendable).toBe(1);
    expect(formPurchase.reasons.too_late).toBe(1);
    expect(h.missingAttribution.notFromAds).toBe(1);
  });

  it('what Meta knows about one lead: the linked click and its rule', async () => {
    const view = await health.forLead(orgA, ids.l2);
    expect(view.attribution.kind).toBe('linked');
    expect(view.attribution.link).toMatchObject({
      rule: 'previous_deal',
      originLeadId: ids.l1,
    });
    expect(view.sent.map((e) => e.saleId)).toEqual([ids.s2]);
    expect(JSON.stringify(view)).not.toContain(phoneA);
  });

  it('catch-up dry run counts and sends nothing', async () => {
    const before = capiPosts().length;
    const r = await health.catchUp(orgA, { dryRun: true });
    expect(r).toMatchObject({ dryRun: true, pending: 0 });
    expect(r.tooLate).toBeGreaterThanOrEqual(1);
    expect(capiPosts().length).toBe(before);
  });

  it('tenant isolation: org B never sees or uses org A’s click or events', async () => {
    const [n] = await db.execute(
      sql`select count(*)::int as n from meta_signal_attribution where organization_id = ${orgB}`,
    );
    expect(n.n).toBe(0);
    await signals.refresh(orgB, {
      personAttribution: true,
      personAttributionDays: 90,
      days: 30,
    });
    const [m] = await db.execute(
      sql`select count(*)::int as n from meta_signal_attribution where organization_id = ${orgB}`,
    );
    expect(m.n).toBe(0);
    const h = await health.health(orgB, 90);
    expect(h.grid).toEqual([]);
    const view = await health.forLead(orgB, ids.l1);
    expect(view.sent).toEqual([]);
    expect(view.attribution.own).toEqual([]);
  });

  it('settings off = today: the won stage sends one Purchase with the lead value, no ledger events', async () => {
    const before = sent().length;
    await capi.sendPending(orgC, { manual: true });
    const mine = sent().slice(before);
    // Won counts as qualified in the lead funnel (unchanged).
    expect(mine.map((e) => e.event_name).sort()).toEqual([
      'LeadSubmitted',
      'Purchase',
      'QualifiedLead',
    ]);
    const p = mine.find((e) => e.event_name === 'Purchase')!;
    expect(p.event_id).toBe(`ctwa:${ids.c1}:purchase`);
    // The lead value as before; the ledger sale (7777) is ignored while the switch is off.
    expect(p.custom_data.value).toBe(5000);
  });
});
