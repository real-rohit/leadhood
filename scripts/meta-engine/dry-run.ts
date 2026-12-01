/**
 * Meta engine (M4) dry run on prod, read-only. Runs SQL through `psql` inside the prod Postgres
 * container (every statement in a READ ONLY transaction), then the engine's pure decision step
 * (meta-engine.rules.ts decide, over the optimiser's buildRecommendations) in memory. No Meta API
 * call, no write anywhere. Prints aggregate counts per ad / ad set only (no customer data).
 *
 * What prod does not have (the real loop reads these from Meta live): daily budgets, learning
 * state and created time. Proxies: budget = average daily spend of the last 7 days, created =
 * first day with spend, learning = not learning. Prod has no sales ledger yet, so sales / sale
 * value come from the lead funnel (won leads, customer_purchases / lead value), as the ROI page.
 *
 * Usage (from backend/): npx tsx ../scripts/meta-engine/dry-run.ts <orgId> [days=30] [ceiling]
 */
import { execFileSync } from 'node:child_process';
import { sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { funnelCte } from '../../backend/src/modules/leads/lead-funnel.service.js';
import { buildRecommendations, readOptimizerSettings } from '../../backend/src/modules/meta-ads-manager/meta-optimizer.util.js';
import { decide, moneyPicture, readEngineSettings } from '../../backend/src/modules/meta-engine/meta-engine.rules.js';

const org = process.argv[2];
const days = Number(process.argv[3] ?? 30);
const ceilingArg = process.argv[4] ? Number(process.argv[4]) : null;
if (!/^[0-9a-f-]{36}$/.test(org ?? '')) throw new Error('usage: dry-run.ts <orgId> [days] [ceiling]');

const lit = (v: unknown): string => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return `'${v.toISOString()}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
};
const dialect = new PgDialect();
/** The lead funnel CTE covers every lead of the org; the dry run needs ad leads only. */
const AD_LEADS = `(select lead_id from meta_ad_attributions where organization_id = '${org}' and lead_id is not null)`;
const narrow = (text: string) =>
  text
    .replace(/(from lead_activities a\s+where a\.organization_id = '[0-9a-f-]+' and a\.type = 'stage_change')/, `$1 and a.lead_id in ${AD_LEADS}`)
    .replace(/(where l\.organization_id = '[0-9a-f-]+' and l\.deleted_at is null)/, `$1 and l.id in ${AD_LEADS}`);
function query(q: any): any[] {
  const { sql: text0, params } = dialect.sqlToQuery(q);
  const text = narrow(text0.replace(/\$(\d+)/g, (_, n) => lit(params[Number(n) - 1])));
  // Read only, and never longer than 60 s on the 2-CPU prod database.
  const wrapped = `begin read only;\nset local statement_timeout = '60s';\n\\pset format unaligned\n\\pset tuples_only on\nselect coalesce(jsonb_agg(t), '[]'::jsonb) from (${text}) t;\nrollback;\n`;
  const out = execFileSync(
    'ssh',
    ['aws', 'C=$(sudo docker ps --format "{{.Names}}" | grep c93jmsq3e03iinv7ubcwjqxq | head -1); sudo docker exec -i $C psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1'],
    { input: wrapped, maxBuffer: 64 * 1024 * 1024 },
  ).toString();
  const line = out.split('\n').find((l) => l.startsWith('['));
  if (!line) throw new Error(`no result\n${out.slice(0, 500)}`);
  return JSON.parse(line);
}

const now = new Date();
const from = new Date(now.getTime() - days * 86400_000);
const fromDay = from.toISOString().slice(0, 10);
const yDay = new Date(now.getTime() - 86400_000).toISOString().slice(0, 10);
const prev7 = new Date(now.getTime() - 7 * 86400_000).toISOString().slice(0, 10);

/** Ad-lead funnel per level and object over leads that came in [since, until]. */
const funnelRows = (since: string, until: string) =>
  query(sql`${funnelCte(org)},
    att as (
      select a.lead_id, a.ad_id, a.adset_id, a.campaign_id, a.created_time from meta_ad_attributions a
      where a.organization_id = ${org} and a.created_time >= ${since}::date and a.created_time < (${until}::date + 1)
    ),
    lv as (select 'ad' as level, ad_id as object_id, lead_id from att union all select 'adset', adset_id, lead_id from att
      union all select 'campaign', campaign_id, lead_id from att union all select 'all', 'all', lead_id from att
      union all select 'yesterday', 'all', lead_id from att where created_time >= ${yDay}::date and created_time < ${yDay}::date + 1)
    select lv.level, lv.object_id, count(*)::int as leads,
      count(*) filter (where f.qualified_at is not null)::int as qualified,
      count(*) filter (where f.first_visit_at is not null)::int as visited,
      count(*) filter (where f.won_at is not null)::int as won,
      coalesce(sum(f.sale_value), 0)::float8 as sale_value
    from lv left join funnel f on f.lead_id = lv.lead_id
    where lv.object_id is not null
    group by 1, 2`);

const spendRows = query(sql`select level, object_id, max(object_name) as name, sum(spend)::float8 as spend,
    sum(spend) filter (where date >= ${yDay}::date and date < current_date)::float8 as spend_y,
    sum(spend) filter (where date >= ${prev7}::date)::float8 / 7 as daily7,
    (select min(i2.date) from meta_ad_insights_daily i2 where i2.organization_id = ${org} and i2.level = x.level and i2.object_id = x.object_id)::text as first_day,
    max(date)::text as last_day
  from meta_ad_insights_daily x where organization_id = ${org} and date >= ${fromDay}::date group by 1, 2`);
const parents = query(sql`select distinct on (ad_id) ad_id, adset_id, campaign_id from meta_ad_attributions
  where organization_id = ${org} and ad_id is not null and adset_id is not null order by ad_id, created_time desc`);
const conn = query(sql`select coalesce(metadata->'optimizer', '{}'::jsonb) as optimizer, coalesce(metadata->'metaEngine', '{}'::jsonb) as engine,
  coalesce(metadata->>'adAccountCurrency', 'INR') as currency from meta_ads_connections where organization_id = ${org}`)[0] ?? {};

const win = funnelRows(fromDay, now.toISOString().slice(0, 10));
const yday = win.filter((r) => r.level === 'yesterday').map((r) => ({ ...r, level: 'all' }));
const f = (rows: any[], level: string, id: string) => rows.find((r) => r.level === level && r.object_id === id) ?? { leads: 0, qualified: 0, visited: 0, won: 0, sale_value: 0 };
const sp = (level: string) => spendRows.filter((r) => r.level === level);
const parentOf = new Map(parents.map((p: any) => [String(p.ad_id), p]));
const recent = (r: any) => r.last_day >= new Date(now.getTime() - 3 * 86400_000).toISOString().slice(0, 10);

const currency = conn.currency || 'INR';
const optimizer = readOptimizerSettings(conn.optimizer);
const engine = readEngineSettings({ ...conn.engine, mode: 'apply', windowDays: days === 30 ? 30 : 7 });
const toRow = (level: string, r: any) => {
  const fr = f(win, level, r.object_id);
  return { objectId: String(r.object_id), spend: Number(r.spend || 0), leads: fr.leads, qualified: fr.qualified, visits: fr.visited, sales: fr.won, saleValue: fr.sale_value };
};
const optRow = (level: string, r: any) => {
  const x = toRow(level, r);
  return {
    objectId: x.objectId, objectName: r.name, spend: x.spend, leads: x.leads, costPerLead: x.leads ? x.spend / x.leads : null,
    qualified: x.qualified, costPerQualified: x.qualified ? x.spend / x.qualified : null, orders: x.sales, costPerOrder: x.sales ? x.spend / x.sales : null,
    revenue: x.saleValue, roas: x.spend > 0 && x.saleValue > 0 ? Math.round((x.saleValue / x.spend) * 100) / 100 : null,
  };
};
const ads = sp('ad').map((r) => ({ id: String(r.object_id), name: r.name ?? r.object_id, adsetId: String(parentOf.get(String(r.object_id))?.adset_id ?? ''), campaignId: String(parentOf.get(String(r.object_id))?.campaign_id ?? ''), active: recent(r), createdTime: `${r.first_day}T00:00:00Z` }));
const adsetCampaign = new Map(parents.map((p: any) => [String(p.adset_id), String(p.campaign_id)]));
const adsets = sp('adset').map((r) => ({ id: String(r.object_id), name: r.name ?? r.object_id, campaignId: adsetCampaign.get(String(r.object_id)) ?? '', active: recent(r), dailyBudget: r.daily7 > 0 ? Math.max(100, Math.round(r.daily7)) : null, createdTime: `${r.first_day}T00:00:00Z`, learningStatus: null }));
const campaigns = sp('campaign').map((r) => ({ id: String(r.object_id), name: r.name ?? r.object_id, active: recent(r), dailyBudget: null }));
const all = f(win, 'all', 'all');
const totalSpend = sp('campaign').reduce((a, r) => a + Number(r.spend || 0), 0);
const totalActiveDaily = adsets.reduce((a, x) => a + (x.active ? x.dailyBudget ?? 0 : 0), 0);

const drafts = buildRecommendations({
  settings: { ...optimizer, windowDays: engine.windowDays },
  currency,
  account: { spend: totalSpend, leads: all.leads, qualified: all.qualified },
  ads: sp('ad').map((r) => optRow('ad', r)),
  adsets: sp('adset').map((r) => optRow('adset', r)),
  liveAds: ads,
  liveAdsets: adsets,
  liveCampaigns: campaigns,
  fatigue: [],
});
const base = {
  now, settings: engine, currency,
  account: { spend: totalSpend, leads: all.leads, qualified: all.qualified },
  drafts, adRows: sp('ad').map((r) => toRow('ad', r)), adsetRows: sp('adset').map((r) => toRow('adset', r)),
  ads, adsets, campaigns, creativePauses: [], budgetChangesToday: {}, totalActiveDaily,
};
const asToday = decide({ ...base, caps: optimizer });
const withCeiling = decide({ ...base, caps: { ...optimizer, accountDailyBudgetCeiling: ceilingArg ?? Math.round(totalActiveDaily * 1.2) } });
const yAll = f(yday, 'all', 'all');
const spendY = sp('campaign').reduce((a, r) => a + Number(r.spend_y || 0), 0);

console.log(JSON.stringify({
  window: { from: fromDay, days },
  currency,
  savedSettings: { optimizer: conn.optimizer, engine: conn.engine },
  picture: {
    window: moneyPicture({ from: fromDay, to: now.toISOString().slice(0, 10), currency, spend: totalSpend, leads: all.leads, qualified: all.qualified, visits: all.visited, sales: all.won, saleValue: all.sale_value }),
    yesterday: moneyPicture({ from: yDay, to: yDay, currency, spend: spendY, leads: yAll.leads, qualified: yAll.qualified, visits: yAll.visited, sales: yAll.won, saleValue: yAll.sale_value }),
  },
  objects: { ads: ads.length, adsets: adsets.length, campaigns: campaigns.length, activeAds: ads.filter((a) => a.active).length, activeAdsets: adsets.filter((a) => a.active).length, totalActiveDailyProxy: totalActiveDaily },
  adsets: adsets.map((a) => ({ ...a, ...toRow('adset', { object_id: a.id, spend: sp('adset').find((r) => String(r.object_id) === a.id)?.spend }) })),
  adsList: ads.map((a) => ({ ...a, ...toRow('ad', { object_id: a.id, spend: sp('ad').find((r) => String(r.object_id) === a.id)?.spend }) })),
  optimizerDrafts: drafts.map((d) => ({ kind: d.kind, objectId: d.objectId, reason: d.reason })),
  asToday,
  withCeiling: { ceiling: ceilingArg ?? Math.round(totalActiveDaily * 1.2), ...withCeiling },
}, null, 2));
