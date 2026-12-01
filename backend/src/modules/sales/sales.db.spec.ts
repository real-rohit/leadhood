import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { CustomersService } from '../customers/customers.service.js';
import { SalesEffectsService } from './sales-effects.service.js';
import { SalesSettingsService } from './sales-settings.service.js';
import { SalesWritersService } from './sales-writers.service.js';
import { SalesService } from './sales.service.js';

// Needs a DB with migration 0464 (and 0406 trading) — SALES_TEST_DATABASE_URL, e.g. the local one on :5433.
// Writes only its own test orgs and deletes them at the end.
const url = process.env.SALES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

describeDb('sales ledger (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const settings = new SalesSettingsService(database);
  const sales = new SalesService(database, settings);
  const customers = new CustomersService(database);

  // A small LeadsService stand-in: the stage write plus the Won side effect the real update runs.
  const leadsStub = {
    update: jest.fn(
      async (
        org: string,
        actor: string | null,
        id: string,
        dto: { stageId: string },
      ) => {
        await client`UPDATE leads SET stage_id = ${dto.stageId}, is_open = false WHERE id = ${id} AND organization_id = ${org}`;
        await client`INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata)
        VALUES (${org}, ${id}, 'stage_change', 'Stage updated to Won', ${JSON.stringify({ toStageId: dto.stageId })}::jsonb)`;
        const [l] = await client`SELECT * FROM leads WHERE id = ${id}`;
        await customers.upsertOnWon({
          organizationId: org,
          leadId: id,
          phone: l.phone,
          name: l.name,
          value: l.value,
        });
      },
    ),
  };
  const events = { emit: jest.fn() };
  const effects = new SalesEffectsService(
    database,
    sales,
    settings,
    leadsStub as any,
    customers,
    undefined,
    events as any,
  );
  const wonNotices = (saleId: string) =>
    events.emit.mock.calls.filter(
      ([name, e]) => name === 'sales.won_notice' && e?.saleId === saleId,
    );
  const writers = new SalesWritersService(database, sales, effects, settings);

  const orgA = randomUUID();
  const orgB = randomUUID();
  const orgOff = randomUUID();
  const owner = randomUUID();
  const agent = randomUUID();
  const other = randomUUID();
  const stage = {
    aOpen: randomUUID(),
    aWon: randomUUID(),
    bOpen: randomUUID(),
    bWon: randomUUID(),
    offOpen: randomUUID(),
  };
  const role = `sales_rls_${Date.now()}`;
  const ownerV = { organizationId: orgA, userId: owner, role: 'owner' };
  const agentV = { organizationId: orgA, userId: agent, role: 'agent' };
  const phoneA = `98${String(Date.now()).slice(-8)}`;

  /** Run the effects the event would run (no event bus in this test). */
  const settle = async (
    org: string,
    saleId: string,
    leadId: string | null,
    change: any = 'created',
  ) => effects.apply({ organizationId: org, saleId, leadId, change });

  const lead = async (
    org: string,
    stageId: string,
    opts: { phone?: string; assigned?: string; value?: string } = {},
  ) => {
    const id = randomUUID();
    await client`INSERT INTO leads (id, organization_id, name, phone, stage_id, assigned_user_id, value)
      VALUES (${id}, ${org}, ${'Lead ' + id.slice(0, 4)}, ${opts.phone ?? null}, ${stageId}, ${opts.assigned ?? null}, ${opts.value ?? '0'})`;
    return id;
  };
  const saleRows = (org: string) =>
    client.begin(async (tx) => {
      await tx`select set_config('app.current_org_id', ${org}, true)`;
      return tx`SELECT * FROM sales WHERE organization_id = ${org} ORDER BY created_at`;
    });

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'sales-' + orgA}, ${JSON.stringify({ enabledModules: { salesLedger: true } })}::text::jsonb),
      (${orgB}, ${'sales-' + orgB}, ${JSON.stringify({ enabledModules: { salesLedger: true } })}::text::jsonb),
      (${orgOff}, ${'sales-' + orgOff}, '{}'::jsonb)`;
    for (const [id, name] of [
      [owner, 'Owner S'],
      [agent, 'Ravi Kumar'],
      [other, 'Other Agent'],
    ]) {
      await client`INSERT INTO users (id, email, password_hash, name) VALUES (${id}, ${id + '@t.local'}, 'x', ${name})`;
      await client`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${orgA}, ${id}, ${id === owner ? 'owner' : 'agent'})`;
    }
    await client`INSERT INTO lead_stages (id, organization_id, name, "order", kind) VALUES
      (${stage.aOpen}, ${orgA}, 'New', 0, 'open'), (${stage.aWon}, ${orgA}, 'Closed', 9, 'won'),
      (${stage.bOpen}, ${orgB}, 'New', 0, 'open'), (${stage.bWon}, ${orgB}, 'Done', 9, 'won'),
      (${stage.offOpen}, ${orgOff}, 'New', 0, 'open')`;
    await client.unsafe(`CREATE ROLE ${role} NOLOGIN`);
    await client.unsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await client.unsafe(`GRANT SELECT ON sales TO ${role}`);
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client.unsafe(`REVOKE ALL ON sales FROM ${role}`);
    await client.unsafe(`REVOKE USAGE ON SCHEMA public FROM ${role}`);
    await client.unsafe(`DROP ROLE IF EXISTS ${role}`);
    for (const org of [orgA, orgB, orgOff]) {
      await client`DELETE FROM ops_form_submissions WHERE organization_id = ${org}`;
      await client`DELETE FROM ops_forms WHERE organization_id = ${org}`;
      await client`DELETE FROM organizations WHERE id = ${org}`;
    }
    await client`DELETE FROM users WHERE id IN (${owner}, ${agent}, ${other})`;
    await client.end();
  });

  it('flag off: nothing is written and the API refuses', async () => {
    const l = await lead(orgOff, stage.offOpen);
    const res = await sales.upsertFromSource({
      organizationId: orgOff,
      source: 'manual',
      sourceId: 'x1',
      leadId: l,
      saleDate: '2026-11-01',
      value: 500,
    });
    expect(res).toBeNull();
    expect(await saleRows(orgOff)).toHaveLength(0);
    await expect(
      sales.list({ organizationId: orgOff, userId: owner, role: 'owner' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      await writers.syncMarkedCustomer({
        organizationId: orgOff,
        leadId: l,
        userId: owner,
        saleValue: 900,
      }),
    ).toBeNull();
    const [lv] = await client`SELECT value FROM leads WHERE id = ${l}`;
    expect(Number(lv.value)).toBe(0);
  });

  it('a form entry of a "records a sale" form: one sale per entry, edits update it, delete cancels it', async () => {
    const formId = randomUUID();
    await client`INSERT INTO ops_forms (id, organization_id, name, fields) VALUES (${formId}, ${orgA}, 'Dispatch',
      ${JSON.stringify([
        { key: 'cust', label: 'Customer' },
        { key: 'ph', label: 'Phone' },
        { key: 'qty', label: 'Sqft' },
        { key: 'rate', label: 'Rate' },
        { key: 'seller', label: 'Seller' },
      ])}::jsonb)`;
    // Not marked: no sale.
    const sub = randomUUID();
    const l = await lead(orgA, stage.aOpen, {
      phone: '+91' + phoneA,
      assigned: agent,
    });
    await client`INSERT INTO ops_form_submissions (id, organization_id, form_id, payload, submitted_by) VALUES
      (${sub}, ${orgA}, ${formId}, ${JSON.stringify({ cust: 'Mr Shah', ph: phoneA, qty: '100', rate: '250', seller: 'ravi  kumar' })}::jsonb, ${owner})`;
    expect(await writers.syncFormEntry(orgA, sub)).toBeNull();
    await sales.saveFormMapping(ownerV, formId, {
      recordsSale: true,
      mapping: {
        customerName: 'cust',
        phone: 'ph',
        quantity: 'qty',
        rate: 'rate',
        salesperson: 'seller',
        fixedUnit: 'sqft',
        status: 'dispatched',
      },
    });
    const first = await writers.syncFormEntry(orgA, sub);
    const again = await writers.syncFormEntry(orgA, sub);
    expect(first!.id).toBe(again!.id);
    expect(first).toMatchObject({
      leadId: l,
      linkState: 'linked',
      value: '25000.00',
      valueStanding: 'exact',
      status: 'dispatched',
      salespersonId: agent,
    });
    await client`UPDATE ops_form_submissions SET payload = payload || '{"rate":"300"}'::jsonb WHERE id = ${sub}`;
    expect((await writers.syncFormEntry(orgA, sub))!.value).toBe('30000.00');
    await client`UPDATE ops_form_submissions SET deleted_at = now() WHERE id = ${sub}`;
    expect((await writers.syncFormEntry(orgA, sub))!.status).toBe('cancelled');
    expect(
      (await saleRows(orgA)).filter((r) => r.source_id === sub),
    ).toHaveLength(1);
    // jsonb columns hold real JSON (an object / array), not a JSON string.
    const types = await client.begin(async (tx) => {
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      return tx`select jsonb_typeof(m.mapping) as mapping, jsonb_typeof(s.items) as items, jsonb_typeof(s.metadata) as meta
        from sales s join sale_form_mappings m on m.form_id = ${formId} where s.source_id = ${sub}`;
    });
    expect(types[0]).toEqual({
      mapping: 'object',
      items: 'array',
      meta: 'object',
    });
  });

  it('a sale with no lead is stored unlinked and changes nothing', async () => {
    const res = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'import',
      sourceId: 'old-1',
      saleDate: '2026-10-01',
      customerName: 'Walk-in',
    });
    expect(res!.sale).toMatchObject({
      leadId: null,
      linkState: 'unlinked',
      valueStanding: 'missing',
      winState: 'none',
    });
    await settle(orgA, res!.sale.id, null);
    expect((await sales.getRaw(orgA, res!.sale.id))!.winState).toBe('none');
    const list = await sales.list(ownerV, { link: 'unlinked' });
    expect(list.items.map((i) => i.id)).toContain(res!.sale.id);
    expect(list.unlinked).toBeGreaterThan(0);
  });

  it('linked sale, auto-Won off: a proposal; confirming marks Won, makes the customer, legacy values follow', async () => {
    const l = await lead(orgA, stage.aOpen, {
      phone: '+9190000' + String(Date.now()).slice(-5),
    });
    const r = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'm-' + l,
      leadId: l,
      saleDate: '2026-11-10',
      items: [{ quantity: 10, rate: 120 }],
    });
    await settle(orgA, r!.sale.id, l);
    let s = (await sales.getRaw(orgA, r!.sale.id))!;
    expect(s.winState).toBe('proposed');
    // The owner is told of the proposal (won-notice module), once.
    expect(wonNotices(r!.sale.id)).toEqual([
      [
        'sales.won_notice',
        { organizationId: orgA, saleId: r!.sale.id, leadId: l, mode: 'proposed' },
      ],
    ]);
    expect(leadsStub.update).not.toHaveBeenCalledWith(
      orgA,
      expect.anything(),
      l,
      expect.anything(),
      undefined,
      expect.anything(),
    );
    const [before] =
      await client`SELECT stage_id, value FROM leads WHERE id = ${l}`;
    expect(before.stage_id).toBe(stage.aOpen);
    expect(Number(before.value)).toBe(1200);
    await effects.confirmWon(ownerV, r!.sale.id);
    s = (await sales.getRaw(orgA, r!.sale.id))!;
    const [after] =
      await client`SELECT stage_id, customer_id, value FROM leads WHERE id = ${l}`;
    expect(after.stage_id).toBe(stage.aWon);
    expect(after.customer_id).toBeTruthy();
    expect(s).toMatchObject({
      winState: 'applied',
      customerId: after.customer_id,
    });
    const [cp] =
      await client`SELECT value FROM customer_purchases WHERE lead_id = ${l}`;
    expect(Number(cp.value)).toBe(1200);
    // A second sale on the same deal (within the gap) adds to the deal; cancelling takes it back out.
    const r2 = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'm2-' + l,
      leadId: l,
      saleDate: '2026-11-15',
      value: 800,
    });
    await settle(orgA, r2!.sale.id, l);
    expect(
      Number((await client`SELECT value FROM leads WHERE id = ${l}`)[0].value),
    ).toBe(2000);
    expect(
      Number(
        (
          await client`SELECT value FROM customer_purchases WHERE lead_id = ${l}`
        )[0].value,
      ),
    ).toBe(2000);
    await sales.cancelSale(ownerV, r2!.sale.id);
    await settle(orgA, r2!.sale.id, l, 'cancelled');
    expect(
      Number((await client`SELECT value FROM leads WHERE id = ${l}`)[0].value),
    ).toBe(1200);
  });

  it('auto-Won on: a linked sale marks the lead Won by itself', async () => {
    await settings.update(orgA, 'owner', { autoMarkWon: true });
    const l = await lead(orgA, stage.aOpen, {
      phone: '+9191111' + String(Date.now()).slice(-5),
    });
    const r = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'auto-' + l,
      leadId: l,
      saleDate: '2026-11-12',
      value: 5000,
    });
    await settle(orgA, r!.sale.id, l);
    expect(
      (await client`SELECT stage_id FROM leads WHERE id = ${l}`)[0].stage_id,
    ).toBe(stage.aWon);
    expect((await sales.getRaw(orgA, r!.sale.id))!.winState).toBe('applied');
    expect(wonNotices(r!.sale.id)).toEqual([
      [
        'sales.won_notice',
        { organizationId: orgA, saleId: r!.sale.id, leadId: l, mode: 'won' },
      ],
    ]);
    await settings.update(orgA, 'owner', { autoMarkWon: false });
  });

  it('a repeat sale on an already-won deal opens a new deal on the same customer', async () => {
    const l = await lead(orgA, stage.aOpen, {
      phone: '+9192222' + String(Date.now()).slice(-5),
    });
    const old = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'old-' + l,
      leadId: l,
      saleDate: '2026-06-01',
      value: 3000,
    });
    await settle(orgA, old!.sale.id, l);
    await effects.confirmWon(ownerV, old!.sale.id);
    const [won] =
      await client`SELECT customer_id, deal_sequence FROM leads WHERE id = ${l}`;
    const fresh = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'new-' + l,
      leadId: l,
      saleDate: '2026-11-20',
      value: 4000,
    });
    await settle(orgA, fresh!.sale.id, l);
    const moved = (await sales.getRaw(orgA, fresh!.sale.id))!;
    expect(moved.leadId).not.toBe(l);
    expect(moved.metadata.repeatOfLeadId).toBe(l);
    const [deal2] =
      await client`SELECT previous_lead_id, deal_sequence, customer_id, stage_id FROM leads WHERE id = ${moved.leadId}`;
    expect(deal2).toMatchObject({
      previous_lead_id: l,
      deal_sequence: (won.deal_sequence || 1) + 1,
      customer_id: won.customer_id,
      stage_id: stage.aOpen,
    });
    expect(moved.winState).toBe('proposed');
    // The old deal keeps only its own sale.
    expect(
      Number((await client`SELECT value FROM leads WHERE id = ${l}`)[0].value),
    ).toBe(3000);
    // Editing the moved sale later does not open yet another deal.
    await settle(orgA, moved.id, moved.leadId, 'updated');
    const n =
      await client`SELECT count(*)::int AS n FROM leads WHERE previous_lead_id = ${l}`;
    expect(n[0].n).toBe(1);
  });

  it('proformas, trade deals and "mark as customer" are idempotent per source record', async () => {
    const l = await lead(orgA, stage.aOpen, { assigned: agent, value: '0' });
    const pi = randomUUID();
    await client`INSERT INTO proforma_invoices (id, organization_id, lead_id, kind, status, data, grand_total, received_total, number, currency)
      VALUES (${pi}, ${orgA}, ${l}, 'proforma', 'sent', ${JSON.stringify({ items: [{ id: 'a', description: 'Lot 9', qty: 50, unit: 'sqft', rate: 200 }] })}::jsonb, 10000, 0, 'PI-1', 'INR')`;
    expect(await writers.syncProforma(orgA, pi)).toBeNull(); // sent, nothing paid: not a sale yet
    await client`UPDATE proforma_invoices SET status = 'accepted', accepted_at = now() WHERE id = ${pi}`;
    const a = await writers.syncProforma(orgA, pi);
    const b = await writers.syncProforma(orgA, pi);
    expect(a!.id).toBe(b!.id);
    expect(a).toMatchObject({
      status: 'booked',
      value: '10000.00',
      source: 'proforma',
    });
    await client`UPDATE proforma_invoices SET received_total = 10000 WHERE id = ${pi}`;
    expect((await writers.syncProforma(orgA, pi))!).toMatchObject({
      status: 'paid',
      paidAmount: '10000.00',
    });

    const td = randomUUID();
    await client`INSERT INTO trade_deals (id, organization_id, deal_no, customer_lead_id, stage, qty, customer_rate, total_value, owner_user_id)
      VALUES (${td}, ${orgA}, ${Math.floor(Math.random() * 1e6)}, ${l}, 'NEGOTIATING', 100, 90, 9000, ${agent})`;
    expect(await writers.syncTradeDeal(orgA, td)).toBeNull();
    await client`UPDATE trade_deals SET stage = 'AGREED' WHERE id = ${td}`;
    const t1 = await writers.syncTradeDeal(orgA, td);
    const t2 = await writers.syncTradeDeal(orgA, td);
    expect(t1!.id).toBe(t2!.id);
    expect(t1).toMatchObject({
      status: 'booked',
      value: '9000.00',
      salespersonId: agent,
    });

    const l2 = await lead(orgA, stage.aOpen);
    const m1 = await writers.syncMarkedCustomer({
      organizationId: orgA,
      leadId: l2,
      userId: owner,
      saleValue: 700,
    });
    const m2 = await writers.syncMarkedCustomer({
      organizationId: orgA,
      leadId: l2,
      userId: owner,
      saleValue: 700,
    });
    expect(m1!.id).toBe(m2!.id);
    expect(m1).toMatchObject({
      value: '700.00',
      valueStanding: 'exact',
      sourceId: `lead:${l2}`,
    });
    // No amount and sales already on the lead: nothing extra.
    expect(
      await writers.syncMarkedCustomer({
        organizationId: orgA,
        leadId: l,
        userId: owner,
      }),
    ).toBeNull();
    // A person's edit is kept when the source syncs again.
    await sales.updateSale(ownerV, a!.id, { value: 9500 });
    expect((await writers.syncProforma(orgA, pi))!.value).toBe('9500.00');
  });

  it('visibility: an agent sees the sales of their own leads only', async () => {
    const mine = await lead(orgA, stage.aOpen, { assigned: agent });
    const theirs = await lead(orgA, stage.aOpen, { assigned: other });
    const s1 = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'vis-1',
      leadId: mine,
      saleDate: '2026-11-01',
      value: 1,
    });
    const s2 = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'vis-2',
      leadId: theirs,
      saleDate: '2026-11-01',
      value: 1,
    });
    const s3 = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'vis-3',
      saleDate: '2026-11-01',
      value: 1,
    });
    const ids = (await sales.list(agentV, { limit: 200 })).items.map(
      (i) => i.id,
    );
    expect(ids).toContain(s1!.sale.id);
    expect(ids).not.toContain(s2!.sale.id);
    expect(ids).not.toContain(s3!.sale.id);
    await expect(sales.detail(agentV, s2!.sale.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(sales.historyForLead(agentV, theirs)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(
      sales.updateSale(agentV, s2!.sale.id, { value: 5 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const ownerIds = (await sales.list(ownerV, { limit: 200 })).items.map(
      (i) => i.id,
    );
    expect(ownerIds).toEqual(
      expect.arrayContaining([s1!.sale.id, s2!.sale.id, s3!.sale.id]),
    );
    const byPerson = await sales.totals(ownerV, 'salesperson', {});
    expect(byPerson.groups.length).toBeGreaterThan(0);
    for (const g of ['period', 'customer', 'family', 'leadSource'] as const) {
      const t = await sales.totals(ownerV, g, { period: 'week' });
      expect(t.groups.length).toBeGreaterThan(0);
    }
    const month = await sales.totals(ownerV, 'period', {
      from: '2026-11-01',
      to: '2026-11-30',
    });
    expect(month.groups[0].key).toBe('2026-11-01');
    // An agent's totals count only their own leads' sales.
    const agentTotal = await sales.totals(agentV, 'period', {});
    expect(agentTotal.sales).toBeLessThan(
      (await sales.totals(ownerV, 'period', {})).sales,
    );
  });

  it('tenant isolation: another org never sees, edits or links the sale; row-level security holds', async () => {
    const r = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'iso-1',
      saleDate: '2026-11-01',
      value: 42,
    });
    const ownerB = { organizationId: orgB, userId: owner, role: 'owner' };
    await expect(sales.detail(ownerB, r!.sale.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect((await sales.list(ownerB)).items.map((i) => i.id)).not.toContain(
      r!.sale.id,
    );
    const leadB = await lead(orgB, stage.bOpen);
    await expect(
      sales.linkToLead(orgA, r!.sale.id, leadB, owner),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      sales.updateSale(ownerB, r!.sale.id, { value: 1 }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const count = (org: string) =>
      client.begin(async (tx) => {
        await tx`select set_config('app.current_org_id', ${org}, true)`;
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        const [x] =
          await tx`select count(*)::int as n from public.sales where id = ${r!.sale.id}`;
        return x.n as number;
      });
    expect(await count(orgA)).toBe(1);
    expect(await count(orgB)).toBe(0);
  });
});
