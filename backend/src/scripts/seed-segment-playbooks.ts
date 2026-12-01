/**
 * AI orchestration redesign, Phase 5b (see ai-orchestration-redesign/02-plan.md §5b at repo root).
 *
 * ⚠️ DRAFT DATA — grounded in real production content, but NOT reviewed/approved by the business
 * owner as segment_playbooks rows yet. ⚠️
 *
 * Unlike the Phase 3 exit-criteria drafts (which were guessed from stage NAMES), this data is
 * extracted PROGRAMMATICALLY, byte-exact, from a real production process definition — see
 * src/scripts/data/ankit-singhal-process-reference.json, a read-only snapshot of the live
 * "Ankit Singhal" process (org e062021f-560c-4bf0-84c8-b45d1fb07cba) pulled via scripts/ops/sync_db.sh's SSH
 * tunnel on 2026-09-19. Deliberately NOT manually retyped — this node's descriptions contain
 * business-critical content (e.g. the international node's per-quality/per-size Galaxy granite
 * pricing table) where a transcription slip would be a real business error, not just a cosmetic one.
 *
 * Maps each of the process's 8 segment-qualification nodes to the matching row already in
 * `nurture_segments` for this org (which — encouragingly — already has well-written, matching
 * descriptions for exactly these 8 segments: home_buyer, builder_project, reseller_dealer,
 * architect_designer, marble_fitter, tiles_upgrade, indian_exporter, international_buyer). Found,
 * but NOT touched by this script: 5 other `nurture_segments` rows for this org (slugs "suplier",
 * "exporter-hai", "dukandaar-hai", "personal-use", "builder-hai" — note the typo and inconsistent
 * casing) that look like a second, messier duplicate batch — flagged in
 * ai-orchestration-redesign/03-task-tracker.md, not cleaned up here (that's a data-hygiene decision
 * for the owner, out of scope for this script).
 *
 * `requiredFields` is mechanically derived from each node's `extractionSchema.properties` (JSON
 * Schema `enum` => type 'enum' with `enumValues`; otherwise the JSON Schema `type` is mapped
 * directly). `toneGuidance` is each node's `description` field verbatim.
 *
 * `handoffContactName`/`handoffContactPhone` are ALWAYS left null (§10p correction, 2026-09-24) —
 * this script used to regex-extract a `wa.me/91...` link out of two node descriptions and store it
 * as a static handoff contact. The owner corrected that: the platform never hardcodes a specific
 * agent's phone number — handoff goes through the real, already-built escalation pool
 * (`EscalationRoutingService.pickNextEscalationAgent`), which dynamically assigns whichever pool
 * agent is actually available. A static number here would go stale the moment pool membership
 * changes and bypasses load balancing. See `extractHandoff`'s own comment for the full reasoning.
 *
 * Idempotent: only inserts a row when the org+segment combination doesn't already have one.
 *
 * Usage:
 *   npm run seed:segment-playbooks              # dry-run, reports what would be written
 *   npm run seed:segment-playbooks -- --execute  # actually writes
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanOldEngineText } from './utils/old-engine-text.util.js';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

// Matches the convention other scripts in this folder use (e.g. backfill-transcriptions.ts) — run
// via `npm run ...`, which executes from the `backend/` package root.
const REFERENCE_PATH = join(process.cwd(), 'src/scripts/data/ankit-singhal-process-reference.json');

type RequiredField = {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'array';
  enumValues?: string[];
  description?: string;
};

// node.id -> nurture_segments.slug for this org (see file header for the mapping rationale).
const NODE_ID_TO_SEGMENT_SLUG: Record<string, string> = {
  node_ib1q5hm4l: 'home_buyer',
  node_f9gnrph72: 'builder_project',
  node_0ntibprmd: 'reseller_dealer',
  node_q99x238l7: 'architect_designer',
  node_d1f7jdob0: 'marble_fitter',
  node_6uqt7gzrh: 'tiles_upgrade',
  node_7mdxgnbjd: 'indian_exporter',
  node_fc3vrw0oy: 'international_buyer',
};

function humanizeKey(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
}

function extractRequiredFields(extractionSchema: any): RequiredField[] {
  const props = extractionSchema?.properties ?? {};
  return Object.entries(props).map(([key, def]: [string, any]) => {
    const isArrayOfEnum = def.type === 'array' && def.items?.enum;
    const enumValues: string[] | undefined = def.enum ?? (isArrayOfEnum ? def.items.enum : undefined);
    const type: RequiredField['type'] = enumValues
      ? 'enum'
      : def.type === 'integer'
        ? 'number'
        : (def.type ?? 'string');
    return {
      key,
      label: humanizeKey(key),
      type,
      ...(enumValues ? { enumValues } : {}),
      ...(def.description ? { description: def.description } : {}),
    };
  });
}

/**
 * §10p CORRECTION (2026-09-24): this function used to regex-extract a `wa.me/91...` link out of
 * the node description and store it as a static per-segment handoff contact. The owner corrected
 * that directly: the platform never hardcodes a specific agent's phone number anywhere — handoff
 * goes through the real, already-built escalation pool (`EscalationRoutingService.
 * pickNextEscalationAgent`, round-robin/least-loaded/random across whichever users are flagged
 * `is_default_escalation_agent`), which assigns conversation OWNERSHIP to whichever agent is
 * actually available, not a name baked into content. A static number in `segment_playbooks` (or in
 * the live `ai_behavior_rules` — see §10p) would go stale the moment the pool's membership changes,
 * and bypasses load balancing entirely. Kept as a function (not deleted outright) so the reasoning
 * stays attached to the one place a future reader would look for "why is this always null."
 */
function extractHandoff(_description: string): { name: string | null; phone: string | null } {
  return { name: null, phone: null };
}

const execute = process.argv.includes('--execute');
const sql = postgres(dbUrl, { max: 5 });

async function main() {
  const reference = JSON.parse(readFileSync(REFERENCE_PATH, 'utf8'));
  const nodes: any[] = reference.nodes;

  const rows = Object.entries(NODE_ID_TO_SEGMENT_SLUG)
    .map(([nodeId, segmentSlug]) => {
      const node = nodes.find((n) => n.id === nodeId);
      if (!node) return null;
      const { name, phone } = extractHandoff(node.description ?? '');
      return {
        segmentSlug,
        nodeName: node.name,
        requiredFields: extractRequiredFields(node.extractionSchema),
        toneGuidance: cleanOldEngineText(node.description ?? '').text,
        handoffContactPhone: phone,
        handoffContactName: name,
      };
    })
    .filter((r): r is NonNullable<typeof r> => r !== null);

  console.log(`Prepared ${rows.length} segment playbook row(s) from the reference process.`);

  // Match against real nurture_segments rows + find which (org, segment) already has a playbook.
  const segmentSlugs = rows.map((r) => r.segmentSlug);
  const segmentMatches = await sql<
    { id: string; slug: string; organizationId: string }[]
  >`SELECT id, slug, organization_id AS "organizationId" FROM nurture_segments WHERE slug = ANY(${segmentSlugs})`;

  const existing = await sql<{ segmentId: string; organizationId: string }[]>`
    SELECT segment_id AS "segmentId", organization_id AS "organizationId" FROM segment_playbooks
  `;
  const existingKey = new Set(existing.map((e) => `${e.organizationId}:${e.segmentId}`));

  const toWrite: Array<(typeof rows)[number] & { segmentId: string; organizationId: string }> = [];
  for (const row of rows) {
    const match = segmentMatches.find((s) => s.slug === row.segmentSlug);
    if (!match) {
      console.log(`  SKIP ${row.segmentSlug}: no matching nurture_segments row found in this DB.`);
      continue;
    }
    if (existingKey.has(`${match.organizationId}:${match.id}`)) {
      console.log(`  SKIP ${row.segmentSlug}: segment_playbooks row already exists, not overwriting.`);
      continue;
    }
    toWrite.push({ ...row, segmentId: match.id, organizationId: match.organizationId });
  }

  console.log(`${toWrite.length} row(s) would be written.`);

  if (!execute) {
    console.log('Dry-run (pass --execute to write). Summary:');
    for (const row of toWrite) {
      console.log(
        `  [${row.organizationId}] ${row.segmentSlug} (from node "${row.nodeName}"): ` +
          `${row.requiredFields.length} fields, handoff=${row.handoffContactName ?? 'none'}${row.handoffContactPhone ? ` (${row.handoffContactPhone})` : ''}, ` +
          `tone guidance ${row.toneGuidance.length} chars`,
      );
    }
    await sql.end();
    return;
  }

  for (const row of toWrite) {
    await sql`
      INSERT INTO segment_playbooks
        (organization_id, segment_id, required_fields, tone_guidance, handoff_contact_name, handoff_contact_phone)
      VALUES
        (${row.organizationId}, ${row.segmentId}, ${sql.json(row.requiredFields)}, ${row.toneGuidance}, ${row.handoffContactName}, ${row.handoffContactPhone})
    `;
    console.log(`  Wrote ${row.segmentSlug}.`);
  }
  console.log(`Seeded ${toWrite.length} segment_playbooks row(s) — DRAFT, review before relying on them.`);
  await sql.end();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
