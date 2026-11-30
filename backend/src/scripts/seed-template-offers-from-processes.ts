/**
 * Template offers (§10ak) — converts the org's DoubleTick template-trigger PROCESSES into
 * `template_offers` rows, the new-architecture replacement that doesn't need the goal engine.
 *
 * Source: src/scripts/data/template-offer-processes-reference.json, a read-only snapshot of prod
 * (process_template_triggers → latest published process_definitions) pulled via scripts/ops/sync_db.sh's SSH
 * tunnel. The brief is the processes' goal text copied BYTE-EXACT — it holds real prices and stock
 * figures (e.g. Breccia ₹295 / ₹245, Lasa White ₹455 / ₹450), where a retyping slip would be a real
 * business error. It still contains a few process-era phrases ("set answeredFromVerifiedStock=true",
 * "Process then ends…"); the owner can trim them in the dashboard — they're harmless, the offer
 * block's own framing says what to do.
 *
 * Per template:
 *   - title       = process name
 *   - brief       = each goal's "## <label>" + description, in node order
 *   - products    = the goals' preferredProductIds (catalog external ids or uuids), resolved against
 *                   the TARGET database's products; inactive/deleted/missing ones are skipped
 *   - number      = the trigger's WhatsApp instance if it exists in the target DB, else org-wide
 * Templates whose trigger has no published process are reported and skipped.
 *
 * Idempotent: an existing offer for the same org + template + number is never overwritten.
 *
 * Usage (from backend/):
 *   npm run seed:template-offers              # dry-run, reports what would be written
 *   npm run seed:template-offers -- --execute  # actually writes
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

const REFERENCE_PATH = join(process.cwd(), 'src/scripts/data/template-offer-processes-reference.json');
const execute = process.argv.includes('--execute');

type SnapshotNode = { id: string; label: string | null; description: string; preferredProductIds: string[] };
type SnapshotTemplate = {
  templateName: string;
  whatsappInstanceId: string | null;
  triggerActive: boolean;
  process: { name: string; nodes: SnapshotNode[] } | null;
  preferredProductRefs: string[];
};

export function buildBriefFromNodes(nodes: SnapshotNode[]): string {
  return nodes
    .filter((n) => (n.description || '').trim())
    .map((n) => {
      const label = (n.label || '').trim();
      return label && label.toLowerCase() !== 'new goal'
        ? `## ${label}\n${n.description.trim()}`
        : n.description.trim();
    })
    .join('\n\n');
}

async function main() {
  const snapshot = JSON.parse(readFileSync(REFERENCE_PATH, 'utf8')) as {
    organizationId: string;
    pulledAt: string;
    templates: SnapshotTemplate[];
  };
  const org = snapshot.organizationId;
  const sql = postgres(dbUrl!, { max: 1 });

  console.log(`${execute ? 'EXECUTE' : 'DRY-RUN'} — snapshot pulled ${snapshot.pulledAt}, org ${org}\n`);
  let planned = 0;
  let written = 0;

  try {
    for (const t of snapshot.templates) {
      if (!t.process) {
        console.log(`- ${t.templateName}: SKIP — trigger has no published process on prod`);
        continue;
      }
      const brief = cleanOldEngineText(buildBriefFromNodes(t.process.nodes)).text;
      if (!brief) {
        console.log(`- ${t.templateName}: SKIP — process "${t.process.name}" has no goal text`);
        continue;
      }

      const [instance] = t.whatsappInstanceId
        ? await sql`SELECT id FROM whatsapp_instances WHERE id = ${t.whatsappInstanceId} AND organization_id = ${org}`
        : [];
      const instanceId: string | null = instance?.id ?? null;

      const refs = t.preferredProductRefs || [];
      const products = refs.length
        ? await sql`SELECT id, name FROM products WHERE organization_id = ${org} AND is_active AND deleted_at IS NULL
            AND (external_id = ANY(${refs}) OR id::text = ANY(${refs}))`
        : [];
      const productIds = products.map((p: any) => String(p.id));

      const [existing] = instanceId
        ? await sql`SELECT id FROM template_offers WHERE organization_id = ${org} AND template_name = ${t.templateName} AND whatsapp_instance_id = ${instanceId}`
        : await sql`SELECT id FROM template_offers WHERE organization_id = ${org} AND template_name = ${t.templateName} AND whatsapp_instance_id IS NULL`;

      const summary = `"${t.process.name}" → ${brief.length} chars, ${productIds.length}/${refs.length} product(s)${
        products.length ? ` [${products.map((p: any) => p.name).join('; ')}]` : ''
      }, ${instanceId ? 'this number only' : 'all numbers'}${t.triggerActive ? '' : ', trigger INACTIVE → offer inactive'}`;

      if (existing) {
        console.log(`- ${t.templateName}: EXISTS — left untouched (${summary})`);
        continue;
      }
      planned++;
      console.log(`- ${t.templateName}: ${execute ? 'CREATE' : 'would create'} ${summary}`);
      if (execute) {
        await sql`INSERT INTO template_offers (organization_id, whatsapp_instance_id, template_name, title, brief, product_ids, is_active)
          VALUES (${org}, ${instanceId}, ${t.templateName}, ${t.process.name}, ${brief}, ${sql.json(productIds)}, ${t.triggerActive})`;
        written++;
      }
    }
  } finally {
    await sql.end();
  }
  console.log(`\n${execute ? `Wrote ${written}` : `Would write ${planned}`} offer(s).${execute ? '' : ' Re-run with --execute to apply.'}`);
}

if (require.main === module || process.argv[1]?.includes('seed-template-offers-from-processes')) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
