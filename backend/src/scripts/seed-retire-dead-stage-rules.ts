/**
 * Switch off auto-move rule types that never fire (§10bb). Prod, 30 days to 2026-09-27: of ~600
 * automatic stage moves, 592 came from 5 nurture_intent rules; sales_intent rules (and the
 * memory_qualified rule) fired 0 times — and memory_qualified is now covered by exit criteria +
 * auto-advance. They are DISABLED, not deleted, and can be turned back on in AI Orchestration →
 * Pipeline & Exit Criteria → Auto-move rules. The engine still supports them.
 *
 * Usage (from backend/):
 *   npm run seed:retire-dead-stage-rules              # dry-run
 *   npm run seed:retire-dead-stage-rules -- --execute  # writes
 */
import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const ORG_ID = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';
export const RETIRED_TRIGGERS = ['sales_intent', 'memory_qualified'];
const execute = process.argv.includes('--execute');

async function main() {
  const sql = postgres(dbUrl!, { max: 1 });
  console.log(`${execute ? 'EXECUTE' : 'DRY-RUN'} — org ${ORG_ID}\n`);
  try {
    const rows =
      await sql`SELECT id, trigger, to_stage_slug, config FROM stage_progression_rules
      WHERE organization_id = ${ORG_ID} AND enabled AND trigger = ANY(${RETIRED_TRIGGERS})`;
    for (const r of rows as any[]) {
      console.log(
        `- ${r.trigger} → ${r.to_stage_slug} ${JSON.stringify(r.config || {})}: ${execute ? 'disabling' : 'would disable'}`,
      );
    }
    if (execute && rows.length) {
      await sql`UPDATE stage_progression_rules SET enabled = false, updated_at = now()
        WHERE organization_id = ${ORG_ID} AND enabled AND trigger = ANY(${RETIRED_TRIGGERS})`;
    }
    console.log(
      `\n${rows.length} rule(s) ${execute ? 'disabled' : 'to disable'}.`,
    );
  } finally {
    await sql.end();
  }
  if (!execute) console.log('Re-run with --execute to apply.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
