import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module.js';
import { DatabaseService } from '../core/database/database.service.js';
import {
  FollowupMessageGeneratorService,
  isGenericPlannedMessage,
} from '../modules/followups/followup-message-generator.service.js';
import { leadFollowups } from '../core/database/schema/leads.js';
import { eq, sql } from 'drizzle-orm';

async function run() {
  const args = process.argv.slice(2);
  const dryRun = !args.includes('--execute');

  let maxPerRun = 50;
  const maxArgIndex = args.indexOf('--max-per-run');
  if (maxArgIndex !== -1 && args[maxArgIndex + 1]) {
    maxPerRun = parseInt(args[maxArgIndex + 1], 10);
  }

  console.log('====================================================');
  console.log('  Regenerate generic planned follow-up messages');
  console.log('====================================================');
  console.log(`Mode:        ${dryRun ? 'DRY-RUN' : 'EXECUTE'}`);
  console.log(`Max per run: ${maxPerRun}`);
  console.log('----------------------------------------------------');

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const db = app.get(DatabaseService);
  const generator = app.get(FollowupMessageGeneratorService);

  try {
    const rows = await db.db.execute(sql`
      SELECT f.id, f.organization_id AS "organizationId", f.lead_id AS "leadId",
             f.conversation_id AS "conversationId", f.subject, f.planned_message AS "plannedMessage"
      FROM lead_followups f
      WHERE f.status = 'scheduled'
        AND f.conversation_id IS NOT NULL
        AND (
          f.planned_message IS NULL
          OR f.planned_message = ${'Hi! Just checking in — did you have any questions I can help with? 😊'}
          OR f.subject ILIKE '%stuck repair%'
          OR f.subject = 'Safety net: status check'
        )
      ORDER BY f.due_at ASC
      LIMIT ${maxPerRun}
    `);

    const followups = rows as any[];
    console.log(
      `Found ${followups.length} scheduled follow-ups with generic/missing messages.`,
    );

    if (followups.length === 0) {
      console.log('Nothing to regenerate.');
      await app.close();
      return;
    }

    for (const followup of followups) {
      const nextMessage = await generator.generatePlannedMessage(
        followup.organizationId,
        followup.leadId,
        followup.conversationId,
      );

      if (isGenericPlannedMessage(nextMessage)) {
        console.log(
          `⚠️  ${followup.id} still generic after AI — keeping as-is`,
        );
        continue;
      }

      if (dryRun) {
        console.log(`[dry-run] ${followup.subject}`);
        console.log(`  -> ${nextMessage}`);
        continue;
      }

      await db.db
        .update(leadFollowups)
        .set({ plannedMessage: nextMessage })
        .where(eq(leadFollowups.id, followup.id));

      console.log(`✅ Updated ${followup.subject}`);
      console.log(`   ${nextMessage}`);
    }

    if (dryRun) {
      console.log(
        '\nDry-run complete. Re-run with --execute to update the database.',
      );
    } else {
      console.log('\nLive regeneration finished.');
    }
  } catch (error: any) {
    console.error('Error during regeneration:', error);
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}

run().catch((err) => {
  console.error('CLI crashed:', err);
  process.exit(1);
});
