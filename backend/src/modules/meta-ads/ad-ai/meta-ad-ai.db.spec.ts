import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../../../core/database/schema/index.js';
import { MetaCapiService } from '../meta-capi.service.js';
import { loadLeadAdContext } from './ad-context.loader.js';
import { MetaAdAiService } from './meta-ad-ai.service.js';

// Needs a local DB migrated to 0351 (META_AD_AI_TEST_DATABASE_URL). It runs the C7 queries on the
// real tables: for an org that does not exist, and (when the DB has ad leads) for the org with the
// most of them. The only write is the score row of one local lead.
const url = process.env.META_AD_AI_TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;
jest.setTimeout(60_000);

describeDb('Ad AI queries (database)', () => {
  const sql = postgres(url || '', { max: 2 });
  const database = { db: drizzle(sql, { schema }) } as any;
  const adAi = new MetaAdAiService(database);
  const to = new Date();
  const from = new Date(to.getTime() - 365 * 86400000);

  afterAll(async () => {
    await sql.end();
  });

  it('every read runs for an org without data', async () => {
    const org = randomUUID();
    expect(await adAi.getSettings(org)).toMatchObject({ adContextInReplies: true, scoring: true });
    expect((await adAi.speedReport(org, from, to)).summary).toMatchObject({ leads: 0, replied: 0 });
    expect(await adAi.listScores(org, { band: 'hot', from, to, campaignId: 'x', adId: 'y' })).toMatchObject({
      total: 0,
      leads: [],
      counts: { hot: 0, warm: 0, cold: 0 },
    });
    expect(await adAi.rescoreRecent(org)).toMatchObject({ scoringOn: true, scored: 0 });
    expect((await adAi.listPlaybooks(org)).playbooks).toEqual([]);
    expect(await adAi.leadContext(org, randomUUID())).toMatchObject({ fromAd: false });
    expect(await loadLeadAdContext(database.db, org, randomUUID())).toBeNull();
    expect(await adAi.scoreLead(org, randomUUID())).toBeNull();
    // The Conversions API candidate query reads meta_ad_lead_scores.hot_at.
    const capi = new MetaCapiService(database, {} as any) as any;
    expect(await capi.loadRows(org)).toEqual([]);
  });

  it('speed, context and score run for real ad leads when the DB has some', async () => {
    const [top] = await sql<{ organization_id: string; lead_id: string }[]>`
      select a.organization_id, a.lead_id from meta_ad_attributions a
      join leads l on l.id = a.lead_id and l.deleted_at is null
      where a.lead_id is not null
        and a.organization_id = (select organization_id from meta_ad_attributions
          where lead_id is not null group by 1 order by count(*) desc limit 1)
      order by a.created_time desc limit 1`;
    if (!top) return;
    const speed = await adAi.speedReport(top.organization_id, from, to);
    expect(speed.summary.leads).toBeGreaterThanOrEqual(0);
    expect(Array.isArray(speed.byCampaign)).toBe(true);
    const ctx = await adAi.leadContext(top.organization_id, top.lead_id);
    expect(ctx.fromAd).toBe(true);
    const scored = await adAi.scoreLead(top.organization_id, top.lead_id);
    expect(scored).toMatchObject({ leadId: top.lead_id });
    expect(['hot', 'warm', 'cold']).toContain(scored!.band);
    const list = await adAi.listScores(top.organization_id, {});
    expect(list.leads.some((l) => l.leadId === top.lead_id)).toBe(true);
  });
});
