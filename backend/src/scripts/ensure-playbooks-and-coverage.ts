/**
 * Ensure every active segment has a playbook, then schedule coverage followups
 * for open leads missing a scheduled FU (skips won/lost/blocked).
 *
 * Usage (from backend/, with DATABASE_URL pointing at target):
 *   npx tsx src/scripts/ensure-playbooks-and-coverage.ts --org <uuid>
 *   npx tsx src/scripts/ensure-playbooks-and-coverage.ts --org <uuid> --execute --max 100
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import { NurturePlaybookService } from '../modules/nurture/services/nurture-playbook.service.js';
import { FollowupLifecycleService } from '../modules/followups/followup-lifecycle.service.js';
import { sql } from 'drizzle-orm';

async function run() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--execute');
  const orgIdx = args.indexOf('--org');
  const orgId = orgIdx !== -1 ? args[orgIdx + 1] : null;
  const maxIdx = args.indexOf('--max');
  const max = maxIdx !== -1 ? parseInt(args[maxIdx + 1], 10) : 100;

  if (!orgId) {
    console.error('Required: --org <organizationId>');
    process.exit(1);
  }

  console.log('====================================================');
  console.log('  ensure-playbooks-and-coverage');
  console.log(`  Mode: ${dryRun ? 'DRY-RUN' : 'EXECUTE'}`);
  console.log(`  Org:  ${orgId}`);
  console.log(`  Max:  ${max}`);
  console.log('====================================================');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const db = app.get(DatabaseService);
  const playbooks = app.get(NurturePlaybookService);
  const lifecycle = app.get(FollowupLifecycleService);

  try {
    if (dryRun) {
      const missing = await db.db.execute(sql`
        SELECT s.slug, s.label
        FROM nurture_segments s
        LEFT JOIN nurture_playbooks p
          ON p.segment_id = s.id AND p.organization_id = s.organization_id
        WHERE s.organization_id = ${orgId}::uuid
          AND s.is_active = true
          AND p.id IS NULL
        ORDER BY s.label
      `);
      console.log('Segments missing playbooks:', missing);
    } else {
      const result = await playbooks.ensurePlaybooksForAllSegments(orgId);
      console.log('Playbooks created:', result.created);
      console.log('Playbooks skipped:', result.skipped.length);
    }

    const rows = await db.db.execute(sql`
      SELECT
        l.id AS "leadId",
        l.name AS "leadName",
        l.conversation_id AS "conversationId"
      FROM leads l
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN lead_followups f ON f.lead_id = l.id AND f.status = 'scheduled'
      LEFT JOIN conversations c ON c.id = l.conversation_id
      WHERE l.organization_id = ${orgId}::uuid
        AND l.deleted_at IS NULL
        AND l.conversation_id IS NOT NULL
        AND f.id IS NULL
        AND c.blocked_at IS NULL
        AND COALESCE(LOWER(s.name), '') NOT LIKE '%won%'
        AND COALESCE(LOWER(s.name), '') NOT LIKE '%lost%'
      ORDER BY l.updated_at DESC NULLS LAST
      LIMIT ${max}
    `);

    const list = rows as unknown as Array<{
      leadId: string;
      leadName: string | null;
      conversationId: string;
    }>;
    console.log(`Coverage candidates: ${list.length}`);

    let scheduled = 0;
    let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      if (dryRun) {
        console.log(`[dry] would cover ${row.leadId} (${row.leadName})`);
        scheduled++;
        continue;
      }
      const result = await lifecycle.ensureLeadHasFollowup(
        orgId,
        row.leadId,
        row.conversationId,
        { staggerIndex: i },
      );
      if (result.scheduled) {
        scheduled++;
        console.log(`✓ ${row.leadId} ${result.reason}`);
      } else {
        skipped++;
        console.log(`– ${row.leadId} ${result.reason}`);
      }
    }

    console.log('----------------------------------------------------');
    console.log(`Done. scheduled=${scheduled} skipped=${skipped}`);
  } finally {
    await app.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
