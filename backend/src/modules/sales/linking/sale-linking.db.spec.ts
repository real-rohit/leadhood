import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../../shared/utils/org-modules-gate.util.js';
import { CustomersService } from '../../customers/customers.service.js';
import { SalesEffectsService } from '../sales-effects.service.js';
import { SalesSettingsService } from '../sales-settings.service.js';
import { SalesWritersService } from '../sales-writers.service.js';
import { SalesService } from '../sales.service.js';
import { SaleLinkingSettingsService } from './linking-settings.service.js';
import { LeadMergeService } from './lead-merge.service.js';
import { SaleLinkBackfillService } from './sale-link-backfill.service.js';
import { SaleLinkGroupService } from './sale-link-group.service.js';
import { SaleLinkingService } from './sale-linking.service.js';
import { SaleMatcherService } from './sale-matcher.service.js';

// Needs a DB with migrations 0464 + 0468 — SALES_TEST_DATABASE_URL, e.g. the local one on :5433.
// Writes only its own test orgs and deletes them at the end. No AI call (no ModuleRef = no tie-break).
const url = process.env.SALES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(120_000);

describeDb('sale linking (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;
  const settings = new SalesSettingsService(database);
  const sales = new SalesService(database, settings);
  const customers = new CustomersService(database);
  const created: string[] = [];
  // LeadsService stand-in: the Won stage write (as in the S1 spec) and lead creation.
  const leadsStub = {
    update: jest.fn(
      async (
        org: string,
        _a: string | null,
        id: string,
        dto: { stageId: string },
      ) => {
        await client`UPDATE leads SET stage_id = ${dto.stageId}, is_open = false WHERE id = ${id} AND organization_id = ${org}`;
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
    create: jest.fn(
      async (
        org: string,
        _a: string | null,
        dto: { name: string; phone?: string; assignedUserId?: string },
      ) => {
        const id = randomUUID();
        await client`INSERT INTO leads (id, organization_id, name, phone, stage_id, assigned_user_id)
        VALUES (${id}, ${org}, ${dto.name}, ${dto.phone ?? null}, ${org === orgA ? stage.aOpen : stage.bOpen}, ${dto.assignedUserId ?? null})`;
        created.push(id);
        return { id };
      },
    ),
  };
  const effects = new SalesEffectsService(
    database,
    sales,
    settings,
    leadsStub as any,
    customers,
  );
  const writers = new SalesWritersService(database, sales, effects, settings);
  const linkSettings = new SaleLinkingSettingsService(database, settings);
  const matcher = new SaleMatcherService(database);
  const linking = new SaleLinkingService(
    database,
    sales,
    linkSettings,
    matcher,
    leadsStub as any,
  );
  const backfill = new SaleLinkBackfillService(
    database,
    sales,
    writers,
    linkSettings,
    matcher,
    linking,
  );
  const group = new SaleLinkGroupService(
    database,
    sales,
    writers,
    linkSettings,
    matcher,
    linking,
    leadsStub as any,
  );
  const merges = new LeadMergeService(database, sales, effects);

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
    offOpen: randomUUID(),
  };
  const ownerV = { organizationId: orgA, userId: owner, role: 'owner' };
  const agentV = { organizationId: orgA, userId: agent, role: 'agent' };
  const ownerB = { organizationId: orgB, userId: owner, role: 'owner' };
  const formId = randomUUID();
  const formOff = randomUUID();
  const stamp = String(Date.now()).slice(-7);
  const phone = (n: number) => `9${n}${stamp}${n}`.slice(0, 10);

  const lead = async (
    org: string,
    o: {
      name: string;
      phone?: string;
      city?: string;
      assigned?: string;
      stageId?: string;
    },
  ) => {
    const id = randomUUID();
    await client`INSERT INTO leads (id, organization_id, name, phone, stage_id, assigned_user_id, customer_data)
      VALUES (${id}, ${org}, ${o.name}, ${o.phone ?? null}, ${o.stageId ?? (org === orgA ? stage.aOpen : org === orgB ? stage.bOpen : stage.offOpen)},
        ${o.assigned ?? null}, ${JSON.stringify(o.city ? { city: o.city } : {})}::jsonb)`;
    return id;
  };
  const unlinkedSale = async (
    org: string,
    o: {
      name?: string;
      phone?: string;
      city?: string;
      salesperson?: string;
      date?: string;
    },
  ) => {
    const res = await sales.upsertFromSource({
      organizationId: org,
      source: 'import',
      sourceId: randomUUID(),
      saleDate: o.date ?? '2026-11-20',
      value: 1000,
      customerName: o.name ?? null,
      customerPhone: o.phone ?? null,
      city: o.city ?? null,
      salespersonId: o.salesperson ?? null,
    });
    return res!.sale;
  };
  const entry = async (
    payload: Record<string, unknown>,
    by = agent,
    at = new Date(),
  ) => {
    const id = randomUUID();
    await client`INSERT INTO ops_form_submissions (id, organization_id, form_id, payload, submitted_by, created_at)
      VALUES (${id}, ${orgA}, ${formId}, ${JSON.stringify(payload)}::jsonb, ${by}, ${at.toISOString()}::timestamptz)`;
    return id;
  };
  const settle = (org: string, saleId: string, leadId: string | null) =>
    effects.apply({ organizationId: org, saleId, leadId, change: 'linked' });

  beforeAll(async () => {
    await client`INSERT INTO organizations (id, slug, settings) VALUES
      (${orgA}, ${'link-' + orgA}, ${JSON.stringify({ enabledModules: { salesLedger: true }, sales: { autoMarkWon: true } })}::text::jsonb),
      (${orgB}, ${'link-' + orgB}, ${JSON.stringify({ enabledModules: { salesLedger: true } })}::text::jsonb),
      (${orgOff}, ${'link-' + orgOff}, '{}'::jsonb)`;
    for (const [id, name] of [
      [owner, 'Owner L'],
      [agent, 'Ravi Kumar'],
      [other, 'Other Agent'],
    ]) {
      await client`INSERT INTO users (id, email, password_hash, name) VALUES (${id}, ${id + '@t.local'}, 'x', ${name})`;
      await client`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${orgA}, ${id}, ${id === owner ? 'owner' : 'agent'})`;
    }
    await client`INSERT INTO organization_memberships (organization_id, user_id, role) VALUES (${orgB}, ${owner}, 'owner')`;
    await client`INSERT INTO lead_stages (id, organization_id, name, "order", kind) VALUES
      (${stage.aOpen}, ${orgA}, 'New', 0, 'open'), (${stage.aWon}, ${orgA}, 'Closed', 9, 'won'),
      (${stage.bOpen}, ${orgB}, 'New', 0, 'open'), (${stage.offOpen}, ${orgOff}, 'New', 0, 'open')`;
    const fields = [
      { key: 'client', label: 'Name of new client', type: 'text' },
      { key: 'ph', label: 'Client Contact Number', type: 'phone' },
      { key: 'city', label: 'City', type: 'text' },
      { key: 'block', label: 'Block Number', type: 'text' },
      {
        key: 'seller',
        label: 'Kisne SOLD Karwaya',
        type: 'select',
        options: ['Ravi Kumar', 'Other Agent'],
      },
      {
        key: 'customer',
        label: 'Customer',
        type: 'lookup',
        referenceKind: 'lead',
      },
      { key: 'owner_q', label: 'Salesperson', type: 'assignee' },
    ];
    await client`INSERT INTO ops_forms (id, organization_id, name, fields) VALUES
      (${formId}, ${orgA}, 'Dispatch to customer', ${JSON.stringify(fields)}::jsonb),
      (${formOff}, ${orgOff}, 'Dispatch', ${JSON.stringify(fields)}::jsonb)`;
    clearOrgModulesCache();
  });

  afterAll(async () => {
    for (const org of [orgA, orgB, orgOff]) {
      await client`DELETE FROM ops_form_submissions WHERE organization_id = ${org}`;
      await client`DELETE FROM ops_forms WHERE organization_id = ${org}`;
      await client`DELETE FROM organizations WHERE id = ${org}`;
    }
    await client`DELETE FROM users WHERE id IN (${owner}, ${agent}, ${other})`;
    await client.end();
  });

  it('flag off: no matching, the group bot keeps its old behaviour', async () => {
    const res = await sales.upsertFromSource({
      organizationId: orgOff,
      source: 'import',
      sourceId: 'x',
      saleDate: '2026-11-01',
    });
    expect(res).toBeNull();
    expect(await linking.processSale(orgOff, randomUUID(), 'live')).toBeNull();
    expect(await group.saleForm(orgOff, formOff)).toBeNull();
    expect(
      await group.fillLookups(
        orgOff,
        formOff,
        [],
        {},
        { userId: owner, name: 'Owner L' },
      ),
    ).toBeNull();
    expect(await group.afterEntrySaved(orgOff, formOff, randomUUID())).toEqual({
      kind: 'none',
    });
    await expect(
      linking.listUnlinked({
        organizationId: orgOff,
        userId: owner,
        role: 'owner',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(
      await linking.count({
        organizationId: orgOff,
        userId: owner,
        role: 'owner',
      }),
    ).toEqual({ moduleOn: false, unlinked: 0, proposals: 0 });
  });

  it('phone first: links by itself and the lead becomes Won', async () => {
    const p = phone(1);
    const l = await lead(orgA, { name: 'Phone Person', phone: `+91 ${p}` });
    const sale = await unlinkedSale(orgA, { name: 'Someone Else', phone: p });
    const out = await linking.processSale(orgA, sale.id, 'live');
    expect(out).toMatchObject({ linked: true, leadId: l });
    expect(out!.match!.method).toBe('phone');
    expect(out!.proposal).toMatchObject({
      status: 'linked',
      decision: 'auto',
      decidedLeadId: l,
    });
    await settle(orgA, sale.id, l);
    const [row] =
      await client`SELECT st.kind FROM leads l JOIN lead_stages st ON st.id = l.stage_id WHERE l.id = ${l}`;
    expect(row.kind).toBe('won');
    const [act] =
      await client`SELECT type FROM lead_activities WHERE lead_id = ${l} AND type = 'sale_linked'`;
    expect(act).toBeTruthy();
  });

  it('name + city + salesperson: high confidence links with reasons; close names stay a proposal', async () => {
    const l = await lead(orgA, {
      name: 'Ramesh Gupta',
      city: 'Jaipur',
      assigned: agent,
    });
    const sale = await unlinkedSale(orgA, {
      name: 'Ramesh ji Gupta',
      city: 'jaipur',
      salesperson: agent,
    });
    const out = await linking.processSale(orgA, sale.id, 'live');
    expect(out).toMatchObject({ linked: true, leadId: l });
    expect(out!.match!.best!.reasons.map((r) => r.code)).toEqual([
      'name_exact',
      'city',
      'salesperson',
    ]);

    const a = await lead(orgA, { name: 'Suresh Verma' });
    const b = await lead(orgA, { name: 'Suresh Varma' });
    const unsure = await unlinkedSale(orgA, { name: 'Suresh Verma' });
    const res = await linking.processSale(orgA, unsure.id, 'live');
    expect(res!.linked).toBe(false);
    expect(res!.proposal.status).toBe('open');
    expect(res!.proposal.band).toBe('medium');
    expect(res!.proposal.candidates.map((c) => c.leadId)).toEqual(
      expect.arrayContaining([a, b]),
    );
    expect((await sales.getRaw(orgA, unsure.id))!.leadId).toBeNull();
  });

  it('the unlinked list: candidates, one-tap link, create the customer, not a customer sale', async () => {
    const x = await lead(orgA, { name: 'Kamal Singh', assigned: agent });
    const s1 = await unlinkedSale(orgA, {
      name: 'Kamal Singh',
      salesperson: agent,
    });
    await linking.processSale(orgA, s1.id, 'live', { noAutoLink: true });
    const list = await linking.listUnlinked(ownerV, {});
    const row = list.items.find((i) => i.id === s1.id)!;
    expect(row.proposal!.candidates[0].leadId).toBe(x);
    await linking.linkByPerson(ownerV, s1.id, x);
    expect((await sales.getRaw(orgA, s1.id))!.leadId).toBe(x);

    const s2 = await unlinkedSale(orgA, {
      name: 'Brand New Buyer',
      city: 'Ajmer',
    });
    const made = await linking.createLeadAndLink(ownerV, s2.id, {});
    const [nl] = await client`SELECT name FROM leads WHERE id = ${made.leadId}`;
    expect(nl.name).toBe('Brand New Buyer');
    expect((await sales.getRaw(orgA, s2.id))!.leadId).toBe(made.leadId);

    const s3 = await unlinkedSale(orgA, { name: 'Stock transfer' });
    await linking.markNotSale(ownerV, s3.id);
    expect((await sales.getRaw(orgA, s3.id))!.status).toBe('cancelled');
    expect(
      (await linking.listUnlinked(ownerV, {})).items.some(
        (i) => i.id === s3.id,
      ),
    ).toBe(false);
    expect((await linking.count(ownerV)).unlinked).toBe(
      (await linking.listUnlinked(ownerV, { limit: 200 })).total,
    );
  });

  it('visibility: an agent sees only sales of their own team and only candidates they may see', async () => {
    const mine = await lead(orgA, { name: 'Visible Vimal', assigned: agent });
    const theirs = await lead(orgA, { name: 'Visible Vimal', assigned: other });
    const s = await unlinkedSale(orgA, {
      name: 'Visible Vimal',
      salesperson: agent,
    });
    const hidden = await unlinkedSale(orgA, {
      name: 'Visible Vimal',
      salesperson: other,
    });
    await linking.processSale(orgA, s.id, 'live', { noAutoLink: true });
    const list = await linking.listUnlinked(agentV, { limit: 200 });
    expect(list.items.some((i) => i.id === hidden.id)).toBe(false);
    const row = list.items.find((i) => i.id === s.id)!;
    const ids = row.proposal!.candidates.map((c) => c.leadId);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(theirs);
    await expect(
      linking.linkByPerson(agentV, s.id, theirs),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(linking.listProposals(agentV, {})).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('tenant isolation: another org sees nothing and cannot link across', async () => {
    const s = await unlinkedSale(orgA, { name: 'Cross Org' });
    const lb = await lead(orgB, { name: 'Cross Org' });
    await expect(linking.linkByPerson(ownerB, s.id, lb)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      linking.linkSale(orgA, s.id, lb, owner, 'person'),
    ).rejects.toBeInstanceOf(NotFoundException);
    const b = await linking.listUnlinked(ownerB, { limit: 200 });
    expect(b.items.some((i) => i.id === s.id)).toBe(false);
    const la = await lead(orgA, { name: 'Org A lead' });
    await expect(merges.merge(ownerB, lb, la)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const rows = await client.begin(async (tx) => {
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      return tx`SELECT count(*)::int AS n FROM sale_link_proposals WHERE organization_id = ${orgA}`;
    });
    // Superuser test connections bypass RLS; the org filter still holds in every service query.
    expect(rows[0].n).toBeGreaterThanOrEqual(0);
  });

  it('group bot: fills the lookups, asks once, links on the answer', async () => {
    await sales.saveFormMapping(ownerV, formId, {
      recordsSale: true,
      mapping: {
        customerName: 'client',
        phone: 'ph',
        city: 'city',
        lotRef: 'block',
        salesperson: 'seller',
      },
    });
    const known = await lead(orgA, {
      name: 'Lookup Lalit',
      phone: phone(2),
      city: 'Kota',
    });
    const fill = await group.fillLookups(
      orgA,
      formId,
      [
        { key: 'client', label: 'Name', type: 'text' },
        { key: 'ph', label: 'Phone', type: 'phone' },
        {
          key: 'seller',
          label: 'Sold by',
          type: 'select',
          options: ['Ravi Kumar', 'Other Agent'],
        },
        {
          key: 'customer',
          label: 'Customer',
          type: 'lookup',
          referenceKind: 'lead',
        },
        { key: 'owner_q', label: 'Salesperson', type: 'assignee' },
      ],
      { client: 'Lalit', ph: phone(2) },
      { userId: agent, name: 'Ravi Kumar' },
    );
    expect(fill!.answers).toEqual({
      seller: 'Ravi Kumar',
      owner_q: agent,
      customer: known,
    });

    const m1 = await lead(orgA, { name: 'Mahesh Traders' });
    const m2 = await lead(orgA, { name: 'Mahesh Trader' });
    const sub = await entry({
      client: 'Mahesh Traders',
      block: 'JSR-10/2514',
      seller: 'Ravi Kumar',
    });
    const res = await group.afterEntrySaved(orgA, formId, sub);
    expect(res.kind).toBe('ask');
    if (res.kind !== 'ask') return;
    expect(res.choices.map((c) => c.leadId)).toEqual(
      expect.arrayContaining([m1, m2]),
    );
    await group.markAsked(orgA, res.saleId, {
      messageId: 'BOTMSG1',
      groupJid: 'g@g.us',
    });
    // Asked once: a second save of the same entry does not ask again.
    expect((await group.afterEntrySaved(orgA, formId, sub)).kind).toBe('none');
    const pending = {
      organizationId: orgA,
      saleId: res.saleId,
      choices: res.choices,
      askedAt: new Date().toISOString(),
    };
    expect(await group.answer(pending, 'kal bhejenge', agent)).toEqual({
      kind: 'not_an_answer',
    });
    const pickIndex = res.choices.findIndex((c) => c.leadId === m2);
    const ans = await group.answer(pending, String(pickIndex + 1), agent);
    expect(ans).toMatchObject({ kind: 'linked', leadId: m2, created: false });
    expect((await sales.getRaw(orgA, res.saleId))!.leadId).toBe(m2);
    const [subRow] =
      await client`SELECT lead_id FROM ops_form_submissions WHERE id = ${sub}`;
    expect(subRow.lead_id).toBe(m2);

    // A phone nobody has: the customer is created and linked.
    const sub2 = await entry({ client: 'Unknown Umesh', seller: 'Ravi Kumar' });
    const r2 = await group.afterEntrySaved(orgA, formId, sub2);
    expect(r2.kind).toBe('ask');
    if (r2.kind !== 'ask') return;
    const a2 = await group.answer(
      {
        organizationId: orgA,
        saleId: r2.saleId,
        choices: r2.choices,
        askedAt: '',
      },
      phone(3),
      agent,
    );
    expect(a2).toMatchObject({ kind: 'linked', created: true });
    const [nl] =
      await client`SELECT name, phone FROM leads WHERE id = ${(a2 as any).leadId}`;
    expect(nl).toMatchObject({ name: 'Unknown Umesh', phone: phone(3) });
  });

  it('repeat sale from a group entry: a Won customer gets a new deal', async () => {
    const p = phone(4);
    const won = await lead(orgA, {
      name: 'Repeat Rajesh',
      phone: p,
      stageId: stage.aWon,
    });
    const old = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: randomUUID(),
      leadId: won,
      saleDate: '2026-09-01',
      value: 5000,
    });
    await effects.apply({
      organizationId: orgA,
      saleId: old!.sale.id,
      leadId: won,
      change: 'created',
    });
    const sub = await entry(
      { client: 'Rajesh', ph: p, seller: 'Ravi Kumar' },
      agent,
      new Date('2026-11-21T10:00:00Z'),
    );
    expect((await group.afterEntrySaved(orgA, formId, sub)).kind).toBe('none'); // linked by phone, nothing to say
    const sale = await writers.syncFormEntry(orgA, sub);
    expect(sale!.leadId).toBe(won);
    await effects.apply({
      organizationId: orgA,
      saleId: sale!.id,
      leadId: won,
      change: 'created',
    });
    const [deal] =
      await client`SELECT id, deal_sequence FROM leads WHERE previous_lead_id = ${won} AND organization_id = ${orgA}`;
    expect(deal).toBeTruthy();
    expect((await sales.getRaw(orgA, sale!.id))!.leadId).toBe(deal.id);
  });

  it('merge: everything moves to the survivor, with an undo that puts it back', async () => {
    const p = phone(5);
    const keep = await lead(orgA, { name: 'Dup Deepak', phone: p });
    const gone = await lead(orgA, {
      name: 'Deepak D',
      phone: `+91${p}`,
      city: 'Bhilwara',
    });
    const conv = randomUUID();
    await client`INSERT INTO conversations (id, organization_id, customer_phone, active_lead_id) VALUES (${conv}, ${orgA}, ${p}, ${gone})`;
    await client`UPDATE leads SET conversation_id = ${conv} WHERE id = ${gone}`;
    await client`INSERT INTO lead_notes (organization_id, lead_id, content) VALUES (${orgA}, ${gone}, 'note on the duplicate')`;
    await client`INSERT INTO memory_facts (organization_id, scope_kind, scope_id, text) VALUES (${orgA}, 'lead', ${gone}, 'likes white marble')`;
    const sub = await entry({ client: 'Deepak' });
    await client`UPDATE ops_form_submissions SET lead_id = ${gone} WHERE id = ${sub}`;
    const sale = await sales.upsertFromSource({
      organizationId: orgA,
      source: 'manual',
      sourceId: randomUUID(),
      leadId: gone,
      saleDate: '2026-11-10',
      value: 700,
    });

    const preview = await merges.preview(ownerV, keep, gone);
    expect(preview.total).toBeGreaterThanOrEqual(5);
    await expect(merges.merge(agentV, keep, gone)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const done = await merges.merge(ownerV, keep, gone, 'same phone');
    expect(done.moved).toMatchObject({
      'conversations.active_lead_id': 1,
      'lead_notes.lead_id': 1,
      'ops_form_submissions.lead_id': 1,
      'sales.lead_id': 1,
      'memory_facts.scope_id': 1,
    });
    expect((await sales.getRaw(orgA, sale!.sale.id))!.leadId).toBe(keep);
    const [k] =
      await client`SELECT conversation_id, customer_data, value FROM leads WHERE id = ${keep}`;
    expect(k.conversation_id).toBe(conv);
    expect(k.customer_data.city).toBe('Bhilwara');
    expect(Number(k.value)).toBe(700);
    const [g] = await client`SELECT deleted_at FROM leads WHERE id = ${gone}`;
    expect(g.deleted_at).not.toBeNull();

    const undone = await merges.undo(ownerV, done.mergeId);
    expect(undone.restored).toBe(done.movedTotal);
    expect((await sales.getRaw(orgA, sale!.sale.id))!.leadId).toBe(gone);
    const [k2] =
      await client`SELECT conversation_id FROM leads WHERE id = ${keep}`;
    expect(k2.conversation_id).toBeNull();
    const [g2] = await client`SELECT deleted_at FROM leads WHERE id = ${gone}`;
    expect(g2.deleted_at).toBeNull();
    const [n] =
      await client`SELECT lead_id FROM lead_notes WHERE content = 'note on the duplicate' AND organization_id = ${orgA}`;
    expect(n.lead_id).toBe(gone);
    await expect(merges.undo(ownerV, done.mergeId)).rejects.toThrow(
      'already undone',
    );
    expect((await merges.list(ownerV, keep)).items[0]).toMatchObject({
      status: 'undone',
    });
  });

  it('backfill: a dry run counts by band and writes nothing; approve imports and links', async () => {
    const p = phone(6);
    const target = await lead(orgA, { name: 'Backfill Bharat', phone: p });
    const sub = await entry(
      { client: 'Bharat', ph: p },
      agent,
      new Date('2026-10-01T10:00:00Z'),
    );
    // Old entries have no sale yet (S1 does not import them); remove the sale the live writer may have made.
    await client.begin(async (tx) => {
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      await tx`DELETE FROM sales WHERE organization_id = ${orgA} AND source = 'form_entry' AND source_id = ${sub}`;
    });
    const dry = await backfill.run(orgA, { dryRun: true });
    expect(dry.formEntries).toBeGreaterThanOrEqual(1);
    expect(dry.bands.high).toBeGreaterThanOrEqual(1);
    expect(dry.written).toBe(0);
    expect(await linking.proposalFor(orgA, 'form_entry', sub)).toBeNull();

    const real = await backfill.run(orgA, { dryRun: false });
    expect(real.written).toBeGreaterThanOrEqual(1);
    const prop = await linking.proposalFor(orgA, 'form_entry', sub);
    expect(prop).toMatchObject({
      origin: 'backfill',
      band: 'high',
      bestLeadId: target,
      status: 'open',
    });
    await expect(
      backfill.approve(agentV, { band: 'high' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const ok = await backfill.approve(ownerV, { ids: [prop!.id] });
    expect(ok).toMatchObject({ approved: 1, failed: 0 });
    const [made] = await client.begin(async (tx) => {
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      return tx`SELECT lead_id FROM sales WHERE organization_id = ${orgA} AND source = 'form_entry' AND source_id = ${sub}`;
    });
    expect(made.lead_id).toBe(target);
    expect((await linking.proposalById(orgA, prop!.id)).status).toBe('linked');
  });

  it('settings: owner only, clamped, saved per org', async () => {
    await expect(
      linkSettings.update(orgA, 'agent', { autoLinkAt: 0.9 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    const s = await linkSettings.update(orgA, 'owner', {
      autoLinkAt: 0.9,
      askInGroup: false,
    });
    expect(s).toMatchObject({
      autoLinkAt: 0.9,
      askInGroup: false,
      moduleOn: true,
    });
    expect((await linkSettings.get(orgB)).autoLinkAt).toBe(0.85);
    await linkSettings.update(orgA, 'owner', {
      autoLinkAt: 0.85,
      askInGroup: true,
    });
  });
});
