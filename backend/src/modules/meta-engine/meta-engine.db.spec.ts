import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../core/database/schema/index.js';
import { MetaEngineRepository } from './meta-engine.repository.js';
import { MetaAdsManagerStore } from '../meta-ads-manager/meta-ads-manager.store.js';

/**
 * Package M4 on a real (local) Postgres: tenant isolation of every new query (org filter) and the
 * row-level security of meta_engine_runs checked with a non-superuser role. Needs migration 0477
 * (+ 0464 sales): META_ENGINE_TEST_DATABASE_URL. Writes only its own two organizations and deletes them.
 */
const url = process.env.META_ENGINE_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('M4 Meta engine (database)', () => {
  const client = postgres(url || '', { max: 2 });
  const db = drizzle(client, { schema });
  const repo = new MetaEngineRepository({ db } as any);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const leadA = randomUUID();
  const leadB = randomUUID();
  let runA = '';
  let runB = '';

  beforeAll(async () => {
    for (const id of [orgA, orgB]) {
      await db.insert(schema.organizations).values({ id, name: `M4 ${id.slice(0, 6)}`, slug: `m4-${id}` } as any);
      await db.execute(sql`insert into meta_ads_connections (organization_id, metadata) values (${id}, ${JSON.stringify({ metaEngine: { mode: id === orgA ? 'apply' : 'off' } })}::text::jsonb)`);
    }
    await db.execute(sql`insert into leads (id, organization_id, name) values (${leadA}, ${orgA}, 'A'), (${leadB}, ${orgB}, 'B')`);
    await db.execute(sql`insert into meta_ad_attributions (organization_id, lead_id, ad_id) values (${orgA}, ${leadA}, '1001'), (${orgB}, ${leadB}, '2001')`);
    for (const [org, lead, value] of [
      [orgA, leadA, 50000],
      [orgB, leadB, 99000],
    ] as const) {
      await db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.current_org_id', ${org}, true)`);
        await tx.execute(sql`insert into sales (organization_id, lead_id, sale_date, value, currency, source, source_id, status)
          values (${org}, ${lead}, '2026-11-23', ${value}, 'INR', 'manual', ${`lead:${lead}`}, 'booked')`);
      });
    }
    await db.execute(sql`insert into meta_ad_changes (organization_id, level, object_id, action) values
      (${orgA}, 'adset', '51111', 'set_budget'), (${orgB}, 'adset', '51111', 'set_budget'), (${orgB}, 'adset', '51111', 'set_budget')`);
    runA = await repo.insertRun({ organizationId: orgA, day: '2026-11-24', trigger: 'manual', dryRun: true, mode: 'off', actorUserId: null });
    runB = await repo.insertRun({ organizationId: orgB, day: '2026-11-24', trigger: 'manual', dryRun: false, mode: 'propose', actorUserId: null });
    await repo.finishRun(orgA, runA, { status: 'done', picture: { yesterday: { spend: 10 } }, decisions: [{ objectId: '1' }], notes: [], applied: 0, proposed: 1, skipped: 0, error: null });
  });

  afterAll(async () => {
    for (const org of [orgA, orgB]) {
      await db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.current_org_id', ${org}, true)`);
        await tx.execute(sql`delete from sales where organization_id = ${org}`);
        await tx.execute(sql`delete from meta_engine_runs where organization_id = ${org}`);
      });
      await db.execute(sql`delete from meta_ad_changes where organization_id = ${org}`);
      await db.execute(sql`delete from meta_ad_attributions where organization_id = ${org}`);
      await db.execute(sql`delete from leads where organization_id = ${org}`);
      await db.execute(sql`delete from meta_ads_connections where organization_id = ${org}`);
      await db.execute(sql`delete from organizations where id = ${org}`);
    }
    await client.end();
  });

  it('runs: each org sees only its own; JSON is stored as objects', async () => {
    const a = await repo.listRuns(orgA);
    expect(a.map((r) => r.id)).toEqual([runA]);
    expect(await repo.getRun(orgA, runB)).toBeNull();
    const full = await repo.getRun(orgA, runA);
    expect(full?.picture).toEqual({ yesterday: { spend: 10 } });
    expect(full?.decisions).toEqual([{ objectId: '1' }]);
    const raw = await db.execute(sql`select jsonb_typeof(picture) as t from meta_engine_runs where id = ${runA}`);
    expect((raw as any)[0].t).toBe('object');
    expect((await repo.listRuns(orgB, 20, true)).map((r) => r.id)).toEqual([runB]);
  });

  it('finishing a run with another org id changes nothing', async () => {
    await repo.finishRun(orgA, runB, { status: 'failed', picture: {}, decisions: [], notes: [], applied: 9, proposed: 0, skipped: 0, error: 'x' });
    expect((await repo.getRun(orgB, runB))?.status).toBe('running');
  });

  it('ad-lead sales and budget changes are counted per org', async () => {
    expect(await repo.adLeadSales(orgA, '2026-11-23', '2026-11-24', 'INR')).toEqual({ sales: 1, value: 50000, missingValue: 0, otherCurrency: 0 });
    expect(await repo.adLeadSales(orgA, '2026-11-24', '2026-11-25', 'INR')).toMatchObject({ sales: 0 });
    const since = new Date(Date.now() - 3600_000);
    expect(await repo.budgetChangesSince(orgA, since)).toEqual({ '51111': 1 });
    expect(await repo.budgetChangesSince(orgB, since)).toEqual({ '51111': 2 });
  });

  it('engine orgs are only those with mode propose or apply', async () => {
    const ids = await repo.engineOrgIds();
    expect(ids).toContain(orgA);
    expect(ids).not.toContain(orgB);
  });

  it("the optimiser's daily list leaves engine orgs to the engine", async () => {
    await db.execute(sql`update meta_ads_connections set metadata = metadata || '{"optimizer":{"enabled":true}}'::jsonb where organization_id in (${orgA}, ${orgB})`);
    const ids = await new MetaAdsManagerStore({ db } as any).optimizerOrgIds();
    expect(ids).toContain(orgB);
    expect(ids).not.toContain(orgA);
  });

  it('row-level security hides other orgs from a non-superuser role', async () => {
    await db.execute(sql`do $$ begin create role m4_rls_check nologin; exception when duplicate_object then null; end $$`);
    await db.execute(sql`grant usage on schema public to m4_rls_check`);
    await db.execute(sql`grant select on public.meta_engine_runs to m4_rls_check`);
    const seen = await db.transaction(async (tx) => {
      await tx.execute(sql`set local role m4_rls_check`);
      await tx.execute(sql`select set_config('app.current_org_id', ${orgA}, true)`);
      return tx.execute(sql`select organization_id::text as o from public.meta_engine_runs where organization_id in (${orgA}, ${orgB})`);
    });
    expect(Array.from(seen as any).map((r: any) => r.o)).toEqual([orgA]);
  });
});
