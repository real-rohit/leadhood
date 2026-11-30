import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { PolicyGateService } from './policy-gate.service.js';
import { PolicyService, type PolicyActor } from './policy.service.js';

// Needs a DB with migrations 0448 + 0449 (POLICY_TEST_DATABASE_URL, LEDGER_TEST_DATABASE_URL or
// MEMORY_TEST_DATABASE_URL, e.g. the local one on :5433). Writes only its own test orgs and deletes them.
const url =
  process.env.POLICY_TEST_DATABASE_URL ||
  process.env.LEDGER_TEST_DATABASE_URL ||
  process.env.MEMORY_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('policy store, gate and ledger (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const ledger = new LedgerService(database);
  const store = new PolicyService(database);
  const gate = new PolicyGateService(store, database, ledger);

  const orgA = randomUUID(); // ledger on, legacy negotiation_rules 0 %
  const orgB = randomUUID(); // ledger off, nothing set
  const productA = randomUUID();
  const productB = randomUUID();
  const leadA = randomUUID();
  const leadB = randomUUID();
  const ownerA: PolicyActor = {
    organizationId: orgA,
    userId: null,
    role: 'owner',
    via: 'web',
  };
  const ownerB: PolicyActor = {
    organizationId: orgB,
    userId: null,
    role: 'owner',
    via: 'mcp',
  };

  const events = (org: string, lead: string) =>
    client`SELECT event_type, payload, actor_kind FROM conversation_events WHERE organization_id = ${org} AND lead_id = ${lead} ORDER BY created_at, event_type`;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'policy-' + orgA}, ${JSON.stringify({ ledger: { enabled: true } })}::text::jsonb),
      (${orgB}, ${'policy-' + orgB}, '{}'::jsonb)`;
    await client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type) VALUES
      (${productA}, ${orgA}, 'physical', 'Alaska Granite', ${'alaska-' + productA}, 200, 'fixed'),
      (${productB}, ${orgB}, 'physical', 'Alaska Granite', ${'alaska-' + productB}, 200, 'fixed')`;
    await client`INSERT INTO leads (id, organization_id, name) VALUES (${leadA}, ${orgA}, 'Policy A'), (${leadB}, ${orgB}, 'Policy B')`;
    await client`INSERT INTO negotiation_rules (organization_id, max_discount_percent, auto_approval_discount_percent) VALUES (${orgA}, 0, 0)`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client`DELETE FROM organizations WHERE id IN (${orgA}, ${orgB})`;
    const left =
      await client`SELECT count(*)::int AS n FROM policies WHERE organization_id IN (${orgA}, ${orgB})`;
    expect(left[0].n).toBe(0);
    await client.end();
  });

  it("reads today's negotiation_rules value until the owner saves (nothing is lost)", async () => {
    const eff = await store.effective(orgA);
    expect(eff.values.discount_limit.maxPercent).toBe(0);
    expect(eff.sources.discount_limit.from).toBe('legacy');
    const effB = await store.effective(orgB);
    expect(effB.sources.discount_limit.from).toBe('default');
  });

  it('imports the legacy values once, leaving the old table as it was', async () => {
    const r1 = await store.importLegacy(ownerA);
    expect(r1.created).toEqual(['discount_limit']);
    const r2 = await store.importLegacy(ownerA);
    expect(r2.created).toEqual([]);
    expect(r2.skipped).toEqual(['discount_limit']);
    const eff = await store.effective(orgA);
    expect(eff.sources.discount_limit.from).toBe('policy');
    const old =
      await client`SELECT max_discount_percent::float AS m FROM negotiation_rules WHERE organization_id = ${orgA}`;
    expect(old[0].m).toBe(0);
    const [h] = await store.list(orgA, 'owner');
    expect(h.authorKind).toBe('import');
  });

  it('every change is a new version with author and time; an unchanged save writes nothing', async () => {
    const a = await store.set(ownerA, 'discount_limit', { maxPercent: 8 });
    expect(a).toMatchObject({ version: 2, changed: true });
    const same = await store.set(ownerA, 'discount_limit', { maxPercent: 8 });
    expect(same).toMatchObject({ version: 2, changed: false });
    const b = await store.set(
      { ...ownerA, via: 'mcp' },
      'discount_limit',
      { maxPercent: 10 },
      null,
      'Diwali',
    );
    expect(b.version).toBe(3);
    const hist = await store.history(orgA, 'admin', b.policyId);
    expect(hist.map((v) => v.version)).toEqual([3, 2, 1]);
    expect(hist[0]).toMatchObject({
      authorKind: 'mcp',
      note: 'Diwali',
      value: { maxPercent: 10 },
    });
    expect(hist[2].authorKind).toBe('import');
    expect((await store.effective(orgA)).values.discount_limit.maxPercent).toBe(
      10,
    );
  });

  it('versions are never edited (trigger)', async () => {
    await expect(
      client`UPDATE policy_versions SET note = 'x' WHERE organization_id = ${orgA}`,
    ).rejects.toThrow(/never edited/);
  });

  it('saveNegotiation writes only the kinds given', async () => {
    const out = await store.saveNegotiation(ownerA, {
      steps: [0, 50, 100],
      pushesPastLimit: 2,
    });
    expect(Object.keys(out).sort()).toEqual([
      'concession_schedule',
      'handover_conditions',
    ]);
    const eff = await store.effective(orgA);
    expect(eff.values.concession_schedule.steps).toEqual([0, 50, 100]);
    expect(eff.values.discount_limit.maxPercent).toBe(10);
  });

  it('a product scope beats the business limit, and only for that product', async () => {
    await store.set(
      ownerA,
      'discount_limit',
      { maxPercent: 4 },
      { productId: productA },
    );
    expect(
      (await store.effective(orgA, { productId: productA })).values
        .discount_limit.maxPercent,
    ).toBe(4);
    expect(
      (await store.effective(orgA, { productId: randomUUID() })).values
        .discount_limit.maxPercent,
    ).toBe(10);
  });

  it("tenant isolation: one org never reads or writes another org's policies", async () => {
    expect(await store.list(orgB, 'owner')).toEqual([]);
    expect((await store.effective(orgB)).values.discount_limit.maxPercent).toBe(
      0,
    );
    const [aPolicy] = await store.list(orgA, 'owner');
    await expect(
      store.history(orgB, 'owner', aPolicy.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(store.deactivate(ownerB, aPolicy.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    // A product of org A cannot scope a policy of org B.
    await expect(
      store.set(
        ownerB,
        'discount_limit',
        { maxPercent: 50 },
        { productId: productA },
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(
      (await store.effective(orgA, { productId: productA })).values
        .discount_limit.maxPercent,
    ).toBe(4);
    // Org B's own change stays in org B.
    await store.set(ownerB, 'discount_limit', { maxPercent: 6 });
    expect((await store.effective(orgA)).values.discount_limit.maxPercent).toBe(
      10,
    );
    expect((await store.effective(orgB)).values.discount_limit.maxPercent).toBe(
      6,
    );
  });

  it('only owner / admin change limits; agents cannot read them', async () => {
    await expect(
      store.set({ ...ownerA, role: 'manager' }, 'discount_limit', {
        maxPercent: 30,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(store.list(orgA, 'agent')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect((await store.list(orgA, 'manager')).length).toBeGreaterThan(0);
  });

  it('nextOffer writes counter_offer / offer events and reads them back as deal memory; second push hands over', async () => {
    // Org A: 10 % limit, steps [0, 50, 100]. Product A has its own 4 % limit; use a family-less, id-less product.
    const base = {
      organizationId: orgA,
      leadId: leadA,
      listPrice: 200,
      productName: 'Italian Marble',
      unit: 'sq ft',
    };
    const d1 = await gate.nextOffer({
      ...base,
      turnId: 't1',
      ask: { percent: 10 },
    });
    expect(d1).toMatchObject({
      action: 'hold',
      reason: 'first_ask',
      historyFrom: 'ledger',
    });
    const d2 = await gate.nextOffer({
      ...base,
      turnId: 't2',
      ask: { percent: 10 },
    });
    expect(d2).toMatchObject({ action: 'offer', price: 190 });
    const d3 = await gate.nextOffer({
      ...base,
      turnId: 't3',
      ask: { percent: 30 },
    });
    expect(d3).toMatchObject({
      action: 'hold',
      reason: 'past_limit_hold',
      standingPrice: 190,
    });
    const d4 = await gate.nextOffer({
      ...base,
      turnId: 't4',
      ask: { price: 150 },
    });
    expect(d4.action).toBe('hand_over');
    expect(d4.handover?.lines[0]).toBe(
      'Offered: Italian Marble: list ₹200 per sq ft, then ₹190 per sq ft (5% off, 1 offer).',
    );
    const ev = await events(orgA, leadA);
    expect(ev.map((e) => e.event_type)).toEqual([
      'counter_offer',
      'counter_offer',
      'offer',
      'counter_offer',
      'counter_offer',
      'handoff',
    ]);
    expect(ev.find((e) => e.event_type === 'handoff')?.payload).toMatchObject({
      source: 'policy',
      reason: 'past_limit_handover',
      standingPrice: 190,
    });
    expect(ev[0].actor_kind).toBe('customer');
    // Repeating a turn does not write twice (dedupe by turn id).
    await gate.nextOffer({ ...base, turnId: 't4', ask: { price: 150 } });
    expect((await events(orgA, leadA)).length).toBe(6);
  });

  it('preview (record: false) writes nothing', async () => {
    await gate.nextOffer({
      organizationId: orgA,
      leadId: leadA,
      listPrice: 200,
      productName: 'Preview',
      ask: { percent: 5 },
      record: false,
    });
    expect((await events(orgA, leadA)).length).toBe(6);
  });

  it('checkReply on enforce blocks a price below the lowest allowed and logs a guard_hit; shadow lets it through', async () => {
    const reply =
      'Italian Marble ₹170/sq ft mein de denge, 15% discount ke saath.';
    const r = await gate.checkReply({
      organizationId: orgA,
      leadId: leadA,
      turnId: 'c1',
      reply,
      products: [{ name: 'Italian Marble', listPrice: 200 }],
      mode: 'enforce',
    });
    expect(r.verdict).toBe('block');
    expect(r.hits.map((h) => h.check).sort()).toEqual([
      'discount_over_limit',
      'price_below_allowed',
    ]);
    expect(r.allowed[0]).toMatchObject({
      lowestAllowed: 180,
      limitPercent: 10,
    });
    const s = await gate.checkReply({
      organizationId: orgA,
      leadId: leadA,
      turnId: 'c2',
      reply,
      products: [{ name: 'Italian Marble', listPrice: 200 }],
      mode: 'shadow',
    });
    expect(s.verdict).toBe('pass');
    expect(s.hits.length).toBe(2);
    const hits = (await events(orgA, leadA)).filter(
      (e) => e.event_type === 'guard_hit',
    );
    expect(hits.length).toBe(4);
    expect(hits[0].payload).toMatchObject({
      guard: 'policy',
      mode: 'enforce',
      blocked: true,
    });
    const ok = await gate.checkReply({
      organizationId: orgA,
      reply: 'Italian Marble ₹190/sq ft.',
      products: [{ name: 'Italian Marble', listPrice: 200 }],
      mode: 'enforce',
    });
    expect(ok.verdict).toBe('pass');
  });

  it('checkOffer uses the product scope', async () => {
    const r = await gate.checkOffer({
      organizationId: orgA,
      listPrice: 200,
      price: 190,
      productId: productA,
      mode: 'enforce',
    });
    expect(r).toMatchObject({
      verdict: 'block',
      lowestAllowed: 192,
      limitPercent: 4,
    });
    const ok = await gate.checkOffer({
      organizationId: orgA,
      listPrice: 200,
      price: 192,
      productId: productA,
      mode: 'enforce',
    });
    expect(ok.verdict).toBe('pass');
  });

  it('ledger off (org B): the gate still decides, but writes no new event types', async () => {
    const d = await gate.nextOffer({
      organizationId: orgB,
      leadId: leadB,
      turnId: 'b1',
      listPrice: 200,
      ask: { percent: 50 },
    });
    expect(d.action).toBe('hold');
    await gate.checkReply({
      organizationId: orgB,
      leadId: leadB,
      turnId: 'b2',
      reply: 'Alaska Granite ₹100/sq ft',
      products: [{ name: 'Alaska Granite', listPrice: 200 }],
      mode: 'enforce',
    });
    expect((await events(orgB, leadB)).length).toBe(0);
    await client`DELETE FROM ledger_outbox WHERE organization_id = ${orgB}`;
  });
});
