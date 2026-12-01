/**
 * Buying-signal score backfill (§10az). Before this, `leads.ai_memory.buying_signals` was a 0–100
 * number the sales-memory LLM guessed, unrelated to the org's configured Buying Signals. From now
 * on the score comes only from configured signals (each counts once, sum of weights, max 100) with
 * `buying_signal_hits` as evidence.
 *
 * For every lead in the org:
 *   1. a legacy guessed score (buying_signals without buying_signal_hits) is removed;
 *   2. if the lead's last detected intent (lead_states.extracted_data.intent, confidence ≥ 0.6) is an
 *      active buying signal, the lead gets that signal as its starting score.
 * Leads that already have buying_signal_hits (scored by the new engine) are left untouched.
 *
 * Usage (from backend/):
 *   npm run seed:buying-signals              # dry-run
 *   npm run seed:buying-signals -- --execute  # writes
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { applyBuyingSignal, matchBuyingSignal } from '../modules/ai/services/buying-signals/buying-signals.util';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const ORG_ID = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';
const execute = process.argv.includes('--execute');

async function main() {
  const sql = postgres(dbUrl!, { max: 1 });
  console.log(`${execute ? 'EXECUTE' : 'DRY-RUN'} — org ${ORG_ID}\n`);
  try {
    const signals = await sql`SELECT intent_name AS "intentName", score_weight AS "scoreWeight", is_active AS "isActive"
      FROM custom_intents WHERE organization_id = ${ORG_ID} AND is_active`;
    console.log(`Active buying signals: ${signals.map((s: any) => `${s.intentName}(${s.scoreWeight})`).join(', ') || 'none'}`);

    const rows = await sql`SELECT l.id, l.ai_memory AS mem, ls.extracted_data AS ex
      FROM leads l LEFT JOIN lead_states ls ON ls.lead_id = l.id
      WHERE l.organization_id = ${ORG_ID} AND l.deleted_at IS NULL
        AND NOT (coalesce(l.ai_memory, '{}'::jsonb) ? 'buying_signal_hits')`;

    let cleared = 0;
    let scored = 0;
    const tiers = { hot: 0, warm: 0, cold: 0 };
    for (const r of rows as any[]) {
      const mem = r.mem || {};
      const hadLegacy = mem.buying_signals !== undefined && mem.buying_signals !== null;
      const signal = matchBuyingSignal(r.ex?.intent, r.ex?.intent_confidence, signals as any);
      const next = signal ? applyBuyingSignal([], signal) : null;
      if (!hadLegacy && !next) continue;
      if (hadLegacy) cleared++;
      if (next) {
        scored++;
        tiers[next.score >= 60 ? 'hot' : next.score >= 30 ? 'warm' : 'cold']++;
      }
      if (execute) {
        const patch = next ? { buying_signals: next.score, buying_signal_hits: next.hits } : {};
        await sql`UPDATE leads SET ai_memory = (coalesce(ai_memory, '{}'::jsonb) - 'buying_signals') || ${sql.json(patch as any)} WHERE id = ${r.id}`;
      }
    }
    console.log(`\nLeads checked: ${rows.length}`);
    console.log(`Legacy guessed scores ${execute ? 'removed' : 'to remove'}: ${cleared}`);
    console.log(`Leads ${execute ? 'scored' : 'to score'} from their last detected intent: ${scored} (hot ${tiers.hot}, warm ${tiers.warm}, cold ${tiers.cold})`);
  } finally {
    await sql.end();
  }
  if (!execute) console.log('\nRe-run with --execute to apply.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
