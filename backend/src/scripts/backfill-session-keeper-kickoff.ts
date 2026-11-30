/**
 * Backfill Session Keeper kickoff for DoubleTick/Messenger open-window leads
 * that have no scheduled follow-up (AI spoke last, customer silent ≥2h).
 *
 * Usage (from backend/):
 *   npx tsx src/scripts/backfill-session-keeper-kickoff.ts --org <uuid>
 *   npx tsx src/scripts/backfill-session-keeper-kickoff.ts --org <uuid> --execute --max 50
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import { FollowupLifecycleService } from '../modules/followups/followup-lifecycle.service.js';
import { sql } from 'drizzle-orm';

async function run() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--execute');
  const orgIdx = args.indexOf('--org');
  const orgId = orgIdx !== -1 ? args[orgIdx + 1] : null;
  const maxIdx = args.indexOf('--max');
  const max = maxIdx !== -1 ? parseInt(args[maxIdx + 1], 10) : 80;

  if (!orgId) {
    console.error('Required: --org <organizationId>');
    process.exit(1);
  }

  console.log('====================================================');
  console.log('  backfill-session-keeper-kickoff');
  console.log(`  Mode: ${dryRun ? 'DRY-RUN' : 'EXECUTE'}`);
  console.log(`  Org:  ${orgId}`);
  console.log(`  Max:  ${max}`);
  console.log('====================================================');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const db = app.get(DatabaseService);
  const lifecycle = app.get(FollowupLifecycleService);

  try {
    const rows = await db.db.execute(sql`
      SELECT
        l.id AS "leadId",
        l.name AS "leadName",
        l.conversation_id AS "conversationId",
        lm.created_at AS "lastMsgAt",
        lm.sender_type AS "lastSender"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN lead_followups f ON f.lead_id = l.id AND f.status = 'scheduled'
      LEFT JOIN LATERAL (
        SELECT sender_type, created_at, metadata
        FROM messages m
        WHERE m.conversation_id = l.conversation_id
          AND NOT m.is_internal
          AND m.deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      ) lm ON true
      LEFT JOIN LATERAL (
        SELECT created_at AS customer_at
        FROM messages m
        WHERE m.conversation_id = l.conversation_id
          AND m.sender_type = 'customer'
          AND m.deleted_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      ) cust ON true
      LEFT JOIN LATERAL (
        SELECT metadata->>'providerInstanceId' AS provider_instance_id
        FROM messages m
        WHERE m.conversation_id = l.conversation_id
          AND m.deleted_at IS NULL
          AND m.metadata->>'providerInstanceId' IS NOT NULL
        ORDER BY m.created_at DESC
        LIMIT 1
      ) lmi ON true
      LEFT JOIN whatsapp_instances wi
        ON wi.provider_instance_id = lmi.provider_instance_id
       AND wi.organization_id = l.organization_id
      WHERE l.organization_id = ${orgId}::uuid
        AND l.deleted_at IS NULL
        AND l.conversation_id IS NOT NULL
        AND f.id IS NULL
        AND lm.sender_type IS DISTINCT FROM 'customer'
        AND cust.customer_at > NOW() - INTERVAL '20 hours'
        AND cust.customer_at < NOW() - INTERVAL '2 hours'
        AND COALESCE(LOWER(s.name), '') NOT LIKE '%won%'
        AND COALESCE(LOWER(s.name), '') NOT LIKE '%lost%'
        AND wi.provider IN ('doubletick', 'messenger')
      ORDER BY cust.customer_at ASC
      LIMIT ${max}
    `);

    const list = rows as unknown as Array<{
      leadId: string;
      leadName: string | null;
      conversationId: string;
      lastMsgAt: string;
      lastSender: string;
    }>;

    console.log(`Candidates: ${list.length}`);

    let scheduled = 0;
    let skipped = 0;
    for (let i = 0; i < list.length; i++) {
      const row = list[i];
      if (dryRun) {
        console.log(
          `[dry] would kickoff ${row.leadId} (${row.leadName}) last=${row.lastSender} @ ${row.lastMsgAt}`,
        );
        scheduled++;
        continue;
      }

      const result = await lifecycle.ensureSessionKeeperKickoff(
        orgId,
        row.leadId,
        row.conversationId,
        { staggerIndex: i },
      );
      if (result.scheduled) {
        scheduled++;
        console.log(`✓ ${row.leadId} scheduled (${result.reason})`);
      } else {
        skipped++;
        console.log(`– ${row.leadId} skip: ${result.reason}`);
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
