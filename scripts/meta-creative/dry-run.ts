/**
 * Creative learning (M3) dry run on prod, read-only. Runs the module's own repository queries
 * through `psql` inside the prod Postgres container (every statement in a READ ONLY transaction),
 * then the module's pure functions in memory. Prints counts and ad names only (no customer data);
 * nothing is written anywhere.
 *
 * Prod has no sales ledger, truth cards or M0 tables yet, so the queries are rewritten on the fly:
 * `sales` = a proxy from the "New Form For Dispatch to customer" entries (family = category,
 * product = quality, no amount), truth cards / lost reasons = empty. Spend per ad = the same
 * meta_ad_insights_daily rows the ROI dashboard sums.
 *
 * Usage (from backend/): npx tsx ../scripts/meta-creative/dry-run.ts <orgId> [dispatchFormId]
 */
import { execFileSync } from 'node:child_process';
import { PgDialect } from 'drizzle-orm/pg-core';
import { CreativeLearningRepository } from '../../backend/src/modules/meta-ads/creative-learning/creative-learning.repository.js';
import { creativeContent, readCreativeTags, mergeTags } from '../../backend/src/modules/meta-ads/creative-learning/creative-tags.util.js';
import { attributeGroups, creativeOutcomes, varietyByAdset } from '../../backend/src/modules/meta-ads/creative-learning/creative-insights.util.js';
import { newCreativeProposals, pauseAndRefreshProposals, varietyProposals } from '../../backend/src/modules/meta-ads/creative-learning/creative-proposals.util.js';
import { DEFAULT_FATIGUE_RULES } from '../../backend/src/modules/meta-ads/creative-learning/creative-checks.util.js';
import { DEFAULT_CREATIVE_SETTINGS } from '../../backend/src/modules/meta-ads/creative-learning/creative-settings.util.js';
import { buildReport } from '../../backend/src/modules/meta-ads/creative-learning/creative-learning.service.js';

const org = process.argv[2];
const dispatchForm = process.argv[3] ?? 'cf32612a-b3f6-464c-89c5-6a05ba6b5ee7';
if (!/^[0-9a-f-]{36}$/.test(org ?? '') || !/^[0-9a-f-]{36}$/.test(dispatchForm)) throw new Error('usage: dry-run.ts <orgId> [dispatchFormId]');

const SALES_PROXY = `(select s.id, s.organization_id, s.lead_id, s.created_at::date as sale_date, null::numeric as value,
  'dispatched'::text as status, nullif(trim(s.payload->>'categorys'), '') as product_family,
  jsonb_build_array(jsonb_build_object('name', s.payload->>'quality', 'family', nullif(trim(s.payload->>'categorys'), ''))) as items,
  s.payload->>'city' as city
  from ops_form_submissions s where s.form_id = '${dispatchForm}' and s.deleted_at is null)`;

function rewrite(text: string): string {
  return text
    .replace(/\bfrom sales s\b/g, `from ${SALES_PROXY} s`)
    .replace(/\bfrom sales where\b/g, `from ${SALES_PROXY} sales where`)
    .replace(/left join lead_lost_reasons lr/g, 'left join (select null::uuid as lead_id, null::uuid as organization_id, null::text as reason) lr')
    .replace(/left join product_truth_values tv/g, 'left join (select null::uuid as product_id, null::text as attr_key, null::uuid as organization_id, null::jsonb as value) tv')
    .replace(/left join product_truth_cards tc/g, 'left join (select null::uuid as product_id, null::uuid as organization_id, null::numeric as price_amount, null::boolean as in_stock, null::numeric as stock_qty) tc');
}

const lit = (v: unknown): string => {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return `'${v.toISOString()}'`;
  return `'${String(v).replace(/'/g, "''")}'`;
};

const dialect = new PgDialect();
let calls = 0;
function execute(q: any): any[] {
  const { sql, params } = dialect.sqlToQuery(q);
  const text = rewrite(sql.replace(/\$(\d+)/g, (_, n) => lit(params[Number(n) - 1])));
  if (/^\s*select set_config/i.test(text)) return [];
  const wrapped = `begin read only;\n\\pset format unaligned\n\\pset tuples_only on\nselect coalesce(jsonb_agg(t), '[]'::jsonb) from (${text}) t;\nrollback;\n`;
  calls += 1;
  const out = execFileSync(
    'ssh',
    ['-J', 'coolify', 'aws', 'C=$(sudo docker ps --format "{{.Names}}" | grep c93jmsq3e03iinv7ubcwjqxq | head -1); sudo docker exec -i $C psql -X -q -U postgres -d postgres -v ON_ERROR_STOP=1'],
    { input: wrapped, maxBuffer: 256 * 1024 * 1024 },
  ).toString();
  const line = out.split('\n').find((l) => l.startsWith('['));
  if (!line) throw new Error(`no result for: ${text.slice(0, 200)}\n${out.slice(0, 500)}`);
  return JSON.parse(line);
}

const fakeDb: any = { execute: async (q: any) => execute(q), transaction: async (fn: any) => fn(fakeDb) };
const repo = new CreativeLearningRepository({ db: fakeDb } as any);

async function main() {
  const now = new Date();
  const s = DEFAULT_CREATIVE_SETTINGS;
  const since = new Date(now.getTime() - 180 * 86400_000);
  const [products, known, drafts, weekly, leads, facts, selling] = [
    await repo.products(org),
    await repo.knownAds(org, since),
    await repo.draftAds(org),
    await repo.weeklyFromInsights(org, since),
    await repo.adLeads(org, since),
    await repo.facts(org),
    await repo.selling(org, since),
  ];
  const draftByAd = new Map(drafts.map((d) => [d.adId, d]));
  const creatives = known.map((k) => {
    const d = draftByAd.get(k.adId);
    const input = { adId: k.adId, adName: k.adName, referral: k.referral, leadForm: k.leadForm, draft: d ? { draftId: d.draftId, objective: d.objective, creative: d.spec?.creative } : null };
    const c = creativeContent(input);
    return {
      id: k.adId, organizationId: org, adId: k.adId, adName: k.adName, adsetId: k.adsetId, adsetName: k.adsetName, campaignId: k.campaignId, campaignName: k.campaignName,
      creativeId: null, status: null, headline: c.headline, body: c.body, mediaUrl: c.mediaUrl, thumbnailUrl: c.thumbnailUrl, mediaKey: c.mediaKey, textKey: c.textKey,
      draftId: d?.draftId ?? null, tags: mergeTags({}, readCreativeTags(input, products, now)), sources: [], firstSeenAt: null, lastSeenAt: k.lastSeen ? new Date(k.lastSeen) : null, taggedAt: now, createdAt: now, updatedAt: now,
    } as any;
  });
  const spendBy = new Map<string, { spend: number; impressions: number; clicks: number }>();
  for (const w of weekly) {
    const cur = spendBy.get(w.adId) ?? { spend: 0, impressions: 0, clicks: 0 };
    cur.spend += w.spend; cur.impressions += w.impressions; cur.clicks += w.clicks;
    spendBy.set(w.adId, cur);
  }
  const spend = [...spendBy.entries()].map(([adId, v]) => ({ adId, adName: known.find((k) => k.adId === adId)?.adName ?? null, ...v, metaLeads: 0 }));
  const rules = { minLeads: s.minLeads, minEvents: s.minEvents };
  const rows = creativeOutcomes(creatives, spend, leads, weekly, rules, DEFAULT_FATIGUE_RULES, now);
  const groups = attributeGroups(rows, rules);
  const active = new Set(rows.filter((r) => r.outcome.spend > 0 && r.fatigue.state !== 'stopped').map((r) => r.adId));
  const variety = varietyByAdset(creatives, active, groups, selling.families.map((f) => f.family!).filter(Boolean));
  const input = { facts, selling, groups, rows, variety, sellerLines: [], maxNewBriefs: 3, minLeads: s.minLeads, currency: 'INR' };
  const proposals = [...newCreativeProposals(input), ...pauseAndRefreshProposals(input), ...varietyProposals(input)];
  const report = buildReport({ creatives: rows, attributes: groups, variety, totals: {
    ads: rows.length, tagged: creatives.length, spend: rows.reduce((a, r) => a + r.outcome.spend, 0), leads: rows.reduce((a, r) => a + r.outcome.leads, 0),
    qualified: rows.reduce((a, r) => a + r.outcome.qualified, 0), won: rows.reduce((a, r) => a + r.outcome.won, 0), saleValue: 0, junk: rows.reduce((a, r) => a + r.outcome.junk, 0),
    personLinkedLeads: 0 } as any, period: { from: since.toISOString(), to: now.toISOString(), days: 180 }, currency: 'INR' }, proposals.length);

  const standing: Record<string, Record<string, number>> = {};
  for (const c of creatives) for (const [k, t] of Object.entries(c.tags as Record<string, any>)) {
    standing[k] ??= {};
    standing[k][`${t.standing}/${t.detail}`] = (standing[k][`${t.standing}/${t.detail}`] ?? 0) + 1;
  }
  console.log(JSON.stringify({
    queries: calls,
    counts: { products: products.length, knownAds: known.length, withReferralText: known.filter((k) => k.referral).length, drafts: drafts.length, weeks: weekly.length, adLeadPairs: leads.length,
      junk: leads.filter((l) => l.junk).length, salesProxy: facts.sales, sellingFamilies: selling.families, deliveries: facts.deliveries, visits: facts.visits },
    standing,
    ads: rows.map((r) => ({ ad: r.adName, adId: r.adId, adset: r.adsetName, tags: Object.fromEntries(Object.entries(r.tags).map(([k, t]: any) => [k, t.value])), spend: Math.round(r.outcome.spend), leads: r.outcome.leads,
      qualified: r.outcome.qualified, visited: r.outcome.visited, won: r.outcome.won, junk: r.outcome.junk, qRate: r.outcome.qualifiedRate, vsRestQ: r.vsRest.qualified.verdict, vsRestJunk: r.vsRest.junk.verdict, fatigue: r.fatigue.state, freq: r.fatigue.frequency })),
    groups: groups.map((g) => ({ key: g.key, value: g.value, ads: g.ads, leads: g.outcome.leads, q: g.outcome.qualified, won: g.outcome.won, junk: g.outcome.junk, vq: g.qualified.verdict, vs: g.sale.verdict, vj: g.junk.verdict })),
    variety: variety.map((v) => ({ adset: v.adsetName, creatives: v.creatives, pairs: v.pairs, dup: v.duplicatePairs.length, flagged: v.flagged, missing: v.suggestions.map((x) => `${x.kind}:${x.value}`) })),
    proposals: proposals.map((p) => ({ kind: p.kind, title: p.title, reason: p.reason, brief: p.brief, evidence: p.evidence, removed: p.claims.removed })),
    report: { headline: report.headline, tired: report.tired, junk: report.junkByCreative.map((j) => ({ ad: j.adName, junk: j.junk, leads: j.leads, why: j.why, verdict: j.verdict })) },
  }, null, 1));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
