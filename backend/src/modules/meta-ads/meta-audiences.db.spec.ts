import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../core/database/schema/index.js';
import {
  FakeMetaGraph,
  digits,
  type GraphCall,
} from '../../meta360/fake-meta-graph.js';
import { MetaAudiencesService } from './meta-audiences.service.js';
import { VALUE_SCHEMA } from './meta-audiences.rules.js';

/**
 * Package M2 on a real (local) Postgres, every Graph call answered by FakeMetaGraph (nothing leaves the
 * process). Needs migrations 0464 (sales), 0470 (data quality) and 0474 (meta audiences):
 * META_AUDIENCES_TEST_DATABASE_URL. Writes only its own organizations and deletes them at the end.
 */
const url = process.env.META_AUDIENCES_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(120_000);

/** A Meta ad account that keeps customer-list audiences in memory (members keyed by EXTERN_ID). */
class FakeAudiences {
  readonly members = new Map<string, Map<string, Array<string | number>>>();
  readonly created: Array<{ id: string; params: Record<string, any> }> = [];
  readonly adSets = new Map<
    string,
    Array<{ id: string; name: string; effective_status: string }>
  >();
  failNextAdd = 0;

  constructor(
    readonly graph: FakeMetaGraph,
    readonly act: string,
  ) {
    graph.on('POST', `/${act}/customaudiences`, (call: GraphCall) =>
      this.create(call),
    );
  }

  private body(call: GraphCall) {
    return (call.body ?? {}) as Record<string, any>;
  }

  private create(call: GraphCall) {
    const params = this.body(call);
    const id = digits(17);
    this.created.push({ id, params });
    if (params.subtype === 'CUSTOM') this.members.set(id, new Map());
    this.graph
      .on('GET', `/${id}`, () => ({
        id,
        approximate_count_lower_bound: Math.max(
          0,
          (this.members.get(id)?.size ?? 0) - 10,
        ),
        approximate_count_upper_bound: (this.members.get(id)?.size ?? 0) + 10,
        operation_status: { code: 200 },
        delivery_status: { code: 200 },
      }))
      .on('GET', `/${id}/adsets`, () => ({ data: this.adSets.get(id) ?? [] }))
      .on('POST', `/${id}/users`, (c: GraphCall) => this.users(id, c))
      .on('POST', `/${id}/usersreplace`, (c: GraphCall) => this.replace(id, c));
    return { id };
  }

  private users(id: string, call: GraphCall) {
    const b = this.body(call);
    const data: Array<Array<string | number>> = b.payload?.data ?? [];
    const set = this.members.get(id)!;
    if (call.params.method === 'DELETE')
      for (const r of data) set.delete(String(r[0]));
    else {
      if (this.failNextAdd > 0) {
        this.failNextAdd--;
        throw Object.assign(new Error('Meta is down'), {
          response: {
            data: {
              error: { message: 'Service temporarily unavailable', code: 2 },
            },
          },
        });
      }
      for (const r of data) set.set(String(r[0]), r);
    }
    return {
      audience_id: id,
      session_id: b.session?.session_id,
      num_received: data.length,
      num_invalid_entries: 0,
      invalid_entry_samples: {},
    };
  }

  private replace(id: string, call: GraphCall) {
    const b = this.body(call);
    const data: Array<Array<string | number>> = b.payload?.data ?? [];
    if (b.session?.batch_seq === 1) this.members.set(id, new Map());
    for (const r of data) this.members.get(id)!.set(String(r[0]), r);
    return {
      audience_id: id,
      session_id: b.session?.session_id,
      num_received: data.length,
      num_invalid_entries: 0,
    };
  }

  byName(part: string) {
    return this.created.filter((c) => String(c.params.name).includes(part));
  }
}

describeDb('M2 Meta audiences (database, fake Graph API)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const graph = new FakeMetaGraph();
  const redis = {
    setIfNotExists: jest.fn(async () => true),
    del: jest.fn(async () => 1),
  } as any;
  const service = new MetaAudiencesService(
    { db } as any,
    redis,
    graph.http as any,
  );
  const orgA = randomUUID();
  const orgB = randomUUID();
  const orgOff = randomUUID();
  const actA = `act_${digits(15)}`;
  const actB = `act_${digits(15)}`;
  const actOff = `act_${digits(15)}`;
  const metaA = new FakeAudiences(graph, actA);
  new FakeAudiences(graph, actB);
  new FakeAudiences(graph, actOff);
  const stages: Record<string, Record<string, string>> = {};
  const phones: Record<string, string> = {};
  let seq = 0;
  const phone = () => `9${String(800000000 + ++seq * 7919).slice(-9)}`;

  async function org(
    id: string,
    act: string,
    audiences: Record<string, unknown> | null,
  ) {
    await db.insert(schema.organizations).values({
      id,
      name: `M2 test ${id.slice(0, 6)}`,
      slug: `m2-${id}`,
    } as any);
    stages[id] = {};
    for (const [key, v] of Object.entries({
      new: { name: 'New Lead', kind: 'open' },
      qualified: {
        name: 'Qualified Lead',
        kind: 'open',
        countsAsQualified: true,
      },
      won: { name: 'Won – Customer', kind: 'won' },
      lost: { name: 'Lost', kind: 'lost' },
      junk: { name: 'Not Interested', kind: 'lost' },
    })) {
      const [s] = await db
        .insert(schema.leadStages)
        .values({ organizationId: id, ...v } as any)
        .returning({ id: schema.leadStages.id });
      stages[id][key] = s.id;
    }
    await db.insert(schema.metaAdsConnections).values({
      organizationId: id,
      adAccountId: act,
      accessToken: 'TEST-TOKEN',
      metadata: audiences ? { audiences } : {},
    });
  }

  async function lead(
    orgId: string,
    stage: string,
    over: Record<string, unknown> = {},
    chat?: Record<string, unknown>,
  ) {
    const p = (over.phone as string) ?? phone();
    let conversationId: string | null = null;
    if (chat) {
      const [c] = await db
        .insert(schema.conversations)
        .values({ organizationId: orgId, customerPhone: p, ...chat } as any)
        .returning({ id: schema.conversations.id });
      conversationId = c.id;
    }
    const [row] = await db
      .insert(schema.leads)
      .values({
        organizationId: orgId,
        name: 'Ramesh Sharma',
        phone: p,
        stageId: stages[orgId][stage],
        conversationId,
        ...over,
      } as any)
      .returning({ id: schema.leads.id });
    phones[row.id] = p;
    return row.id;
  }

  async function sale(
    orgId: string,
    leadId: string,
    value: number | null = 120000,
  ) {
    await db.insert(schema.sales).values({
      organizationId: orgId,
      leadId,
      linkState: 'linked',
      saleDate: new Date(Date.now() - 20 * 86400_000)
        .toISOString()
        .slice(0, 10),
      value: value == null ? null : String(value),
      currency: 'INR',
      valueStanding: value == null ? 'missing' : 'exact',
      productFamily: 'Granite',
      source: 'manual',
      sourceId: `m2:${randomUUID()}`,
    } as any);
  }

  const ids: Record<string, string> = {};
  const calls = (part: string) =>
    graph.calls.filter((c) => c.path.includes(part));
  const rows = async (orgId: string) =>
    (await db.execute(
      sql`select key, state, people_count, uploaded_count, meta_audience_id from meta_audiences where organization_id = ${orgId} order by key`,
    )) as any[];

  beforeAll(async () => {
    await org(orgA, actA, { enabled: true, seedVisitors: false });
    await org(orgB, actB, { enabled: true });
    await org(orgOff, actOff, null);
    // 120 buyers with an amount (enough for lookalikes), 10 qualified, 1 lost, 1 junk, 1 chatting.
    for (let i = 0; i < 120; i++) {
      const id = await lead(
        orgA,
        'won',
        i === 0 ? { email: 'Buyer.One@Example.com' } : {},
      );
      await sale(orgA, id, 100000 + i);
      if (i === 0) ids.buyer0 = id;
    }
    for (let i = 0; i < 10; i++) await lead(orgA, 'qualified');
    ids.lost = await lead(orgA, 'lost');
    ids.junk = await lead(orgA, 'junk');
    ids.chatting = await lead(orgA, 'new', {}, { lastMessageAt: new Date() });
    ids.optedOut = await lead(orgA, 'won', { optinStatus: 'opted_out' });
    await sale(orgA, ids.optedOut);
    ids.blocked = await lead(orgA, 'qualified', {}, { blockedAt: new Date() });
    ids.vendor = await lead(orgA, 'qualified');
    await db.insert(schema.vendorProfiles).values({
      organizationId: orgA,
      leadId: ids.vendor,
      company: 'Stone supplier',
      phone: phones[ids.vendor],
    });
    // Org B: one buyer with org A's phone number, to prove nothing crosses over.
    ids.bLead = await lead(orgB, 'won', { phone: phones[ids.buyer0] });
    // Org Off: buyers, but audiences never switched on.
    for (let i = 0; i < 5; i++) await lead(orgOff, 'won');
  });

  afterAll(async () => {
    for (const id of [orgA, orgB, orgOff]) {
      await db.execute(
        sql`delete from meta_audience_members where organization_id = ${id}`,
      );
      await db.execute(
        sql`delete from meta_audience_syncs where organization_id = ${id}`,
      );
      await db.execute(
        sql`delete from meta_audiences where organization_id = ${id}`,
      );
      await db.execute(sql`delete from sales where organization_id = ${id}`);
      await db.execute(
        sql`delete from vendor_profiles where organization_id = ${id}`,
      );
      await db.execute(sql`delete from leads where organization_id = ${id}`);
      await db.execute(
        sql`delete from conversations where organization_id = ${id}`,
      );
      await db.execute(sql`delete from organizations where id = ${id}`);
    }
    await db
      .execute(
        sql.raw(
          'REVOKE ALL ON meta_audience_members, meta_audiences, meta_audience_syncs FROM m2_rls_test',
        ),
      )
      .catch(() => undefined);
    await db
      .execute(sql.raw('REVOKE USAGE ON SCHEMA public FROM m2_rls_test'))
      .catch(() => undefined);
    await db
      .execute(sql.raw('DROP ROLE IF EXISTS m2_rls_test'))
      .catch(() => undefined);
    await client.end();
  });

  it('switched off (never set) = no Graph call: sync refused, the daily job skips it, dry run still counts', async () => {
    const before = graph.calls.length;
    await expect(service.syncNow(orgOff)).rejects.toThrow(
      'Switch Meta audiences on first',
    );
    await expect(service.excludeInActiveAdSets(orgOff)).rejects.toThrow(
      'Switch Meta audiences on first',
    );
    const status = await service.status(orgOff);
    expect(status.switchState).toBe('never_set');
    const dry = await service.dryRun(orgOff);
    expect(dry.audiences.find((a) => a.key === 'buyers')).toMatchObject({
      people: 5,
      state: 'too_small',
      stateText: 'Too small yet: 5 of 100 people',
    });
    expect((await service.campaignAudiences(orgOff)).include).toEqual([]);
    expect(graph.calls.filter((c) => c.path.includes(actOff))).toHaveLength(0);
    expect(graph.calls.length).toBe(before);
  });

  it('dry run: exact counts per audience and nothing sent', async () => {
    const before = graph.calls.length;
    const dry = await service.dryRun(orgA);
    expect(graph.calls.length).toBe(before);
    const by = Object.fromEntries(dry.audiences.map((a) => [a.key, a]));
    expect(by.buyers).toMatchObject({
      people: 120,
      state: 'ready',
      wouldAdd: 120,
      wouldRemove: 0,
    });
    expect(by.buyers_value).toMatchObject({ people: 120, valueBased: true });
    expect(by.qualified.people).toBe(130);
    expect(by.visitors).toBeUndefined();
    expect(by.exclusion.people).toBe(123);
    expect(dry.exclusionParts).toEqual(
      expect.arrayContaining([
        { part: 'customers', text: 'Existing customers', people: 120 },
        // The "Not Interested" lead is lost and junk: one person, counted in both parts.
        { part: 'lost', text: 'Recently lost', people: 2 },
        {
          part: 'junk',
          text: 'Junk, not interested or disqualified',
          people: 1,
        },
        { part: 'chatting', text: 'Already in a chat with you', people: 1 },
      ]),
    );
    expect(
      Object.fromEntries(dry.keptOut.map((k) => [k.reason, k.people])),
    ).toMatchObject({ opted_out: 1, blocked: 1, vendor: 1 });
    expect(by['lal:buyers_value'].lookalike).toMatchObject({
      action: 'create',
      countries: ['IN'],
    });
    expect(by.buyers.identifiers).toMatchObject({
      PHONE: 120,
      EMAIL: 1,
      FN: 120,
      LN: 120,
      COUNTRY: 120,
    });
  });

  it('sync: separate named audiences, hashed rows only, value-based seed, lookalikes, exclusions; opt-outs never uploaded', async () => {
    await service.syncNow(orgA);
    const customLists = metaA.created.filter(
      (c) => c.params.subtype === 'CUSTOM',
    );
    expect(customLists.map((c) => c.params.name).sort()).toEqual(
      [
        'Leadhood · Buyers',
        'Leadhood · Buyers with value',
        'Leadhood · Exclude (customers, lost, junk, chatting)',
        'Leadhood · Qualified leads',
      ].sort(),
    );
    expect(
      customLists.every(
        (c) => c.params.customer_file_source === 'USER_PROVIDED_ONLY',
      ),
    ).toBe(true);
    const valueList = metaA.byName('Buyers with value')[0];
    expect(valueList.params.is_value_based).toBe(1);
    const addCall = graph.calls.find(
      (c) => c.path === `/${valueList.id}/users`,
    )!;
    expect((addCall.body as any).payload.schema).toEqual([...VALUE_SCHEMA]);
    expect((addCall.body as any).session).toMatchObject({
      batch_seq: 1,
      last_batch_flag: true,
    });
    // Only hashes leave: no raw phone of any test lead in any call.
    const everything = JSON.stringify(graph.calls.map((c) => c.body));
    for (const p of Object.values(phones)) expect(everything).not.toContain(p);
    expect(everything).not.toMatch(/buyer\.one@example\.com/i);
    // Lookalikes: value-based from buyers with value, standard from buyers and qualified, India from the data.
    const lals = metaA.created.filter((c) => c.params.subtype === 'LOOKALIKE');
    expect(lals).toHaveLength(3);
    expect(
      lals.find((l) => l.params.origin_audience_id === valueList.id)!.params
        .lookalike_spec,
    ).toEqual({ ratio: 0.01, allow_international_seeds: false, country: 'IN' });
    // Opted out, blocked and vendor are in no audience.
    const all = [...metaA.members.values()].flatMap((m) => [...m.values()]);
    const status = await service.status(orgA);
    expect(
      status.audiences.find((a: any) => a.key === 'exclusion'),
    ).toMatchObject({ uploaded: 123, state: 'active' });
    expect(all.length).toBe(120 + 120 + 130 + 123);
    const meta = await db.execute(
      sql`select metadata->'audienceState' as s from meta_ads_connections where organization_id = ${orgA}`,
    );
    expect((meta as any)[0].s).toMatchObject({
      exclusionSent: 123,
      seedSent: 130,
    });
    expect(
      status.audiences.find((a: any) => a.key === 'buyers')!.matchRate,
    ).toBeGreaterThan(0.9);
  });

  it('second sync with no change sends nothing to /users (idempotent)', async () => {
    const before = calls('/users').length;
    await service.syncNow(orgA);
    expect(calls('/users').length).toBe(before);
    expect(
      metaA.created.filter((c) => c.params.subtype === 'LOOKALIKE'),
    ).toHaveLength(3);
  });

  it('a customer who opts out later is removed from every audience on the next sync (incremental remove)', async () => {
    await db.execute(
      sql`update leads set optin_status = 'opted_out' where id = ${ids.buyer0}`,
    );
    const before = graph.calls.length;
    await service.syncNow(orgA);
    const removes = graph.calls
      .slice(before)
      .filter((c) => c.path.endsWith('/users') && c.params.method === 'DELETE');
    expect(removes.length).toBe(4);
    expect(
      removes.every((c) => (c.body as any).payload.data.length === 1),
    ).toBe(true);
    const adds = graph.calls
      .slice(before)
      .filter((c) => c.path.endsWith('/users') && c.params.method !== 'DELETE');
    expect(adds).toHaveLength(0);
    const r = await rows(orgA);
    expect(r.find((x: any) => x.key === 'buyers').uploaded_count).toBe(119);
  });

  it('resumes: when Meta fails mid-way, what Meta took is kept and only the rest goes next time', async () => {
    for (let i = 0; i < 3; i++) await lead(orgA, 'qualified');
    metaA.failNextAdd = 1;
    await service.syncNow(orgA);
    const st = await service.status(orgA);
    const failed = st.audiences.filter((a: any) => a.state === 'error');
    expect(failed).toHaveLength(1);
    expect(failed[0].lastError).toContain('Service temporarily unavailable');
    const before = calls('/users').length;
    await service.syncNow(orgA);
    const resent = graph.calls
      .slice(-50)
      .filter((c) => c.path.endsWith('/users'));
    expect(calls('/users').length - before).toBe(1);
    expect((resent[resent.length - 1].body as any).payload.data).toHaveLength(
      3,
    );
    expect(
      (await service.status(orgA)).audiences.every(
        (a: any) => a.state !== 'error',
      ),
    ).toBe(true);
  });

  it('an audience used by an active ad set is updated with usersreplace (no learning reset)', async () => {
    const qualified = metaA.byName('Qualified leads')[0];
    metaA.adSets.set(qualified.id, [
      { id: '2385', name: 'Granite Surat', effective_status: 'ACTIVE' },
    ]);
    await service.syncNow(orgA); // reads where it is used
    await lead(orgA, 'qualified');
    const before = graph.calls.length;
    await service.syncNow(orgA);
    const replaced = graph.calls
      .slice(before)
      .filter((c) => c.path === `/${qualified.id}/usersreplace`);
    expect(replaced).toHaveLength(1);
    expect((replaced[0].body as any).payload.data).toHaveLength(133);
    expect(metaA.members.get(qualified.id)!.size).toBe(133);
    const st = await service.status(orgA);
    expect(st.audiences.find((a: any) => a.key === 'qualified')!.usedIn).toEqual(
      [{ id: '2385', name: 'Granite Surat', status: 'ACTIVE' }],
    );
  });

  it('campaign targeting for M1: chosen seeds plus the exclusion list (exclusions win)', async () => {
    const t = await service.targetingFor(orgA, ['lal:buyers_value', 'nope']);
    expect(t.custom_audiences).toHaveLength(1);
    expect(t.excluded_custom_audiences).toHaveLength(1);
    expect(t.missing).toEqual(['nope']);
    expect(
      (await service.targetingFor(orgA, [], false)).excluded_custom_audiences,
    ).toEqual([]);
  });

  it('tenant isolation: org B lists hold only its own people, and row-level security hides org A', async () => {
    const dry = await service.dryRun(orgB);
    expect(dry.audiences.find((a) => a.key === 'buyers')!.people).toBe(1);
    expect(dry.audiences.find((a) => a.key === 'exclusion')!.people).toBe(1);
    // Row-level security with a role that is not a superuser: org B's setting shows none of org A's rows.
    await db.execute(
      sql.raw(
        `DO $$ BEGIN CREATE ROLE m2_rls_test NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      ),
    );
    await db.execute(sql.raw('GRANT USAGE ON SCHEMA public TO m2_rls_test'));
    await db.execute(
      sql.raw(
        'GRANT SELECT ON meta_audience_members, meta_audiences, meta_audience_syncs TO m2_rls_test',
      ),
    );
    const seen = async (asOrg: string) =>
      db.transaction(async (tx) => {
        await tx.execute(
          sql`select set_config('app.current_org_id', ${asOrg}, true)`,
        );
        await tx.execute(sql.raw('SET LOCAL ROLE m2_rls_test'));
        const [m] = (await tx.execute(
          sql`select count(*)::int as n from meta_audience_members where organization_id = ${orgA}`,
        )) as any[];
        const [a] = (await tx.execute(
          sql`select count(*)::int as n from meta_audiences where organization_id = ${orgA}`,
        )) as any[];
        return m.n + a.n;
      });
    expect(await seen(orgB)).toBe(0);
    expect(await seen(orgA)).toBeGreaterThan(0);
    expect(
      (await service.status(orgB)).audiences.every(
        (a: any) => !a.metaAudienceId,
      ),
    ).toBe(true);
  });

  it('switching off stops every call again', async () => {
    await service.updateSettings(orgA, { enabled: false }, null);
    await service.updateSettings(orgB, { enabled: false }, null);
    const st = await service.status(orgA);
    expect(st.switchState).toBe('off');
    expect(st.switchedAt).toBeTruthy();
    const before = graph.calls.length;
    await expect(service.syncNow(orgA)).rejects.toThrow(
      'Switch Meta audiences on first',
    );
    await service.tick();
    expect(graph.calls.length).toBe(before);
    expect((await service.campaignAudiences(orgA)).exclusionId).toBeNull();
  });
});
