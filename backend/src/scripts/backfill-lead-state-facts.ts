/**
 * AI orchestration redesign, Phase 1 (see ai-orchestration-redesign/02-plan.md at repo root).
 *
 * One-time backfill: seed `lead_states.facts` (the new unified "what we know about this customer"
 * store) from the two things it replaces going forward — `leads.ai_memory` and
 * `lead_states.extracted_data` — merged shallowly, with `extracted_data` winning key conflicts
 * (it's the goal-engine's structured per-goal extraction, generally fresher/more specific than the
 * older free-running `ai_memory` summary).
 *
 * This is read-only against `leads.ai_memory` and `lead_states.extracted_data` — neither is modified
 * or deprecated by this script. `leads.ai_memory` stays fully in place; it is still load-bearing for
 * the followups module and its fate is not yet decided (see the schema comment on `facts` in
 * src/core/database/schema/leads.ts).
 *
 * Idempotent: only backfills rows where `facts` is still the empty default `{}`, so re-running is
 * safe and won't clobber anything written after this script ran once.
 *
 * Usage:
 *   npm run backfill:lead-state-facts              # dry-run, reports what would change
 *   npm run backfill:lead-state-facts -- --execute  # actually writes
 */
import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const execute = process.argv.includes('--execute');
const sql = postgres(dbUrl, { max: 5 });

async function main() {
  const rows = await sql<
    { leadStateId: string; leadId: string; aiMemory: Record<string, any>; extractedData: Record<string, any> }[]
  >`
    SELECT ls.id AS "leadStateId", ls.lead_id AS "leadId", l.ai_memory AS "aiMemory", ls.extracted_data AS "extractedData"
    FROM lead_states ls
    JOIN leads l ON l.id = ls.lead_id
    WHERE ls.facts = '{}'::jsonb
      AND (l.ai_memory != '{}'::jsonb OR ls.extracted_data != '{}'::jsonb)
  `;

  console.log(`Found ${rows.length} lead_states row(s) to backfill.`);

  if (rows.length === 0) {
    console.log('Nothing to do.');
    await sql.end();
    return;
  }

  if (!execute) {
    console.log('Dry-run (pass --execute to write). Sample of what would change:');
    for (const row of rows.slice(0, 5)) {
      const merged = { ...(row.aiMemory ?? {}), ...(row.extractedData ?? {}) };
      console.log(`  lead ${row.leadId}: facts <- ${JSON.stringify(merged).slice(0, 200)}`);
    }
    if (rows.length > 5) console.log(`  ... and ${rows.length - 5} more`);
    await sql.end();
    return;
  }

  let updated = 0;
  for (const row of rows) {
    const merged = { ...(row.aiMemory ?? {}), ...(row.extractedData ?? {}) };
    await sql`UPDATE lead_states SET facts = ${sql.json(merged)} WHERE id = ${row.leadStateId}`;
    updated++;
  }

  console.log(`Backfilled ${updated} lead_states row(s).`);
  await sql.end();
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
