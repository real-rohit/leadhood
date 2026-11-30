import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { FollowupsService } from '../modules/followups/followups.service.js';
import { FollowupMessageGeneratorService } from '../modules/followups/followup-message-generator.service.js';
import { DatabaseService } from '../core/database/database.service.js';
import { sql, eq } from 'drizzle-orm';
import { randomInt } from 'crypto';
import { resolveInstanceAiMode } from '../shared/utils/instance-ai-mode.util.js';
import { whatsappInstances } from '../core/database/schema/whatsapp.js';

async function run() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--execute');

  // Parse flags
  let maxPerRun = 40;
  let spreadHours = 24;
  let dailyCap = 80;

  const maxArgIndex = args.indexOf('--max-per-run');
  if (maxArgIndex !== -1 && args[maxArgIndex + 1]) {
    maxPerRun = parseInt(args[maxArgIndex + 1], 10);
  }

  const spreadArgIndex = args.indexOf('--spread-hours');
  if (spreadArgIndex !== -1 && args[spreadArgIndex + 1]) {
    spreadHours = parseInt(args[spreadArgIndex + 1], 10);
  }

  const dailyCapArgIndex = args.indexOf('--daily-cap');
  if (dailyCapArgIndex !== -1 && args[dailyCapArgIndex + 1]) {
    dailyCap = parseInt(args[dailyCapArgIndex + 1], 10);
  }

  console.log('====================================================');
  console.log('  schedule-next-for-stuck CLI backfill command');
  console.log('====================================================');
  console.log(
    `Mode:          ${dryRun ? 'DRY-RUN (logs only)' : 'EXECUTE (live database updates)'}`,
  );
  console.log(`Max Per Run:   ${maxPerRun}`);
  console.log(`Spread Hours:  ${spreadHours}h`);
  console.log(`Daily Cap:     ${dailyCap}`);
  console.log('----------------------------------------------------');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const db = app.get(DatabaseService);
  const followupsService = app.get(FollowupsService);
  const messageGenerator = app.get(FollowupMessageGeneratorService);

  try {
    // 1. Get count of follow-ups scheduled today to check daily cap
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const [scheduledTodayRow] = await db.db.execute(sql`
      SELECT COUNT(*)::int as cnt
      FROM lead_followups
      WHERE type = 'ai_initiated'
        AND created_at >= ${todayStart.toISOString()}
    `);
    const scheduledToday = (scheduledTodayRow as any)?.cnt || 0;
    console.log(`Follow-ups scheduled today: ${scheduledToday} / ${dailyCap}`);

    if (scheduledToday >= dailyCap) {
      console.log(
        `❌ Daily cap of ${dailyCap} already reached/exceeded. Skipping batch to protect WhatsApp quality.`,
      );
      await app.close();
      return;
    }

    const remainingCap = dailyCap - scheduledToday;
    const batchLimit = Math.min(maxPerRun, remainingCap);
    console.log(`Batch execution limit: ${batchLimit}`);

    // 2. Query stuck leads
    const stuckLeads = await db.db.execute(sql`
      SELECT l.id AS "leadId", l.conversation_id AS "conversationId", l.name AS "leadName",
             l.organization_id AS "organizationId",
             COALESCE(mc.cnt, 0) AS "customerMsgCount",
             COALESCE((l.ai_memory->>'followup_count')::int, 0) AS "followupCount",
             lm.created_at AS "lastMessageAt",
             lm.metadata AS "lastMessageMetadata"
      FROM leads l
      JOIN conversations c ON c.id = l.conversation_id
      LEFT JOIN lead_stages s ON s.id = l.stage_id
      LEFT JOIN lead_followups f ON f.lead_id = l.id AND f.status = 'scheduled'
      LEFT JOIN LATERAL (
        SELECT sender_type, created_at, metadata FROM messages m
        WHERE m.conversation_id = l.conversation_id AND NOT m.is_internal AND m.deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1
      ) lm ON true
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS cnt FROM messages m
        WHERE m.conversation_id = l.conversation_id AND m.sender_type = 'customer' AND NOT m.is_internal AND m.deleted_at IS NULL
      ) mc ON true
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
      LEFT JOIN LATERAL (
        SELECT ai_mode FROM whatsapp_instances
        WHERE organization_id = l.organization_id
        LIMIT 1
      ) fallback_wi ON true
      WHERE l.deleted_at IS NULL
        AND c.ai_status = 'active'
        AND c.escalated_at IS NULL
        AND (s.name IS NULL OR LOWER(s.name) NOT IN ('won','lost'))
        AND f.id IS NULL
        AND (lm.sender_type IS NULL OR lm.sender_type != 'customer')
        -- Silent for 48h
        AND COALESCE(lm.created_at, l.created_at) < NOW() - INTERVAL '48 hours'
        -- Stuck leads: consecutive followup count < 5
        AND COALESCE((l.ai_memory->>'followup_count')::int, 0) < 5
        AND COALESCE(wi.ai_mode, fallback_wi.ai_mode, 'active') NOT IN ('passive', 'disabled')
      ORDER BY l.created_at ASC
    `);

    const leadsList = stuckLeads as any[];

    // Resolve instance AI mode and skip passive/disabled instances
    const leadsToProcess: any[] = [];
    for (const lead of leadsList) {
      if (leadsToProcess.length >= batchLimit) break;

      const lastMsgMetadata = lead.lastMessageMetadata;
      const providerInstanceId = lastMsgMetadata?.providerInstanceId;
      let instanceAiMode = 'active';
      if (providerInstanceId) {
        instanceAiMode = await resolveInstanceAiMode(db, providerInstanceId);
      } else {
        const [fallbackInst] = await db.db
          .select({
            aiMode: whatsappInstances.aiMode,
          })
          .from(whatsappInstances)
          .where(eq(whatsappInstances.organizationId, lead.organizationId))
          .limit(1);
        if (fallbackInst) {
          instanceAiMode = fallbackInst.aiMode;
        }
      }
      if (instanceAiMode === 'disabled' || instanceAiMode === 'passive') {
        console.log(`Skipping lead ${lead.leadName} (${lead.leadId}) on passive/disabled instance.`);
        continue;
      }
      leadsToProcess.push(lead);
    }

    console.log(`Found ${leadsList.length} stuck leads in total (filtered to ${leadsToProcess.length} non-passive/enabled for this batch).`);

    if (leadsToProcess.length === 0) {
      console.log('No stuck leads to process in this run. System is healthy!');
      await app.close();
      return;
    }

    console.log(
      `Processing first ${leadsToProcess.length} leads in this run...`,
    );

    // 3. Compute spread and plan times
    const intervalMs = (spreadHours * 60 * 60 * 1000) / leadsToProcess.length;
    const plan: Array<{
      leadName: string;
      leadId: string;
      dueAt: Date;
      delayMinutes: number;
    }> = [];

    for (let i = 0; i < leadsToProcess.length; i++) {
      const lead = leadsToProcess[i];
      // Base spread due time + random jitter within ± min(intervalMs / 2, 15 minutes)
      const baseDelay = i * intervalMs;
      const maxJitter = Math.floor(Math.min(intervalMs / 2, 15 * 60 * 1000));
      const jitter = randomInt(-maxJitter, maxJitter + 1);

      const dueAt = new Date(Date.now() + baseDelay + jitter);
      const delayMinutes = Math.round(
        (dueAt.getTime() - Date.now()) / (60 * 1000),
      );

      plan.push({
        leadName: lead.leadName,
        leadId: lead.leadId,
        dueAt,
        delayMinutes,
      });
    }

    // Print planned schedule / histogram
    console.log('\n--- Planned Schedule Histogram ---');
    plan.forEach((item, index) => {
      console.log(
        `[Lead ${index + 1}] ${item.leadName.padEnd(20)} -> Due in ${item.delayMinutes} min (${item.dueAt.toISOString()})`,
      );
    });
    console.log('----------------------------------\n');

    if (dryRun) {
      console.log(
        'Dry-run completed. No updates were made to the database. Use --execute to run live.',
      );
    } else {
      console.log('Executing live database inserts and BullMQ scheduling...');
      for (let i = 0; i < leadsToProcess.length; i++) {
        const lead = leadsToProcess[i];
        const item = plan[i];

        try {
          const plannedMessage = await messageGenerator.generatePlannedMessage(
            lead.organizationId,
            lead.leadId,
            lead.conversationId,
          );

          await followupsService.createAiInitiatedFollowup({
            organizationId: lead.organizationId,
            leadId: lead.leadId,
            conversationId: lead.conversationId,
            subject: `Automated followup #${Number(lead.followupCount) + 1} (stuck repair)`,
            aiRationale: `Stuck lead recovery. Previous count: ${lead.followupCount}.`,
            dueAt: item.dueAt,
            plannedMessage,
          });
          console.log(`✅ Scheduled for ${lead.leadName} (${lead.leadId})`);
        } catch (err: any) {
          console.error(
            `❌ Failed to schedule for ${lead.leadName}: ${err.message}`,
          );
        }
      }
      console.log('Live execution finished.');
    }
  } catch (error: any) {
    console.error('Error during CLI run:', error);
  } finally {
    await app.close();
  }
}

run().catch((err) => {
  console.error('CLI crashed:', err);
  process.exit(1);
});
