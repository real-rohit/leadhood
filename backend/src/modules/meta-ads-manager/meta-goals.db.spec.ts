import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '../../core/database/schema/index.js';
import { digits } from '../../meta360/fake-meta-graph.js';
import { readGoalSignals } from './meta-goal-signals.js';
import { MetaAdsManagerStore } from './meta-ads-manager.store.js';
import { pickStage } from './meta-goals.util.js';

/**
 * Package M1 on a real (local) Postgres: the readiness query (stage share, median days, events,
 * events sent) and the proposal store, with two organizations to prove tenant isolation.
 * Needs migrations 0464 (sales), 0471 (M0) and 0473: META_GOALS_TEST_DATABASE_URL. Deletes its rows.
 */
const url = process.env.META_GOALS_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('M1 goal readiness (database)', () => {
  const client = postgres(url || '', { max: 4 });
  const db = drizzle(client, { schema });
  const store = new MetaAdsManagerStore({ db } as any);
  const orgA = randomUUID();
  const orgB = randomUUID();
  const DATASET = digits(15);
  const day = 86400_000;
  const ago = (d: number) => new Date(Date.now() - d * day);
  const meta = { capi: { enabled: true, datasetId: DATASET } };

  async function org(id: string) {
    await db.insert(schema.organizations).values({
      id,
      name: `M1 test ${id.slice(0, 6)}`,
      slug: `m1-${id}`,
    } as any);
    const [q] = await db
      .insert(schema.leadStages)
      .values({
        organizationId: id,
        name: 'Qualified',
        countsAsQualified: true,
      } as any)
      .returning({ id: schema.leadStages.id });
    const [n] = await db
      .insert(schema.leadStages)
      .values({ organizationId: id, name: 'New' } as any)
      .returning({ id: schema.leadStages.id });
    return { qualified: q.id, open: n.id };
  }

  /** A form lead from an ad, created `age` days ago; qualified `qAfter` days after the form fill. */
  async function formLead(
    orgId: string,
    stages: { qualified: string; open: string },
    age: number,
    qAfter: number | null,
  ) {
    const [l] = await db
      .insert(schema.leads)
      .values({
        organizationId: orgId,
        name: 'Test',
        phone: `97${digits(8)}`,
        stageId: stages.open,
        createdAt: ago(age),
      } as any)
      .returning({ id: schema.leads.id });
    await db.insert(schema.metaAdAttributions).values({
      organizationId: orgId,
      leadId: l.id,
      source: 'lead_ads',
      metaLeadId: digits(16),
      createdTime: ago(age),
      adId: '120210000000001',
    });
    if (qAfter != null) {
      await db.insert(schema.leadActivities).values({
        organizationId: orgId,
        leadId: l.id,
        type: 'stage_change',
        description: 'Moved to Qualified',
        metadata: { toStageId: stages.qualified },
        createdAt: ago(age - qAfter),
      });
    }
    return l.id;
  }

  beforeAll(async () => {
    const a = await org(orgA);
    const b = await org(orgB);
    // Org A: 50 mature form leads (40–100 days old), 5 qualified within 28 days (one after 40 days),
    // plus 12 recent form leads, 11 of them qualified in the last 28 days.
    for (let i = 0; i < 50; i++)
      await formLead(orgA, a, 40 + i, i < 5 ? 2 + i : i === 5 ? 35 : null);
    for (let i = 0; i < 12; i++)
      await formLead(orgA, a, 10 + (i % 5), i < 11 ? 1 : null);
    // Org B: lots of qualified form leads that must never count for org A.
    for (let i = 0; i < 30; i++) await formLead(orgB, b, 45, 1);
    const leadA = (await db.execute(
      sql`select id from leads where organization_id = ${orgA} limit 1`,
    )) as any[];
    await db.insert(schema.metaCapiEvents).values([
      {
        organizationId: orgA,
        leadId: leadA[0].id,
        channel: 'lead_ads',
        milestone: 'qualified',
        eventName: 'Qualified',
        eventTime: ago(2),
        status: 'sent',
        sentAt: ago(2),
      },
      {
        organizationId: orgA,
        leadId: leadA[0].id,
        channel: 'lead_ads',
        milestone: 'lead',
        eventName: 'Lead',
        eventTime: ago(3),
        status: 'sent',
        sentAt: ago(3),
      },
    ] as any);
  });

  afterAll(async () => {
    for (const id of [orgA, orgB]) {
      await db.execute(
        sql`delete from meta_capi_events where organization_id = ${id}`,
      );
      await db.execute(
        sql`delete from meta_ad_recommendations where organization_id = ${id}`,
      );
      await db.execute(
        sql`delete from meta_ad_attributions where organization_id = ${id}`,
      );
      await db.execute(
        sql`delete from lead_activities where organization_id = ${id}`,
      );
      await db.execute(sql`delete from leads where organization_id = ${id}`);
      await db.execute(
        sql`delete from lead_stages where organization_id = ${id}`,
      );
      await db.execute(sql`delete from organizations where id = ${id}`);
    }
    await client.end();
  });

  it('share, median days, events and events sent per stage for this org only', async () => {
    const s = await readGoalSignals(db, orgA, meta);
    expect(s).toMatchObject({
      capiEnabled: true,
      datasetId: DATASET,
      formLeadsLast28Days: 12,
      leadAdsSentLast7Days: 2,
    });
    const q = s.stages.find((x) => x.stage === 'qualified')!;
    // 5 of 50 mature leads within 28 days (the one at 35 days does not count).
    expect(q).toMatchObject({
      cohortLeads: 50,
      reachedIn28Days: 5,
      share: 0.1,
      eventsLast28Days: 12,
      sentLast28Days: 1,
    });
    // 12 events = the 11 recent leads + the old lead that qualified after 35 days (10 days ago).
    expect(q.reachedWithinHour).toBe(0);
    expect(q.medianDays).toBeGreaterThan(0.9);
    expect(q.medianDays).toBeLessThan(5);
    expect(s.stages.find((x) => x.stage === 'visit')).toMatchObject({
      reachedIn28Days: 0,
      eventsLast28Days: 0,
    });
    expect(pickStage(s).recommended).toBe('qualified');
  });

  it("tenant isolation: org B sees its own leads and none of org A's events", async () => {
    const s = await readGoalSignals(db, orgB, meta);
    expect(s).toMatchObject({
      formLeadsLast28Days: 0,
      leadAdsSentLast7Days: 0,
    });
    expect(s.stages.find((x) => x.stage === 'qualified')).toMatchObject({
      cohortLeads: 30,
      reachedIn28Days: 30,
      sentLast28Days: 0,
    });
  });

  it('proposal store: goal proposals and optimiser recommendations never expire each other; lists are per org', async () => {
    const day0 = new Date().toISOString().slice(0, 10);
    const goal = {
      level: 'adset' as const,
      objectId: '700001',
      objectName: 'Form set',
      kind: 'switch_goal' as const,
      reason: 'conversion_leads',
      detail: 'Move',
      metrics: {},
      proposed: {},
    };
    const pause = {
      level: 'ad' as const,
      objectId: '800001',
      objectName: 'Ad',
      kind: 'pause' as const,
      reason: 'no_leads',
      detail: 'Pause',
      metrics: {},
      proposed: { status: 'PAUSED' },
    };
    await store.saveRecommendations(orgA, day0, [goal], ['switch_goal']);
    await store.saveRecommendations(orgA, day0, [pause]);
    // A later optimiser run with nothing to say expires only its own pause.
    await store.saveRecommendations(orgA, day0, []);
    expect(
      (await store.listRecommendations(orgA, 'open', ['switch_goal'])).map(
        (r) => r.objectId,
      ),
    ).toEqual(['700001']);
    expect(await store.listRecommendations(orgA, 'open')).toEqual([]);
    expect(
      await store.listRecommendations(orgB, undefined, ['switch_goal']),
    ).toEqual([]);
    const [row] = await store.listRecommendations(orgA, 'open', [
      'switch_goal',
    ]);
    expect(await store.getRecommendation(orgB, row.id)).toBeNull();
  });
});
