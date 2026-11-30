/**
 * Handoff settings for the real org (§7 item 2 production TODO; §10c mechanism). Values were given by
 * the owner: hand off to a human when the lead reaches the "Requirement Collected" stage, and on any
 * deal worth ₹5,00,000 or more. These only ever existed on a local rehearsal org before.
 *
 * - lead_stages.handoff_to_human = true on the stage named "Requirement Collected" (matched by name,
 *   case/space-insensitive — stage ids differ between databases). Needs migration 0113.
 * - organizations.settings.aiSettings.highValueDealThreshold = 500000, only if not already set (never
 *   overwrites a value an admin set in the dashboard). It lives under aiSettings — that is where the
 *   dashboard, MCP and the handoff check (leads.service / memory-extraction.worker) read it. §10ax fixed
 *   this seed writing it to the top level of settings, where nothing reads it.
 * - organizations.settings.aiSettings.dailySpendCapUsd = 10 (owner, 2026-09-28), only if not already set
 *   (§10bi). Prod runs code without the cap until this branch is deployed, so it is set with the deploy.
 *
 * Usage (from backend/):
 *   npm run seed:handoff-settings              # dry-run, reports what would change
 *   npm run seed:handoff-settings -- --execute  # actually writes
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
const HANDOFF_STAGE_NAME = 'requirement collected';
const HIGH_VALUE_DEAL_THRESHOLD = 500000;
const DAILY_SPEND_CAP_USD = 10;
const execute = process.argv.includes('--execute');

async function main() {
  const sql = postgres(dbUrl!, { max: 1 });
  console.log(`${execute ? 'EXECUTE' : 'DRY-RUN'} — org ${ORG_ID}\n`);
  try {
    const stages =
      await sql`SELECT id, name, handoff_to_human FROM lead_stages WHERE organization_id = ${ORG_ID}`;
    const stage = stages.find(
      (s: any) =>
        String(s.name).toLowerCase().replace(/\s+/g, ' ').trim() ===
        HANDOFF_STAGE_NAME,
    );
    if (!stage) {
      console.log(
        `- Stage "Requirement Collected" NOT FOUND — stages: ${stages.map((s: any) => s.name).join(', ')}`,
      );
    } else if (stage.handoff_to_human) {
      console.log(`- Stage "${stage.name}": handoff already ON — unchanged`);
    } else {
      console.log(
        `- Stage "${stage.name}": handoff OFF → ${execute ? 'turning ON' : 'would turn ON'}`,
      );
      if (execute) {
        await sql`UPDATE lead_stages SET handoff_to_human = true, updated_at = now() WHERE id = ${stage.id}`;
      }
    }

    const [org] =
      await sql`SELECT settings->'aiSettings'->'highValueDealThreshold' AS t FROM organizations WHERE id = ${ORG_ID}`;
    if (org?.t !== null && org?.t !== undefined) {
      console.log(
        `- highValueDealThreshold already set (${org.t}) — unchanged`,
      );
    } else {
      console.log(
        `- highValueDealThreshold not set → ${execute ? 'setting' : 'would set'} ₹${HIGH_VALUE_DEAL_THRESHOLD}`,
      );
      if (execute) {
        await sql`UPDATE organizations SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{aiSettings}', coalesce(settings->'aiSettings', '{}'::jsonb) || ${sql.json({ highValueDealThreshold: HIGH_VALUE_DEAL_THRESHOLD })}) WHERE id = ${ORG_ID}`;
      }
    }

    const [cap] =
      await sql`SELECT settings->'aiSettings'->'dailySpendCapUsd' AS c FROM organizations WHERE id = ${ORG_ID}`;
    if (cap?.c !== null && cap?.c !== undefined) {
      console.log(`- dailySpendCapUsd already set ($${cap.c}) — unchanged`);
    } else {
      console.log(
        `- dailySpendCapUsd not set → ${execute ? 'setting' : 'would set'} $${DAILY_SPEND_CAP_USD}/day`,
      );
      if (execute) {
        await sql`UPDATE organizations SET settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{aiSettings}', coalesce(settings->'aiSettings', '{}'::jsonb) || ${sql.json({ dailySpendCapUsd: DAILY_SPEND_CAP_USD })}) WHERE id = ${ORG_ID}`;
      }
    }
  } finally {
    await sql.end();
  }
  if (!execute) console.log('\nRe-run with --execute to apply.');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
