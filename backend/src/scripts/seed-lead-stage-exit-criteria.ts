/**
 * AI orchestration redesign, Phase 3 (see ai-orchestration-redesign/02-plan.md at repo root).
 *
 * ⚠️ Revised 2026-09-24 against REAL Stone Expert data (§10n in
 * ai-orchestration-redesign/06-current-state-and-resume-guide.md has the full review) — no longer a
 * name-only guess. Cross-checked against the org's real 29 live `ai_behavior_rules` (pulled read-only
 * from production for this review) and found two real correctness bugs in the original Sept-15 draft,
 * both fixed here:
 * 1. `qualified` never checked budget/target price, despite the org's own "Search Budget-Matching
 *    Products" rule treating it as central to how they actually sell.
 * 2. `ready_to_visit_factory`'s criterion was literally impossible for the International Buyer
 *    segment to satisfy — the org's own "Always Push Visit or Video Call" rule explicitly says never
 *    push a factory visit to that segment, only a video call or sample dispatch. As drafted, any
 *    international lead would get permanently stuck at this stage. Broadened the criterion to accept
 *    any of the three valid next-steps instead of hardcoding "visit."
 * Also added a colour/pattern criterion to `requirement_collected` — stone is bought on colour/pattern
 * above all else (confirmed by the org's own product-matching rules), so "requirement collected"
 * without knowing colour reads as incomplete for this specific business.
 *
 * STILL NOT FULLY REVIEWED — remaining open questions, do not treat this as final:
 * - `proposal`'s criterion (`quote_sent`) was left as-is; its slug/label read as `quote_sent` fitting
 *   the position in the pipeline, but this wasn't independently re-confirmed against real usage.
 * - `visit_call_done` (a stage distinct from `video_call_done`, sitting oddly late in stage `order`)
 *   deliberately still has NO criterion — a small real-lead sample showed zero leads in it, which
 *   isn't enough evidence to tell "rarely reached" from "legacy/orphaned stage nobody uses." Ask the
 *   owner directly rather than guessing before ever seeding this one.
 *
 * Inert until Phase 4/cutover wires the `propose_stage_change` gate to actually enforce these against
 * live traffic — safe to seed now.
 *
 * Matches by stage `slug` (portable across orgs, not org-id-specific) — only fills stages whose
 * slug is in the map below AND whose `exit_criteria` is still the empty default `[]`, so it never
 * clobbers criteria someone has already set (via MCP or a prior run of this script).
 *
 * Usage:
 *   npm run seed:lead-stage-exit-criteria              # dry-run, reports what would change
 *   npm run seed:lead-stage-exit-criteria -- --execute  # actually writes
 *
 * To replicate on production at deploy time, see §10n's "Deploying this to production" section —
 * short version: point DATABASE_URL at the prod tunnel, dry-run first, confirm the output names the
 * real Stone Expert stages, only then --execute.
 */
import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

type Criterion = { key: string; label: string };

// Drafted against the real stage list seen on the connected org (18 stages) on 2026-09-15.
// Slugs not listed here (e.g. terminal/edge stages like won/lost/future/not_interested/
// not_connected, and the ambiguous visit_call_done) are deliberately left out — no confident
// guess was better than a wrong one for those.
const DRAFT_EXIT_CRITERIA: Record<string, Criterion[]> = {
  contacted: [
    { key: 'first_reply_sent', label: 'AI or agent has sent at least one reply' },
  ],
  requirement_collected: [
    { key: 'property_type', label: 'Product/material type known (e.g. marble, granite)' },
    { key: 'colour', label: 'Colour/pattern preference known — the primary differentiator for stone' },
    { key: 'quantity', label: 'Required quantity known' },
  ],
  qualified: [
    { key: 'location', label: 'Delivery/site location known' },
    { key: 'timeline', label: 'Purchase timeline known' },
    {
      key: 'budget_or_target_price',
      label: 'Budget or target price known — drives real product matching, not decoration',
    },
  ],
  photos_price_shared: [
    { key: 'product_shared', label: 'Product photos/catalog shared with customer' },
    { key: 'price_shared', label: 'Price/quote shared with customer' },
  ],
  interested_follow_up: [
    {
      key: 'customer_interest_confirmed',
      label: 'Customer confirmed interest after seeing photos/price',
    },
  ],
  ready_to_visit_factory: [
    {
      key: 'next_step_confirmed',
      label:
        'Next step confirmed — factory visit date (domestic segments) OR a video call/sample ' +
        'dispatch (International Buyer segment; the org never pushes a factory visit to this ' +
        'segment — see the "Always Push Visit or Video Call" behavior rule)',
    },
  ],
  video_call_scheduled: [
    { key: 'call_datetime_confirmed', label: 'Video call date/time confirmed' },
  ],
  ready_to_buy_on_call: [
    { key: 'material_selected', label: 'Customer has selected a specific material/slab' },
  ],
  proposal: [{ key: 'quote_sent', label: 'Formal quote/proposal sent' }],
  negotiation: [
    { key: 'discount_discussed', label: 'Discount/pricing negotiation discussed' },
  ],
  video_call_done: [{ key: 'call_completed', label: 'Video call completed' }],
};

const execute = process.argv.includes('--execute');
// §10aq: these criteria are written for Stone Expert's business (colour/pattern, budget, factory
// visit). Matching by slug alone also hit every other org's same-named stages (40 stages in 10 other
// orgs on the prod copy), so the default scope is Stone Expert only. `--org <uuid>` targets another
// org explicitly; `--all-orgs` restores the old behavior deliberately.
const STONE_EXPERT_ORG_ID = 'e062021f-560c-4bf0-84c8-b45d1fb07cba';
const orgArgIndex = process.argv.indexOf('--org');
const allOrgs = process.argv.includes('--all-orgs');
const targetOrgId = orgArgIndex >= 0 ? process.argv[orgArgIndex + 1] : STONE_EXPERT_ORG_ID;
const sql = postgres(dbUrl, { max: 5 });

async function main() {
  const slugs = Object.keys(DRAFT_EXIT_CRITERIA);
  const rows = await sql<{ id: string; slug: string; name: string; organizationId: string }[]>`
    SELECT id, slug, name, organization_id AS "organizationId"
    FROM lead_stages
    WHERE slug = ANY(${slugs})
      AND exit_criteria = '[]'::jsonb
      ${allOrgs ? sql`` : sql`AND organization_id = ${targetOrgId}`}
  `;
  console.log(allOrgs ? 'Scope: ALL orgs (--all-orgs).' : `Scope: org ${targetOrgId} only.`);

  console.log(`Found ${rows.length} lead_stages row(s) with a matching slug and empty exit_criteria.`);
  if (rows.length === 0) {
    console.log('Nothing to do.');
    await sql.end();
    return;
  }

  if (!execute) {
    console.log('Dry-run (pass --execute to write). Would set:');
    for (const row of rows) {
      console.log(`  [${row.organizationId}] "${row.name}" (${row.slug}):`);
      for (const c of DRAFT_EXIT_CRITERIA[row.slug]) {
        console.log(`    - ${c.key}: ${c.label}`);
      }
    }
    await sql.end();
    return;
  }

  let updated = 0;
  for (const row of rows) {
    await sql`UPDATE lead_stages SET exit_criteria = ${sql.json(DRAFT_EXIT_CRITERIA[row.slug])} WHERE id = ${row.id}`;
    updated++;
  }
  console.log(`Seeded ${updated} lead_stages row(s) with DRAFT exit criteria — review before Phase 4.`);
  await sql.end();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
