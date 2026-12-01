import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { BadRequestException } from '@nestjs/common';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { SalesSettingsService } from '../sales-settings.service.js';
import { SalesWritersService } from '../sales-writers.service.js';
import { SalesService } from '../sales.service.js';
import { SalesValueService } from './sales-value.service.js';

// Needs a DB with migrations 0464 and 0469: SALES_TEST_DATABASE_URL (the local one on :5433).
// Writes only its own test orgs and deletes them at the end.
const url = process.env.SALES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

describeDb('sale values S3 (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const settings = new SalesSettingsService(database);
  const sales = new SalesService(database, settings);
  const value = new SalesValueService(database, sales, settings, null as any);
  const writers = new SalesWritersService(
    database,
    sales,
    { apply: async () => undefined } as any,
    settings,
  );

  const orgA = randomUUID(); // ledger on, estimates on
  const orgB = randomUUID(); // ledger on, S3 settings off (= S1)
  const owner = randomUUID();
  const ownerA = { organizationId: orgA, userId: owner, role: 'owner' };
  const ownerB = { organizationId: orgB, userId: owner, role: 'owner' };
  const stageA = randomUUID();
  const productA = randomUUID();

  /** What the event bus would do after a write (no bus in this test). */
  const settle = (org: string, saleId: string) =>
    value.onSaleRecorded({
      organizationId: org,
      saleId,
      leadId: null,
      change: 'created',
    });
  const upsert = (
    org: string,
    sourceId: string,
    extra: Record<string, unknown> = {},
  ) =>
    sales.upsertFromSource({
      organizationId: org,
      source: 'form_entry',
      sourceId,
      saleDate: '2026-11-20',
      items: [{ lotRef: '5/211', quantity: 875, unit: 'sqft' }],
      ...extra,
    } as any);
  const row = async (org: string, id: string) => (await sales.getRaw(org, id))!;

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'sv-' + orgA}, ${JSON.stringify({ enabledModules: { salesLedger: true }, salesValue: { estimateMissing: true } })}::text::jsonb),
      (${orgB}, ${'sv-' + orgB}, ${JSON.stringify({ enabledModules: { salesLedger: true } })}::text::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${owner}, ${owner + '@t.local'}, 'x', 'Owner V')`;
    await client`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${orgA}, ${owner}, 'owner'), (${orgB}, ${owner}, 'owner')`;
    await client`INSERT INTO lead_stages (id, organization_id, name, "order", kind) VALUES (${stageA}, ${orgA}, 'New', 0, 'open')`;
    const product = (
      id: string,
      org: string,
      name: string,
      price: number,
      lot: string,
    ) =>
      client`INSERT INTO products (id, organization_id, type, name, slug, base_price, pricing_type, unit, currency, metadata)
        VALUES (${id}, ${org}, 'product', ${name}, ${'p-' + id}, ${price}, 'unit', 'sqft', 'INR', ${JSON.stringify({ block_number: lot })}::text::jsonb)`;
    await product(
      productA,
      orgA,
      'Cappuccino White (Block 5/211)',
      219,
      '5/211',
    );
    await product(randomUUID(), orgA, 'Rare Onyx (Block 9/99)', 0, '9/99');
    // Another org's product with a lot of the same name must never price orgA's sales.
    await product(randomUUID(), orgB, 'Other (Block 7/7)', 999, '7/7');
    // Price history: 200 until 2026-11-10, then 219.
    await client`INSERT INTO product_change_log (organization_id, product_id, action, details, via, created_at)
      VALUES (${orgA}, ${productA}, 'updated', ${JSON.stringify({ changes: { basePrice: { from: 200, to: 219 } } })}::text::jsonb, 'web', '2026-11-10T06:00:00Z')`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    for (const org of [orgA, orgB]) {
      await client.begin(async (tx) => {
        await tx`select set_config('app.current_org_id', ${org}, true)`;
        await tx`DELETE FROM sales WHERE organization_id = ${org}`;
      });
      await client`DELETE FROM product_change_log WHERE organization_id = ${org}`;
      await client`DELETE FROM products WHERE organization_id = ${org}`;
      await client`DELETE FROM organizations WHERE id = ${org}`;
    }
    await client`DELETE FROM users WHERE id = ${owner}`;
    await client.end();
  });

  it('settings off = S1: a sale with no value stays missing, nothing is estimated', async () => {
    const r = await upsert(orgB, 'b-1', {
      items: [{ lotRef: '7/7', quantity: 10 }],
    });
    await settle(orgB, r!.sale.id);
    const s = await row(orgB, r!.sale.id);
    expect(s.valueStanding).toBe('missing');
    expect(s.value).toBeNull();
    expect(s.metadata.valueBasis).toBeUndefined();
  });

  it('estimate = quantity × the product price at the sale date, marked estimated with the basis', async () => {
    const r = await upsert(orgA, 'a-1');
    await settle(orgA, r!.sale.id);
    const s = await row(orgA, r!.sale.id);
    expect(s.valueStanding).toBe('estimated');
    expect(Number(s.value)).toBe(191625); // 875 × 219
    expect((s.metadata.valueBasis as any).text).toBe(
      'Estimated: 875 sqft × INR 219 (price of Cappuccino White (Block 5/211) on 2026-11-20)',
    );
    // A sale before the price change uses the old price.
    const old = await upsert(orgA, 'a-old', { saleDate: '2026-11-01' });
    await settle(orgA, old!.sale.id);
    expect(Number((await row(orgA, old!.sale.id)).value)).toBe(175000); // 875 × 200
  });

  it('never an estimate when the price is on request or the quantity unknown (stays missing, reason kept)', async () => {
    const por = await upsert(orgA, 'a-por', {
      items: [{ lotRef: '9/99', quantity: 100 }],
    });
    await settle(orgA, por!.sale.id);
    expect(await row(orgA, por!.sale.id)).toMatchObject({
      valueStanding: 'missing',
      value: null,
    });
    expect((await row(orgA, por!.sale.id)).metadata.valueMissingReason).toBe(
      'price_on_request',
    );
    const noQ = await upsert(orgA, 'a-noq', { items: [{ lotRef: '5/211' }] });
    await settle(orgA, noQ!.sale.id);
    expect((await row(orgA, noQ!.sale.id)).metadata.valueMissingReason).toBe(
      'no_quantity',
    );
  });

  it("tenant isolation: another org's product never prices this org's sale", async () => {
    const r = await upsert(orgA, 'a-iso', {
      items: [{ lotRef: '7/7', quantity: 10 }],
    });
    await settle(orgA, r!.sale.id);
    expect(await row(orgA, r!.sale.id)).toMatchObject({
      valueStanding: 'missing',
    });
    expect((await row(orgA, r!.sale.id)).metadata.valueMissingReason).toBe(
      'no_price',
    );
    // and the other org sees none of these sales
    const listB = await value.toConfirm(ownerB);
    expect(
      listB.items.every((i: any) => !String(i.sourceId).startsWith('a-')),
    ).toBe(true);
  });

  it("a person's value wins and locks: re-syncs and estimates leave it alone", async () => {
    const r = await upsert(orgA, 'a-lock');
    await settle(orgA, r!.sale.id);
    expect((await row(orgA, r!.sale.id)).valueStanding).toBe('estimated');
    const confirmed = await value.confirm(ownerA, r!.sale.id, {
      value: 200000,
    });
    expect(confirmed).toMatchObject({ value: 200000, valueStanding: 'exact' });
    // the source syncs again with no value: the person's value stays
    await upsert(orgA, 'a-lock', { value: null });
    await settle(orgA, r!.sale.id);
    const s = await row(orgA, r!.sale.id);
    expect(s).toMatchObject({ valueStanding: 'exact', value: '200000.00' });
    expect((s.metadata.valueGivenBy as any).userId).toBe(owner);
    expect(await value.estimate(orgA, s)).toEqual({ standing: 'exact' });
  });

  it('one tap confirms an estimate as it is; a missing value needs a number', async () => {
    const r = await upsert(orgA, 'a-tap');
    await settle(orgA, r!.sale.id);
    const ok = await value.confirm(ownerA, r!.sale.id, {});
    expect(ok).toMatchObject({
      value: 191625,
      valueStanding: 'exact',
      valueLocked: true,
    });
    expect((ok as any).valueGivenBy.confirmedEstimate).toBe(true);
    const por = await upsert(orgA, 'a-tap-por', {
      items: [{ lotRef: '9/99', quantity: 1 }],
    });
    await expect(
      value.confirm(ownerA, por!.sale.id, {}),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('a rate given in the group: total = quantity × rate, exact, locked, with who gave it', async () => {
    const r = await upsert(orgA, 'a-group', {
      items: [{ lotRef: '5/211', quantity: 100, unit: 'sqft' }],
    });
    const out = await value.recordGiven(
      orgA,
      r!.sale.id,
      { kind: 'rate', value: 210, currency: null, decidedBy: 'marker' },
      {
        userId: owner,
        name: 'Owner V',
        phone: '9812345678',
        via: 'whatsapp_group',
        text: '210 rate',
      },
    );
    expect(out).toMatchObject({ value: 21000, rate: 210, quantity: 100 });
    const s = await row(orgA, r!.sale.id);
    expect(s).toMatchObject({ valueStanding: 'exact', value: '21000.00' });
    expect(s.items[0]).toMatchObject({ rate: 210, amount: 21000 });
    expect(s.metadata.lockedFields).toEqual(
      expect.arrayContaining(['value', 'items']),
    );
    expect(s.metadata.valueGivenBy).toMatchObject({
      via: 'whatsapp_group',
      phone: '9812345678',
      text: '210 rate',
    });
    await upsert(orgA, 'a-group', {
      items: [{ lotRef: '5/211', quantity: 100 }],
      value: null,
    });
    expect((await row(orgA, r!.sale.id)).value).toBe('21000.00');
  });

  it('totals are per currency, never added across; conversion only at the owner’s rate', async () => {
    await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: 'a-usd',
      saleDate: '2026-11-21',
      value: 1000,
      currency: 'USD',
    });
    const list = await sales.list(ownerA, { limit: 200 });
    const inr = list.byCurrency.find((c) => c.currency === 'INR')!;
    const usd = list.byCurrency.find((c) => c.currency === 'USD')!;
    expect(usd.value).toBe(1000);
    expect(list.currency).toBe('INR');
    expect(list.totalValue).toBe(inr.value); // the USD sale is not in the INR total
    expect(list.converted).toBeNull();
    const t = await sales.totals(ownerA, 'period', { period: 'month' });
    expect(t.byCurrency.map((c) => c.currency).sort()).toEqual(['INR', 'USD']);
    expect(t.value).toBe(inr.value);
    await value.updateSettings(orgA, 'owner', {
      reportingCurrency: 'INR',
      fxRates: { USD: 84 },
    });
    const conv = await sales.list(ownerA, { limit: 200 });
    expect(conv.converted).toEqual({
      value: Math.round((inr.value + 84000) * 100) / 100,
      currency: 'INR',
      unconverted: [],
    });
    // rates merge by currency; removal only by name
    await value.updateSettings(orgA, 'owner', { fxRates: { EUR: 90 } });
    expect((await value.getSettings(orgA)).fxRates).toEqual({
      USD: 84,
      EUR: 90,
    });
    await value.updateSettings(orgA, 'owner', { fxRatesRemove: ['EUR'] });
    expect((await value.getSettings(orgA)).fxRates).toEqual({ USD: 84 });
  });

  it('the confirm list shows estimated and missing sales with counts; only owner / admin change settings', async () => {
    const list = await value.toConfirm(ownerA, { limit: 200 });
    expect(list.items.length).toBeGreaterThan(0);
    expect(
      list.items.every((i: any) =>
        ['estimated', 'missing'].includes(i.valueStanding),
      ),
    ).toBe(true);
    expect(list.estimatedValue + list.missingValue).toBe(list.total);
    const est = list.items.find((i: any) => i.valueStanding === 'estimated');
    expect(est?.valueBasis?.text).toMatch(/^Estimated: /);
    await expect(
      value.updateSettings(orgA, 'agent', { askInGroup: true }),
    ).rejects.toThrow('Only the owner or an admin');
  });

  it('"mark as customer" with the amount skipped on purpose is recorded as skipped', async () => {
    const leadId = randomUUID();
    await client`INSERT INTO leads (id, organization_id, name, stage_id, value) VALUES (${leadId}, ${orgA}, 'Mr Skip', ${stageA}, '0')`;
    const s = await writers.syncMarkedCustomer({
      organizationId: orgA,
      leadId,
      userId: owner,
      saleValue: null,
      valueSkipped: true,
    });
    expect(s).toMatchObject({ valueStanding: 'missing' });
    expect(s!.metadata).toMatchObject({
      valueSkipped: true,
      valueSkippedBy: owner,
    });
    await client`DELETE FROM leads WHERE id = ${leadId}`;
  });
});
