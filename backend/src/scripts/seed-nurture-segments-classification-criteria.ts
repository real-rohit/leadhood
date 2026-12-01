/**
 * AI orchestration redesign, segmentation rebuild slices 4 + 6 (see ai-orchestration-redesign/02-plan.md
 * §4 and 06-current-state-and-resume-guide.md §6c-§6h at repo root).
 *
 * ⚠️ DRAFT DATA — grounded in real production content, but NOT reviewed/approved by the business
 * owner as nurture_segments.classification_criteria values yet. ⚠️
 *
 * Same discipline as seed-segment-playbooks.ts: extracted PROGRAMMATICALLY from
 * src/scripts/data/ankit-singhal-process-reference.json (the real "Ankit Singhal" production process),
 * not manually retyped. Two sources, two kinds of criteria:
 *
 * 1. TEXT-based `keySignals`, for 6 of the 8 real segments — from the "Identify Customer Segment"
 *    node's (node_z0xfku62f) own classification prompt, its "STEP 2 — DOMESTIC SEGMENT" block, which
 *    lists the exact quoted keywords/phrases the business's own team already uses to distinguish
 *    segments (e.g. marble_fitter → "mistri", "fitter", "labour", "installation", "site pe lagana").
 *    Covers: home_buyer (STEP2 token "end_user"), builder_project, reseller_dealer (STEP2 token
 *    "retailer_dealer"), architect_designer, marble_fitter, indian_exporter.
 * 2. DETERMINISTIC `phoneRule`, for international_buyer — this segment is classified structurally
 *    (non-+91 phone number), not by text at all, so it was originally left out of this script
 *    entirely (slice 4). Slice 6 added phone-rule support to the classifier (see
 *    orchestration-v2/resolve-phone-based-segment.util.ts), which closes this gap: the country code
 *    ('91') is extracted from node_cp4962ew6's own description ("If normalized phone number starts
 *    with 91: is_international = false"), same mechanical-extraction discipline as everything else
 *    here — not hand-typed.
 *
 * `tiles_upgrade` is still deliberately NOT populated — it does not appear anywhere in STEP2's
 * text-keyword breakdown, and "Tiles Dealer" is in the node's customerSegment enum but has no
 * described distinguishing signal (text or structural) in this reference file at all. Left for a
 * future owner conversation, not guessed.
 *
 * `distinguishesFrom` is also deliberately left unset by this script for every segment — synthesizing
 * that text would mean writing new prose, not extracting existing content, which is exactly what this
 * script's discipline (see seed-segment-playbooks.ts's header) exists to avoid. A human can add it later
 * via the MCP `update_nurture_playbook`-style surface once one exists for this column.
 *
 * Idempotent: only writes a segment whose classification_criteria is still empty (no keySignals,
 * exampleQuotes, distinguishesFrom, or phoneRule already set) — never overwrites anything already there.
 *
 * Usage:
 *   npm run seed:classification-criteria              # dry-run, reports what would be written
 *   npm run seed:classification-criteria -- --execute  # actually writes
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const REFERENCE_PATH = join(process.cwd(), 'src/scripts/data/ankit-singhal-process-reference.json');
const SEGMENT_NODE_ID = 'node_z0xfku62f';
const PHONE_NODE_ID = 'node_cp4962ew6';

// STEP2 token (as written in the node's own prompt text) -> nurture_segments.slug for this org.
const STEP2_TOKEN_TO_SEGMENT_SLUG: Record<string, string> = {
  end_user: 'home_buyer',
  builder_project: 'builder_project',
  retailer_dealer: 'reseller_dealer',
  architect_designer: 'architect_designer',
  marble_fitter: 'marble_fitter',
  indian_exporter: 'indian_exporter',
};

/**
 * Extracts the domestic calling code from node_cp4962ew6's own description ("If normalized phone
 * number starts with 91: is_international = false") rather than hardcoding '91' — same
 * mechanical-extraction discipline as the STEP2 parse below.
 */
function parseDomesticCountryCode(description: string): string | null {
  const m = description.match(/starts with (\d+):\s*\nis_international = false/);
  return m ? m[1] : null;
}

/**
 * Parses the "STEP 2 — DOMESTIC SEGMENT" block: each entry starts at a line with exactly 2 leading
 * spaces, a token, then "→"; continuation lines (indented further, to visually align) are appended to
 * the current entry. A line-based walk instead of a single lookahead regex — multiline lookaheads over
 * this exact whitespace structure kept stopping mid-entry, silently truncating the very fields this
 * script cares most about getting right. Verified against the real file (see the tests for this file).
 */
function parseStep2Signals(description: string): Record<string, string[]> {
  const start = description.indexOf('STEP 2');
  const end = description.indexOf('STEP 3');
  if (start === -1 || end === -1) return {};
  const block = description.slice(start, end);

  const entries: Record<string, string> = {};
  let currentToken: string | null = null;
  for (const line of block.split('\n')) {
    const entryStart = line.match(/^ {2}(\w+)\s+→\s*(.*)$/);
    if (entryStart) {
      currentToken = entryStart[1];
      entries[currentToken] = entryStart[2];
    } else if (currentToken) {
      entries[currentToken] += ' ' + line.trim();
    }
  }

  const result: Record<string, string[]> = {};
  for (const [token, text] of Object.entries(entries)) {
    result[token] = [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  }
  return result;
}

function isEmptyCriteria(criteria: any): boolean {
  if (!criteria || typeof criteria !== 'object') return true;
  const hasQuotes = Array.isArray(criteria.exampleQuotes) && criteria.exampleQuotes.length > 0;
  const hasSignals = Array.isArray(criteria.keySignals) && criteria.keySignals.length > 0;
  const hasDistinguish = typeof criteria.distinguishesFrom === 'string' && criteria.distinguishesFrom.length > 0;
  const hasPhoneRule = criteria.phoneRule && typeof criteria.phoneRule === 'object';
  return !hasQuotes && !hasSignals && !hasDistinguish && !hasPhoneRule;
}

const execute = process.argv.includes('--execute');
const sql = postgres(dbUrl, { max: 5 });

async function main() {
  const reference = JSON.parse(readFileSync(REFERENCE_PATH, 'utf8'));
  const segmentNode = reference.nodes.find((n: any) => n.id === SEGMENT_NODE_ID);
  const phoneNode = reference.nodes.find((n: any) => n.id === PHONE_NODE_ID);
  if (!segmentNode || !phoneNode) {
    console.error(`Could not find node ${!segmentNode ? SEGMENT_NODE_ID : PHONE_NODE_ID} in the reference file.`);
    await sql.end();
    process.exit(1);
  }

  const signalsByToken = parseStep2Signals(segmentNode.description ?? '');
  const textRows = Object.entries(STEP2_TOKEN_TO_SEGMENT_SLUG)
    .map(([token, segmentSlug]) => {
      const keySignals = signalsByToken[token];
      if (!keySignals || keySignals.length === 0) {
        console.log(`  SKIP ${segmentSlug}: no STEP2 signals parsed for token "${token}".`);
        return null;
      }
      return { segmentSlug, criteria: { keySignals }, summary: `${keySignals.length} key signals — ${keySignals.join(', ')}` };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  const domesticCode = parseDomesticCountryCode(phoneNode.description ?? '');
  const phoneRows = domesticCode
    ? [
        {
          segmentSlug: 'international_buyer',
          criteria: { phoneRule: { type: 'not_country_code' as const, countryCodes: [domesticCode] } },
          summary: `phoneRule: not_country_code [${domesticCode}]`,
        },
      ]
    : (console.log(`  SKIP international_buyer: could not parse the domestic country code from ${PHONE_NODE_ID}.`), []);

  const rows = [...textRows, ...phoneRows];
  console.log(`Parsed criteria for ${rows.length} of 8 real segments (see file header for the deliberately skipped one, tiles_upgrade).`);

  const segmentSlugs = rows.map((r) => r.segmentSlug);
  const segmentMatches = await sql<
    { id: string; slug: string; organizationId: string; classificationCriteria: any }[]
  >`SELECT id, slug, organization_id AS "organizationId", classification_criteria AS "classificationCriteria"
    FROM nurture_segments WHERE slug = ANY(${segmentSlugs})`;

  const toWrite: Array<{ id: string; organizationId: string; segmentSlug: string; criteria: any; summary: string }> = [];
  for (const row of rows) {
    const match = segmentMatches.find((s) => s.slug === row.segmentSlug);
    if (!match) {
      console.log(`  SKIP ${row.segmentSlug}: no matching nurture_segments row found in this DB.`);
      continue;
    }
    if (!isEmptyCriteria(match.classificationCriteria)) {
      console.log(`  SKIP ${row.segmentSlug}: classification_criteria already has content, not overwriting.`);
      continue;
    }
    toWrite.push({ id: match.id, organizationId: match.organizationId, segmentSlug: row.segmentSlug, criteria: row.criteria, summary: row.summary });
  }

  console.log(`${toWrite.length} row(s) would be written.`);

  if (!execute) {
    console.log('Dry-run (pass --execute to write). Summary:');
    for (const row of toWrite) {
      console.log(`  [${row.organizationId}] ${row.segmentSlug}: ${row.summary}`);
    }
    await sql.end();
    return;
  }

  for (const row of toWrite) {
    await sql`
      UPDATE nurture_segments
      SET classification_criteria = ${sql.json(row.criteria)}, updated_at = now()
      WHERE id = ${row.id}
    `;
    console.log(`  Wrote ${row.segmentSlug}.`);
  }
  console.log(`Seeded ${toWrite.length} nurture_segments.classification_criteria value(s) — DRAFT, review before relying on them.`);
  await sql.end();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
