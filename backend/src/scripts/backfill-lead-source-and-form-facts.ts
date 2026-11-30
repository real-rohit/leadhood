/**
 * §10br backfill: fill `leads.source` for existing leads and copy Meta lead-form answers into
 * `lead_states.facts` (only keys that are still empty — AI/agent facts are never replaced).
 *
 * Usage:
 *   npm run backfill:lead-source                 # dry run: prints what would change
 *   npm run backfill:lead-source -- --execute    # apply
 *   ... -- --execute --org <organizationId>      # one org only
 *
 * On prod (inside the backend container): node dist/src/scripts/backfill-lead-source-and-form-facts.js --execute
 *
 * Safe to re-run: every step only touches leads whose source is still empty / facts still missing.
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { metaFormAnswersToFacts } from '../modules/leads/utils/lead-qualification.util.js';

dotenv.config({ quiet: true });

const execute = process.argv.includes('--execute');
const orgArgAt = process.argv.indexOf('--org');
const orgId = orgArgAt > 0 ? process.argv[orgArgAt + 1] : null;

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const sql = postgres(dbUrl, { max: 2 });
const orgFilter = (alias: string) =>
  orgId ? sql`and ${sql(alias)}.organization_id = ${orgId}` : sql``;

/** Order matters: an ad beats everything; a form message beats import; channel is the fallback. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const RULES: Array<{ source: string; where: (alias: string) => any }> = [
  {
    source: 'meta_form',
    where: () =>
      sql`exists (select 1 from meta_ad_attributions a where a.lead_id = l.id and a.source = 'lead_ads')`,
  },
  {
    source: 'meta_ctwa',
    where: () =>
      sql`exists (select 1 from meta_ad_attributions a where a.lead_id = l.id and a.source = 'referral')`,
  },
  {
    source: 'indiamart',
    where: () =>
      sql`(l.customer_data->>'source' = 'indiamart' or l.tags ? 'indiamart')`,
  },
  {
    source: 'meta_form',
    where: () =>
      sql`l.conversation_id is not null and exists (select 1 from messages m where m.conversation_id = l.conversation_id and m.sender_type = 'customer' and m.content ~* 'filled (out|in) your form')`,
  },
  { source: 'import', where: () => sql`l.tags ? 'imported'` },
  {
    source: 'instagram',
    where: () =>
      sql`l.conversation_id is not null and exists (select 1 from messages m where m.conversation_id = l.conversation_id and m.metadata->>'channel' = 'instagram')`,
  },
  {
    source: 'messenger',
    where: () =>
      sql`l.conversation_id is not null and exists (select 1 from messages m where m.conversation_id = l.conversation_id and m.metadata->>'channel' = 'messenger')`,
  },
  { source: 'whatsapp', where: () => sql`l.conversation_id is not null` },
  { source: 'manual', where: () => sql`true` },
];

async function backfillSources() {
  console.log(`\n== leads.source (${execute ? 'EXECUTE' : 'dry run'})`);
  for (const rule of RULES) {
    if (execute) {
      const res = await sql`
        update leads l set source = ${rule.source}
        where l.source is null ${orgFilter('l')} and ${rule.where('l')}`;
      console.log(`  ${rule.source.padEnd(10)} ${res.count}`);
    } else {
      // Dry run can't apply earlier rules, so count only leads not claimed by an earlier rule.
      const earlier = RULES.slice(0, RULES.indexOf(rule)).map(
        (r) => sql`not coalesce((${r.where('l')}), false)`,
      );
      const notEarlier = earlier.reduce(
        (acc, cond) => sql`${acc} and ${cond}`,
        sql`true`,
      );
      const [row] = await sql`
        select count(*)::int as n from leads l
        where l.source is null ${orgFilter('l')} and coalesce((${rule.where('l')}), false) and ${notEarlier}`;
      console.log(`  ${rule.source.padEnd(10)} ${row.n}`);
    }
  }
}

async function backfillFormFacts() {
  console.log(
    `\n== Meta form answers -> lead_states.facts (${execute ? 'EXECUTE' : 'dry run'})`,
  );
  const rows = await sql<{ lead_id: string; field_data: any }[]>`
    select distinct on (a.lead_id) a.lead_id, a.raw_payload->'field_data' as field_data
    from meta_ad_attributions a
    where a.lead_id is not null and a.source = 'lead_ads' ${orgFilter('a')}
    order by a.lead_id, a.created_time desc nulls last`;
  let withFacts = 0;
  let written = 0;
  const keyCounts: Record<string, number> = {};
  for (const row of rows) {
    const facts = metaFormAnswersToFacts(
      Array.isArray(row.field_data) ? row.field_data : [],
    );
    const keys = Object.keys(facts);
    if (keys.length === 0) continue;
    withFacts++;
    keys.forEach((k) => (keyCounts[k] = (keyCounts[k] || 0) + 1));
    if (!execute) continue;
    await sql`
      insert into lead_states (lead_id, facts) values (${row.lead_id}, ${sql.json(facts)})
      on conflict (lead_id) do update
        set facts = ${sql.json(facts)}::jsonb || lead_states.facts, updated_at = now()`;
    written++;
  }
  console.log(
    `  ad-matched leads: ${rows.length}, with form answers: ${withFacts}, written: ${written}`,
  );
  console.log(`  answers per field: ${JSON.stringify(keyCounts)}`);
}

(async () => {
  console.log(
    `backfill-lead-source-and-form-facts ${orgId ? `org=${orgId}` : 'all orgs'}`,
  );
  await backfillSources();
  await backfillFormFacts();
  const summary = await sql`
    select coalesce(source, '(none)') as source, count(*)::int as n from leads l
    where l.deleted_at is null ${orgFilter('l')} group by 1 order by 2 desc`;
  console.log('\n== leads by source now');
  summary.forEach((r) =>
    console.log(`  ${String(r.source).padEnd(10)} ${r.n}`),
  );
  await sql.end();
})().catch(async (err) => {
  console.error('FAILED', err);
  await sql.end();
  process.exit(1);
});
