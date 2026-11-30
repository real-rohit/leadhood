/**
 * One-time data step (owner 2026-11-25: AI spend limits are set and shown in credits). Every org
 * that has an AI spend cap in USD only (daily, monthly or per service) gets the same cap in credits
 * at today's platform rate, saved next to it (`dailySpendCapCredits`, `monthlySpendCapCredits`,
 * `serviceDailyCapCredits`). From then on the credit number is what the owner sees and what the check
 * uses (converted to USD at the rate of the day), so a later rate change keeps the owner's number.
 * The USD values stay as they are (the fallback when the rate cannot be read).
 *
 * Safe to run more than once: an org that already has a credit cap for a field is left alone.
 * Not needed for the code to work (reading settings already shows old USD caps as credits); it only
 * pins today's number.
 *
 * Usage (from backend/, never pointed at prod without the owner's go-ahead):
 *   npx tsx src/scripts/convert-spend-caps-to-credits.ts                 # dry run: what would change
 *   npx tsx src/scripts/convert-spend-caps-to-credits.ts --execute       # write (backup table first)
 *   npx tsx src/scripts/convert-spend-caps-to-credits.ts --undo          # dry run of the undo
 *   npx tsx src/scripts/convert-spend-caps-to-credits.ts --undo --execute
 *
 * Backup: table ai_spend_caps_credit_backup_20261125 (one row per org: the aiSettings cap fields
 * before, and the credit values written). Undo removes only the credit values this script wrote,
 * and only where they are still the same (a limit the owner changed since is kept).
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { AI_CREDITS_SETTING_KEY, creditsForCostUsd, loadAiCreditsSettings } from '../modules/ai/utils/ai-credits.util.js';
import { AI_SERVICES } from '../modules/ai/utils/ai-service-routing.util.js';
import { capCreditsFromUsd } from '../modules/ai/utils/ai-spend-cap.util.js';

dotenv.config();

const BACKUP = 'ai_spend_caps_credit_backup_20261125';
const execute = process.argv.includes('--execute');
const undo = process.argv.includes('--undo');

type Ai = Record<string, any>;
const pos = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** The credit fields to add for one org (empty = nothing to do). Pure, exported for the spec. */
export function creditFieldsFor(ai: Ai, rate: number): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!(rate > 0)) return out;
  for (const [usdKey, creditKey] of [
    ['dailySpendCapUsd', 'dailySpendCapCredits'],
    ['monthlySpendCapUsd', 'monthlySpendCapCredits'],
  ] as const) {
    const usd = pos(ai[usdKey]);
    if (usd && !pos(ai[creditKey])) out[creditKey] = capCreditsFromUsd(usd, rate);
  }
  const svcUsd = ai.serviceDailyCapUsd && typeof ai.serviceDailyCapUsd === 'object' ? ai.serviceDailyCapUsd : {};
  const svcCredits: Record<string, number> = {};
  for (const [k, v] of Object.entries(ai.serviceDailyCapCredits && typeof ai.serviceDailyCapCredits === 'object' ? ai.serviceDailyCapCredits : {})) {
    const n = pos(v);
    if (n) svcCredits[k] = n;
  }
  let added = false;
  for (const svc of AI_SERVICES) {
    const usd = pos(svcUsd[svc]);
    if (usd && !svcCredits[svc]) {
      svcCredits[svc] = capCreditsFromUsd(usd, rate)!;
      added = true;
    }
  }
  if (added) out.serviceDailyCapCredits = svcCredits;
  return out;
}

async function main() {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error('DATABASE_URL is not defined');
  const sql = postgres(dbUrl, { max: 1 });
  const host = (() => {
    try {
      return new URL(dbUrl).host;
    } catch {
      return '?';
    }
  })();
  console.log(`${execute ? 'EXECUTE' : 'DRY RUN'}${undo ? ' (undo)' : ''} on ${host}\n`);
  try {
    if (undo) return await runUndo(sql);

    const [row] = await sql`SELECT value FROM platform_settings WHERE key = ${AI_CREDITS_SETTING_KEY}`;
    const rate = creditsForCostUsd(1, loadAiCreditsSettings(row?.value));
    if (!(rate > 0)) throw new Error('Could not work out the credit rate');
    console.log(`Rate today: ${rate} credits per USD\n`);

    const orgs = await sql`
      SELECT id, slug AS name, settings->'aiSettings' AS ai FROM organizations
      WHERE settings->'aiSettings' IS NOT NULL
        AND (settings->'aiSettings' ? 'dailySpendCapUsd' OR settings->'aiSettings' ? 'monthlySpendCapUsd'
             OR settings->'aiSettings' ? 'serviceDailyCapUsd')`;
    const plan = orgs
      .map((o) => ({ id: o.id as string, name: o.name as string, ai: (o.ai || {}) as Ai, add: creditFieldsFor(o.ai || {}, rate) }))
      .filter((p) => Object.keys(p.add).length);
    for (const p of plan) {
      console.log(`- ${p.name} (${p.id}): ${JSON.stringify(p.add)}`);
    }
    console.log(`\n${plan.length} org(s) ${execute ? 'updated' : 'would be updated'}.`);
    if (!execute || !plan.length) return;

    await sql`CREATE TABLE IF NOT EXISTS ${sql(BACKUP)} (
      organization_id uuid PRIMARY KEY,
      caps_before jsonb NOT NULL,
      credits_written jsonb NOT NULL,
      rate numeric NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )`;
    await sql.begin(async (tx) => {
      for (const p of plan) {
        const before = {
          dailySpendCapUsd: p.ai.dailySpendCapUsd ?? null,
          monthlySpendCapUsd: p.ai.monthlySpendCapUsd ?? null,
          serviceDailyCapUsd: p.ai.serviceDailyCapUsd ?? null,
          dailySpendCapCredits: p.ai.dailySpendCapCredits ?? null,
          monthlySpendCapCredits: p.ai.monthlySpendCapCredits ?? null,
          serviceDailyCapCredits: p.ai.serviceDailyCapCredits ?? null,
        };
        await tx`INSERT INTO ${tx(BACKUP)} (organization_id, caps_before, credits_written, rate)
          VALUES (${p.id}, ${tx.json(before)}, ${tx.json(p.add as any)}, ${rate})
          ON CONFLICT (organization_id) DO NOTHING`;
        // Only the new keys are merged in (other aiSettings fields are untouched).
        await tx`UPDATE organizations
          SET settings = jsonb_set(settings, '{aiSettings}', coalesce(settings->'aiSettings', '{}'::jsonb) || ${tx.json(p.add as any)}),
              updated_at = now()
          WHERE id = ${p.id}`;
      }
    });
    console.log(`Backup in ${BACKUP}. Undo: npx tsx src/scripts/convert-spend-caps-to-credits.ts --undo --execute`);
  } finally {
    await sql.end();
  }
}

async function runUndo(sql: postgres.Sql) {
  const [exists] = await sql`SELECT to_regclass(${BACKUP}) AS t`;
  if (!exists?.t) {
    console.log(`No ${BACKUP} table: nothing to undo.`);
    return;
  }
  const rows = await sql`
    SELECT b.organization_id AS id, b.credits_written AS written, o.settings->'aiSettings' AS ai
    FROM ${sql(BACKUP)} b JOIN organizations o ON o.id = b.organization_id`;
  let changed = 0;
  for (const r of rows) {
    const ai = (r.ai || {}) as Ai;
    const written = (r.written || {}) as Ai;
    const next: Ai = { ...ai };
    const removed: string[] = [];
    for (const k of ['dailySpendCapCredits', 'monthlySpendCapCredits']) {
      if (k in written && Number(ai[k]) === Number(written[k])) {
        delete next[k];
        removed.push(k);
      }
    }
    if (written.serviceDailyCapCredits && ai.serviceDailyCapCredits && typeof ai.serviceDailyCapCredits === 'object') {
      const svc = { ...ai.serviceDailyCapCredits };
      for (const [k, v] of Object.entries(written.serviceDailyCapCredits as Record<string, number>)) {
        if (Number(svc[k]) === Number(v)) {
          delete svc[k];
          removed.push(`serviceDailyCapCredits.${k}`);
        }
      }
      if (Object.keys(svc).length) next.serviceDailyCapCredits = svc;
      else delete next.serviceDailyCapCredits;
    }
    if (!removed.length) {
      console.log(`- ${r.id}: changed by the owner since, kept`);
      continue;
    }
    console.log(`- ${r.id}: remove ${removed.join(', ')}`);
    changed++;
    if (execute) {
      await sql`UPDATE organizations SET settings = jsonb_set(settings, '{aiSettings}', ${sql.json(next)}), updated_at = now()
        WHERE id = ${r.id}`;
    }
  }
  console.log(`\n${changed} org(s) ${execute ? 'restored' : 'would be restored'}.`);
  if (execute) console.log(`The backup table ${BACKUP} is kept; drop it by hand when done.`);
}

if (process.argv[1]?.includes('convert-spend-caps-to-credits')) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
