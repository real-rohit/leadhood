/**
 * Migrate historical 5-FU auto-Lost leads → Future / nurture later.
 *
 * Skips leads that already have a successor Deal #N (customer replied after Lost)
 * or another open deal on the same conversation.
 *
 * Usage (from backend/):
 *   npx tsx src/scripts/migrate-auto-lost-to-future.ts
 *   npx tsx src/scripts/migrate-auto-lost-to-future.ts --org <uuid>
 *   npx tsx src/scripts/migrate-auto-lost-to-future.ts --execute --max 500
 */
import 'dotenv/config';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';

const AUTO_LOST_MSG =
  '🚨 Lead marked as LOST due to exceeding 5 automated follow-ups with no response.';
const AUTO_PARK_MSG =
  '📌 Lead moved to Future / nurture later after exceeding automated follow-ups with no response (not a hard Lost).';

async function run() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--execute');
  const orgIdx = args.indexOf('--org');
  const organizationId = orgIdx !== -1 ? args[orgIdx + 1] : undefined;
  const maxIdx = args.indexOf('--max');
  const limit = maxIdx !== -1 ? parseInt(args[maxIdx + 1], 10) : 500;

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) {
    console.error('DATABASE_URL is not defined.');
    process.exit(1);
  }

  console.log('====================================================');
  console.log('  migrate-auto-lost-to-future');
  console.log(
    `  Mode: ${dryRun ? 'DRY-RUN (pass --execute to apply)' : 'EXECUTE'}`,
  );
  console.log(`  Org:  ${organizationId || '(all)'}`);
  console.log(`  Max:  ${limit}`);
  console.log('====================================================');

  const client = postgres(dbUrl, { max: 1 });
  const db = drizzle(client);

  try {
    const matched = await db.execute(sql`
      SELECT DISTINCT ON (l.id)
        l.id AS "leadId",
        l.organization_id AS "organizationId",
        l.conversation_id AS "conversationId",
        l.name AS "leadName",
        l.ai_memory AS "aiMemory"
      FROM leads l
      JOIN lead_stages s ON s.id = l.stage_id
      JOIN messages m ON m.conversation_id = l.conversation_id
      WHERE l.deleted_at IS NULL
        AND l.is_open = false
        AND (s.kind = 'lost' OR LOWER(s.name) LIKE '%lost%')
        AND m.sender_type = 'system'
        AND m.is_internal = true
        AND m.content = ${AUTO_LOST_MSG}
        ${
          organizationId
            ? sql`AND l.organization_id = ${organizationId}`
            : sql``
        }
      ORDER BY l.id, m.created_at DESC
      LIMIT ${limit}
    `);

    const list = matched as any[];
    let migrated = 0;
    let skippedSuccessor = 0;
    let skippedNoFutureStage = 0;
    let errors = 0;

    console.log(`Matched ${list.length} auto-lost (5-FU) leads.`);

    for (const row of list) {
      try {
        const [successor] = (await db.execute(sql`
          SELECT id FROM leads
          WHERE organization_id = ${row.organizationId}
            AND previous_lead_id = ${row.leadId}
            AND deleted_at IS NULL
          LIMIT 1
        `)) as any[];

        if (successor) {
          skippedSuccessor++;
          console.log(
            `  skip ${row.leadId}: successor deal ${successor.id}`,
          );
          continue;
        }

        if (row.conversationId) {
          const [openOnConv] = (await db.execute(sql`
            SELECT id FROM leads
            WHERE organization_id = ${row.organizationId}
              AND conversation_id = ${row.conversationId}
              AND is_open = true
              AND deleted_at IS NULL
              AND id <> ${row.leadId}
            LIMIT 1
          `)) as any[];
          if (openOnConv) {
            skippedSuccessor++;
            console.log(
              `  skip ${row.leadId}: open deal ${openOnConv.id} on conversation`,
            );
            continue;
          }
        }

        let [futureStage] = (await db.execute(sql`
          SELECT id FROM lead_stages
          WHERE organization_id = ${row.organizationId}
            AND kind = 'future'
          LIMIT 1
        `)) as any[];

        if (!futureStage) {
          [futureStage] = (await db.execute(sql`
            SELECT id FROM lead_stages
            WHERE organization_id = ${row.organizationId}
              AND (
                LOWER(name) LIKE '%future%'
                OR LOWER(name) LIKE '%nurture%'
              )
            LIMIT 1
          `)) as any[];
          if (futureStage) {
            await db.execute(sql`
              UPDATE lead_stages
              SET kind = 'future', updated_at = NOW()
              WHERE id = ${futureStage.id}
            `);
          }
        }

        if (!futureStage) {
          const [created] = (await db.execute(sql`
            INSERT INTO lead_stages (organization_id, name, color, "order", kind)
            VALUES (
              ${row.organizationId},
              'Future',
              '#6366F1',
              COALESCE(
                (SELECT MAX("order") FROM lead_stages WHERE organization_id = ${row.organizationId}),
                0
              ) + 10,
              'future'
            )
            RETURNING id
          `)) as any[];
          futureStage = created;
          console.log(
            `  created Future stage ${created?.id} for org ${row.organizationId}`,
          );
        }

        if (!futureStage) {
          skippedNoFutureStage++;
          console.log(
            `  skip ${row.leadId}: could not create Future stage for org ${row.organizationId}`,
          );
          continue;
        }

        if (dryRun) {
          console.log(
            `  [dry-run] would migrate ${row.leadName} (${row.leadId}) → Future ${futureStage.id}`,
          );
          migrated++;
          continue;
        }

        const prevMemory =
          typeof row.aiMemory === 'object' && row.aiMemory
            ? row.aiMemory
            : {};
        const dueAt = new Date();
        dueAt.setMonth(dueAt.getMonth() + 1);
        const nowIso = new Date().toISOString();

        await db.execute(sql`
          UPDATE lead_followups
          SET status = 'cancelled', updated_at = NOW()
          WHERE lead_id = ${row.leadId}
            AND organization_id = ${row.organizationId}
            AND status = 'scheduled'
        `);

        await db.execute(sql`
          UPDATE leads
          SET
            stage_id = ${futureStage.id},
            is_open = true,
            updated_at = NOW(),
            ai_memory = ${JSON.stringify({
              ...prevMemory,
              followup_count: 0,
              autoParkedNoResponseAt: nowIso,
              autoParkReason: 'NO_RESPONSE_FOLLOWUP_CAP',
              migratedFromAutoLost: true,
            })}::jsonb
          WHERE id = ${row.leadId}
        `);

        await db.execute(sql`
          UPDATE lead_states
          SET
            runtime_context = COALESCE(runtime_context, '{}'::jsonb)
              || ${JSON.stringify({
                salesMode: 'nurturing',
                parkedForLater: true,
                parkedAt: nowIso,
                parkedUntil: dueAt.toISOString(),
                nurtureParkReason: 'NO_RESPONSE_FOLLOWUP_CAP',
              })}::jsonb,
            updated_at = NOW()
          WHERE lead_id = ${row.leadId}
        `);

        if (row.conversationId) {
          await db.execute(sql`
            INSERT INTO messages (
              organization_id, conversation_id, sender_type, content,
              is_internal, metadata
            ) VALUES (
              ${row.organizationId},
              ${row.conversationId},
              'system',
              ${AUTO_PARK_MSG},
              true,
              ${JSON.stringify({
                sentBy: 'system',
                reason: 'MIGRATE_AUTO_LOST_TO_FUTURE',
              })}::jsonb
            )
          `);

          await db.execute(sql`
            UPDATE conversations
            SET active_lead_id = ${row.leadId}, updated_at = NOW()
            WHERE id = ${row.conversationId}
          `);
        }

        await db.execute(sql`
          INSERT INTO lead_activities (
            organization_id, lead_id, type, description, metadata
          ) VALUES (
            ${row.organizationId},
            ${row.leadId},
            'stage_change',
            'Migrated from auto-Lost (5-FU silence) to Future / nurture later',
            ${JSON.stringify({
              reason: 'MIGRATE_AUTO_LOST_TO_FUTURE',
              stageId: futureStage.id,
            })}::jsonb
          )
        `);

        await db.execute(sql`
          INSERT INTO lead_followups (
            organization_id, lead_id, conversation_id, type, status,
            subject, ai_rationale, due_at
          ) VALUES (
            ${row.organizationId},
            ${row.leadId},
            ${row.conversationId || null},
            'rule_triggered',
            'scheduled',
            'Future Nurture Followup',
            'Migrated from auto-Lost after follow-up cap with no reply',
            ${dueAt.toISOString()}
          )
        `);

        migrated++;
        console.log(`  migrated ${row.leadName} (${row.leadId})`);
      } catch (err: any) {
        errors++;
        console.error(`  error ${row.leadId}: ${err?.message || err}`);
      }
    }

    console.log('');
    console.log('Result:');
    console.log(`  matched:              ${list.length}`);
    console.log(`  migrated:             ${migrated}`);
    console.log(`  skipped (successor):  ${skippedSuccessor}`);
    console.log(`  skipped (no Future):  ${skippedNoFutureStage}`);
    console.log(`  errors:               ${errors}`);
    if (dryRun) {
      console.log('');
      console.log('Dry-run only. Re-run with --execute to apply.');
    } else {
      console.log('');
      console.log('✅ Migration complete.');
    }
  } finally {
    await client.end();
  }
}

run().catch((err) => {
  console.error('❌ Migration failed:', err?.message || err);
  process.exit(1);
});
