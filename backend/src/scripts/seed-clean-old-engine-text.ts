/**
 * Removes old process / goal engine wording from AI-facing texts already in the database (§10bi):
 * customer-type scripts (segment_playbooks.tone_guidance), template offer briefs and behavior rules.
 * Only the exact lines in utils/old-engine-text.util.ts are replaced; prices, stock and everything else
 * stay as they are. New seeds (segment-playbooks, template-offers) already write the cleaned text —
 * this step also fixes rows that existed before and the owner's own behavior rule.
 *
 * Idempotent. Run AFTER seed:segment-playbooks, seed:template-offers and seed:segment-cleanup.
 *
 * Usage (from backend/):
 *   npm run seed:clean-old-engine-text              # dry-run
 *   npm run seed:clean-old-engine-text -- --execute  # writes
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { cleanOldEngineText } from './utils/old-engine-text.util.js';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const ORG_ID = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';
const execute = process.argv.includes('--execute');

const TARGETS = [
  { table: 'segment_playbooks', column: 'tone_guidance', label: 'customer-type script' },
  { table: 'template_offers', column: 'brief', label: 'template offer' },
  { table: 'ai_behavior_rules', column: 'content', label: 'behavior rule' },
] as const;

async function main() {
  const sql = postgres(dbUrl!, { max: 1 });
  console.log(`${execute ? 'EXECUTE' : 'DRY-RUN'} — org ${ORG_ID}\n`);
  let total = 0;
  try {
    await sql.begin(async (tx) => {
      for (const t of TARGETS) {
        const rows = await tx`SELECT id, ${tx(t.column)} AS text FROM ${tx(t.table)} WHERE organization_id = ${ORG_ID}`;
        for (const row of rows as any[]) {
          const { text, changed } = cleanOldEngineText(row.text);
          if (!changed) continue;
          total++;
          console.log(`- ${t.label} ${row.id}: ${changed} line(s) ${execute ? 'replaced' : 'would be replaced'}`);
          if (execute) {
            await tx`UPDATE ${tx(t.table)} SET ${tx(t.column)} = ${text}, updated_at = now() WHERE id = ${row.id}`;
          }
        }
      }
    });
  } finally {
    await sql.end();
  }
  console.log(total ? '' : '- nothing to clean');
  if (!execute && total) console.log('Re-run with --execute to apply.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
