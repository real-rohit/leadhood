import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module.js';
import { DatabaseService } from '../src/core/database/database.service.js';
import { SocialWhatsAppMergeService } from '../src/modules/leads/services/social-whatsapp-merge.service.js';
import {
  conversations,
  messages,
} from '../src/core/database/schema/conversations.js';
import { leads, leadActivities } from '../src/core/database/schema/leads.js';
import { and, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { isPlatformSenderId } from '../src/modules/leads/utils/phone.util.js';
import { isPlaceholderLeadName } from '../src/modules/leads/utils/lead-name.util.js';

/**
 * 1. Fold live post-merge PSID ghosts onto the parked WhatsApp successor.
 * 2. Archive Axon-only PSID threads that never got a real phone (no merge alias).
 */
async function run() {
  const args = process.argv.slice(2);
  const isDryRun = args.includes('--dry-run');
  const orgArg = args.find((a) => a.startsWith('--org-id='));
  const orgId = orgArg ? orgArg.split('=')[1] : null;

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  const dbService = app.get(DatabaseService);
  const merge = app.get(SocialWhatsAppMergeService);

  console.log(`Collapse PSID ghosts: dryRun=${isDryRun} org=${orgId || 'all'}`);

  const ghostConditions = [
    isNull(conversations.deletedAt),
    sql`length(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g')) >= 14`,
  ];
  if (orgId) ghostConditions.push(eq(conversations.organizationId, orgId));

  const livePsidRows = await dbService.db
    .select({
      id: conversations.id,
      organizationId: conversations.organizationId,
      customerPhone: conversations.customerPhone,
      activeLeadId: conversations.activeLeadId,
    })
    .from(conversations)
    .where(and(...ghostConditions));

  const relinkable: Array<{
    organizationId: string;
    psid: string;
    survivingId: string;
    ghostId: string;
  }> = [];
  const orphanIds: Array<{
    organizationId: string;
    conversationId: string;
    leadId: string | null;
    psid: string;
  }> = [];

  for (const row of livePsidRows) {
    if (!isPlatformSenderId(row.customerPhone)) continue;

    const [alias] = await dbService.db
      .select({
        mergedIntoConversationId: conversations.mergedIntoConversationId,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, row.organizationId),
          eq(conversations.customerPhone, row.customerPhone),
          isNotNull(conversations.deletedAt),
          isNotNull(conversations.mergedIntoConversationId),
          ne(conversations.id, row.id),
        ),
      )
      .limit(1);

    if (alias?.mergedIntoConversationId) {
      relinkable.push({
        organizationId: row.organizationId,
        psid: row.customerPhone,
        survivingId: alias.mergedIntoConversationId,
        ghostId: row.id,
      });
      continue;
    }

    const [lead] = row.activeLeadId
      ? await dbService.db
          .select({
            id: leads.id,
            name: leads.name,
            phone: leads.phone,
          })
          .from(leads)
          .where(eq(leads.id, row.activeLeadId))
          .limit(1)
      : [null];
    if (lead?.phone && String(lead.phone).replace(/\D/g, '').length >= 10) {
      continue;
    }
    if (lead?.name && !isPlaceholderLeadName(lead.name)) continue;

    const [firstMsg] = await dbService.db
      .select({ metadata: messages.metadata, senderType: messages.senderType })
      .from(messages)
      .where(
        and(eq(messages.conversationId, row.id), isNull(messages.deletedAt)),
      )
      .orderBy(messages.createdAt)
      .limit(1);
    const meta = (firstMsg?.metadata || {}) as Record<string, unknown>;
    if (meta.metaAiGenerated !== true && meta.sentBy !== 'system') continue;

    orphanIds.push({
      organizationId: row.organizationId,
      conversationId: row.id,
      leadId: lead?.id ?? row.activeLeadId,
      psid: row.customerPhone,
    });
  }

  console.log(`Relinkable post-merge ghosts: ${relinkable.length}`);
  console.log(`Axon/orphan PSID threads: ${orphanIds.length}`);

  if (isDryRun) {
    for (const row of relinkable.slice(0, 20)) {
      console.log(
        `  would collapse ${row.ghostId} (${row.psid}) -> ${row.survivingId}`,
      );
    }
    for (const row of orphanIds.slice(0, 20)) {
      console.log(`  would archive orphan ${row.conversationId} (${row.psid})`);
    }
    await app.close();
    return;
  }

  let collapsed = 0;
  for (const row of relinkable) {
    const result = await merge.collapseLivePsidGhostsOntoSuccessor({
      organizationId: row.organizationId,
      psid: row.psid,
      survivingConversationId: row.survivingId,
    });
    collapsed += result.collapsed;
  }
  console.log(`Collapsed ${collapsed} live PSID ghost(s).`);

  const now = new Date();
  let archived = 0;
  for (const row of orphanIds) {
    if (row.leadId) {
      await dbService.db
        .update(leads)
        .set({ isOpen: false, deletedAt: now, updatedAt: now })
        .where(eq(leads.id, row.leadId));
      await dbService.db.insert(leadActivities).values({
        organizationId: row.organizationId,
        leadId: row.leadId,
        type: 'note',
        description:
          'Archived empty Messenger PSID ghost created by Meta Axon echo (no phone, no merge alias).',
        metadata: {
          source: 'social_whatsapp_merge',
          action: 'archive_axon_psid_orphan',
          conversationId: row.conversationId,
        },
      });
    }
    await dbService.db
      .update(conversations)
      .set({
        deletedAt: now,
        status: 'closed',
        activeLeadId: null,
        updatedAt: now,
      })
      .where(eq(conversations.id, row.conversationId));
    archived += 1;
  }
  console.log(`Archived ${archived} Axon/orphan PSID thread(s).`);

  await app.close();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
