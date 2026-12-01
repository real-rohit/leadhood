import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as schema from '../../core/database/schema/index.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { DataHealthService } from './checks/data-health.service.js';
import { DqSettingsService } from './dq-settings.service.js';
import { StructuringService } from './structuring/structuring.service.js';
import { normalizedValueSql } from './value-lists/normalized-filter.util.js';
import { ValueListsService } from './value-lists/value-lists.service.js';

// Needs a DB with migration 0470 (DQ_TEST_DATABASE_URL, e.g. the local one on :5433).
// Writes only its own test orgs and deletes them at the end.
const url = process.env.DQ_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(90_000);

describeDb('data quality (database)', () => {
  const client = postgres(url || '', { max: 4, onnotice: () => {} });
  const db = drizzle(client, { schema });
  const database = { db } as any;

  const aiCalls: string[] = [];
  const fakeAi = {
    generateStructured: jest.fn(
      async (_org: string, op: string, prompt: string) => {
        aiCalls.push(op);
        if (op === 'data_quality_resolve')
          return {
            answers: [
              {
                n: 1,
                itemKey: '',
                newLabel: 'Makrana',
                region: 'Rajasthan',
                country: 'IN',
                sure: true,
              },
            ],
          };
        // structuring: the first text is a sale, the rest nothing
        const n = prompt.split('\n').length;
        return {
          items: Array.from({ length: n }, (_, i) =>
            i === 0
              ? {
                  n: 1,
                  kind: 'sale',
                  customerName: 'Mohan',
                  customerPhone: '',
                  amount: 52000,
                  currency: 'INR',
                  product: 'Kishangarh marble',
                  quantity: 400,
                  unit: 'sqft',
                  summary: 'Mohan bought 400 sqft of marble',
                  evidence: 'sold 400 sqft',
                  confidence: 'high',
                }
              : {
                  n: i + 1,
                  kind: 'none',
                  customerName: '',
                  customerPhone: '',
                  amount: 0,
                  currency: '',
                  product: '',
                  quantity: 0,
                  unit: '',
                  summary: '',
                  evidence: '',
                  confidence: 'low',
                },
          ),
        };
      },
    ),
  };
  const moduleRef = {
    get: (token: unknown) => (token === AiCoreService ? fakeAi : null),
  } as any;
  const lists = new ValueListsService(database, moduleRef);
  const health = new DataHealthService(database, lists, moduleRef);
  const settings = new DqSettingsService(database);
  const salesStub = {
    createManual: jest.fn(async () => ({ id: randomUUID() })),
    updateSale: jest.fn(),
  };
  const leadsStub = { addNote: jest.fn(async () => ({})) };
  const structuring = new StructuringService(
    database,
    settings,
    salesStub as any,
    leadsStub as any,
    moduleRef,
  );

  const orgA = randomUUID();
  const orgB = randomUUID();
  const owner = randomUUID();
  const stA = { open: randomUUID(), lost: randomUUID() };
  const stB = randomUUID();
  const ownerA = { organizationId: orgA, userId: owner, role: 'owner' };
  const ownerB = { organizationId: orgB, userId: owner, role: 'owner' };
  const agentA = { organizationId: orgA, userId: owner, role: 'agent' };
  const role = `dq_rls_${Date.now()}`;
  const phone = `9${String(Date.now()).slice(-9)}`;
  const leadIds: Record<string, string> = {};

  const lead = async (
    org: string,
    stageId: string,
    name: string,
    data: Record<string, unknown>,
    ph: string | null,
    conv = false,
  ) => {
    const id = randomUUID();
    let conversationId: string | null = null;
    if (conv) {
      conversationId = randomUUID();
      await client`INSERT INTO conversations (id, organization_id, customer_phone) VALUES (${conversationId}, ${org}, ${ph ?? 'none'})`;
    }
    await client`INSERT INTO leads (id, organization_id, name, phone, stage_id, customer_data, conversation_id, source)
      VALUES (${id}, ${org}, ${name}, ${ph}, ${stageId}, ${JSON.stringify(data)}::text::jsonb, ${conversationId}, ${(data.source as string) ?? 'whatsapp'})`;
    return id;
  };

  beforeAll(async () => {
    await client.unsafe(`CREATE ROLE ${role} NOLOGIN`);
    await client.unsafe(`GRANT USAGE ON SCHEMA public TO ${role}`);
    await client.unsafe(
      `GRANT SELECT ON dq_lead_values, dq_value_items, dq_proposals, dq_runs TO ${role}`,
    );
    await client`INSERT INTO organizations (id, slug, settings) VALUES (${orgA}, ${'dq-' + orgA}, '{}'::jsonb), (${orgB}, ${'dq-' + orgB}, '{}'::jsonb)`;
    await client`INSERT INTO users (id, email, password_hash, name) VALUES (${owner}, ${owner + '@t.local'}, 'x', 'Owner D')`;
    await client`INSERT INTO lead_stages (id, organization_id, name, "order", kind) VALUES
      (${stA.open}, ${orgA}, 'New', 0, 'open'), (${stA.lost}, ${orgA}, 'Lost', 9, 'lost'), (${stB}, ${orgB}, 'New', 0, 'open')`;
    leadIds.jaipur = await lead(
      orgA,
      stA.open,
      'Ramesh Gupta',
      { city: 'Jaipur, Rajasthan' },
      `91${phone}`,
      true,
    );
    leadIds.bangalore = await lead(
      orgA,
      stA.open,
      'Asha',
      { city: 'Bangalore' },
      null,
      true,
    );
    leadIds.makrana = await lead(
      orgA,
      stA.open,
      'Kiran',
      { city: 'Makrana' },
      `+91 ${phone.slice(0, 5)} ${phone.slice(5)}`,
      true,
    );
    leadIds.person = await lead(
      orgA,
      stA.open,
      'Person Set',
      { city: 'Jaipur' },
      null,
    );
    leadIds.easy = await lead(
      orgA,
      stA.open,
      'Old Import',
      { source: 'easystone' },
      null,
    );
    leadIds.b = await lead(
      orgB,
      stB,
      'Org B lead',
      { city: 'Jaipur' },
      `91${phone}`,
      true,
    );
    clearOrgModulesCache();
  });

  afterAll(async () => {
    await client.unsafe(
      `REVOKE ALL ON dq_lead_values, dq_value_items, dq_proposals, dq_runs FROM ${role}`,
    );
    await client.unsafe(`REVOKE USAGE ON SCHEMA public FROM ${role}`);
    await client.unsafe(`DROP ROLE IF EXISTS ${role}`);
    for (const org of [orgA, orgB]) {
      await client.begin(async (tx) => {
        await tx`select set_config('app.current_org_id', ${org}, true)`;
        await tx`DELETE FROM dq_proposals WHERE organization_id = ${org}`;
        await tx`DELETE FROM dq_runs WHERE organization_id = ${org}`;
        await tx`DELETE FROM dq_lead_values WHERE organization_id = ${org}`;
        await tx`DELETE FROM dq_value_items WHERE organization_id = ${org}`;
      });
      await client`DELETE FROM lead_notes WHERE organization_id = ${org}`;
      await client`DELETE FROM lead_activities WHERE organization_id = ${org}`;
      await client`DELETE FROM leads WHERE organization_id = ${org}`;
      await client`DELETE FROM conversations WHERE organization_id = ${org}`;
      await client`DELETE FROM lead_stages WHERE organization_id = ${org}`;
      await client`DELETE FROM organizations WHERE id = ${org}`;
    }
    await client`DELETE FROM users WHERE id = ${owner}`;
    await client.end();
  });

  it('only owner / admin use data health', async () => {
    await expect(health.summary(agentA)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(lists.list(agentA, 'city')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(structuring.list(agentA)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('resolver dry run counts and writes nothing', async () => {
    await lists.saveItem(ownerA, 'city', {
      label: 'Jaipur',
      region: 'Rajasthan',
      country: 'IN',
    });
    const r = await lists.resolve(orgA, 'city', { dryRun: true });
    expect(r.runId).toBeNull();
    expect(r.counts.said).toBeGreaterThanOrEqual(2); // Jaipur, Bangalore → Bengaluru
    expect(aiCalls).toEqual([]);
    const [{ n }] =
      await client`SELECT count(*)::int AS n FROM dq_lead_values WHERE organization_id = ${orgA}`;
    expect(n).toBe(0);
  });

  it('a person value is never overwritten; a real run writes values, one model call for leftovers', async () => {
    await lists.setLeadValue(ownerA, leadIds.person, 'city', {
      itemKey: 'other',
      otherText: 'Sanganer',
    });
    const r = await lists.resolve(orgA, 'city', {
      dryRun: false,
      useModel: true,
      actorId: owner,
    });
    expect(r.runId).toBeTruthy();
    expect(r.counts.kept).toBe(1);
    expect(aiCalls.filter((c) => c === 'data_quality_resolve')).toHaveLength(1);
    const rows =
      await client`SELECT lead_id, item_key, standing, method FROM dq_lead_values WHERE organization_id = ${orgA} AND kind = 'city'`;
    const by = Object.fromEntries(rows.map((x: any) => [x.lead_id, x]));
    expect(by[leadIds.jaipur]).toMatchObject({
      item_key: 'jaipur',
      standing: 'said',
    });
    expect(by[leadIds.bangalore]).toMatchObject({
      item_key: 'bengaluru',
      standing: 'said',
      method: 'code',
    });
    expect(by[leadIds.makrana]).toMatchObject({
      item_key: 'makrana',
      standing: 'inferred',
      method: 'model',
    });
    expect(by[leadIds.person]).toMatchObject({
      item_key: 'other',
      standing: 'confirmed',
      method: 'person',
    });
    // The model's new city waits for a person.
    const items = await lists.itemsOf(orgA, 'city');
    expect(items.find((i) => i.key === 'makrana')?.status).toBe('proposed');
    // Org B untouched.
    const [{ n }] =
      await client`SELECT count(*)::int AS n FROM dq_lead_values WHERE organization_id = ${orgB}`;
    expect(n).toBe(0);
  });

  it('the lead filter reads the normalised value', async () => {
    const rows = await db
      .select({ id: schema.leads.id })
      .from(schema.leads)
      .where(
        sql`${schema.leads.organizationId} = ${orgA} AND lower(${normalizedValueSql('dq_city')}) = 'bengaluru'`,
      );
    expect(rows.map((r) => r.id)).toEqual([leadIds.bangalore]);
  });

  it('lead source: built-in sources match, an unknown one is not normalised', async () => {
    await lists.resolve(orgA, 'lead_source', {
      dryRun: false,
      useModel: false,
    });
    const s = await health.summary(ownerA);
    const src = s.checks.find((c) => c.check === 'source_not_normalised')!;
    expect(src.rows).toBe(1); // easystone
    expect(s.mergeAvailable).toBe(false);
    expect(s.mergeReasonCode).toBe('needs_s2');
  });

  it('duplicate leads by phone across chats, isolated per org', async () => {
    const a = await health.rows(ownerA, 'duplicate_phone');
    expect(a.rows).toHaveLength(1);
    expect(a.rows[0].leads.map((l: any) => l.id).sort()).toEqual(
      [leadIds.jaipur, leadIds.makrana].sort(),
    );
    const b = await health.rows(ownerB, 'duplicate_phone');
    expect(b.rows).toHaveLength(0);
    await expect(
      health.merge(ownerA, leadIds.jaipur, [leadIds.makrana]),
    ).rejects.toThrow('Merging leads is not available yet');
  });

  it('a stage move without an activity is found and the fix writes it once', async () => {
    await client`INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata)
      VALUES (${orgA}, ${leadIds.bangalore}, 'stage_change', 'Stage updated to New', ${JSON.stringify({ toStageId: stA.open })}::text::jsonb)`;
    await client`UPDATE leads SET stage_id = ${stA.lost} WHERE id = ${leadIds.bangalore}`;
    const r = await health.rows(ownerA, 'stage_without_activity');
    expect(r.rows.map((x: any) => x.id)).toEqual([leadIds.bangalore]);
    expect(await health.logMissingActivity(ownerA, leadIds.bangalore)).toEqual({
      leadId: leadIds.bangalore,
      written: true,
    });
    expect(await health.logMissingActivity(ownerA, leadIds.bangalore)).toEqual({
      leadId: leadIds.bangalore,
      written: false,
    });
    expect(
      (await health.rows(ownerA, 'stage_without_activity')).rows,
    ).toHaveLength(0);
    await expect(
      health.logMissingActivity(ownerB, leadIds.bangalore),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('structuring: dry run and real run never apply anything; only a person confirm does', async () => {
    await client`INSERT INTO lead_notes (organization_id, lead_id, content) VALUES
      (${orgA}, ${leadIds.jaipur}, 'Mohan sold 400 sqft Kishangarh marble at 130, total 52000'),
      (${orgA}, ${leadIds.jaipur}, 'hello'),
      (${orgB}, ${leadIds.b}, 'sold 100 sqft to someone for 9000')`;
    const dry = await structuring.run(orgA, { dryRun: true, callModel: true });
    expect(dry.runId).toBeNull();
    expect(dry.byKind.sale).toBe(1);
    const [{ n }] = await client.begin(async (tx) => {
      await tx`select set_config('app.current_org_id', ${orgA}, true)`;
      return tx`SELECT count(*)::int AS n FROM dq_proposals WHERE organization_id = ${orgA}`;
    });
    expect(n).toBe(0);
    await expect(structuring.run(orgA, { dryRun: false })).rejects.toThrow(
      'Switch on the structuring job',
    );
    await settings.update(orgA, 'owner', { structuringJob: true });
    const real = await structuring.run(orgA, { dryRun: false });
    expect(real.counts.proposals).toBe(1);
    expect(salesStub.createManual).not.toHaveBeenCalled();
    expect(leadsStub.addNote).not.toHaveBeenCalled();
    const again = await structuring.run(orgA, { dryRun: false });
    expect(again.counts.candidates).toBe(0); // same text is not proposed twice

    const { rows } = await structuring.list(ownerA);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: 'sale',
      leadId: leadIds.jaipur,
      status: 'pending',
    });
    expect((await structuring.list(ownerB)).rows).toHaveLength(0);
    await expect(
      structuring.confirm(ownerB, rows[0].id),
    ).rejects.toBeInstanceOf(NotFoundException);

    const done = await structuring.confirm(ownerA, rows[0].id, {
      amount: 52000,
    });
    expect(done.status).toBe('confirmed');
    expect(salesStub.createManual).toHaveBeenCalledTimes(1);
    expect((salesStub.createManual.mock.calls[0] as any[])[1]).toMatchObject({
      leadId: leadIds.jaipur,
      value: 52000,
    });
    await expect(structuring.confirm(ownerA, rows[0].id)).rejects.toThrow(
      'already decided',
    );
  });

  it('RLS: another role sees no dq rows without the org setting, and only its org with it', async () => {
    const seen = await client.begin(async (tx) => {
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      const none = await tx`SELECT count(*)::int AS n FROM dq_lead_values`;
      const noneP = await tx`SELECT count(*)::int AS n FROM dq_proposals`;
      await tx`select set_config('app.current_org_id', ${orgB}, true)`;
      const b = await tx`SELECT count(*)::int AS n FROM dq_proposals`;
      return { none: none[0].n, noneP: noneP[0].n, b: b[0].n };
    });
    expect(seen).toEqual({ none: 0, noneP: 0, b: 0 });
  });
});
