/**
 * Cleanup: merge open Messenger/IG (PSID) conversations into open WhatsApp
 * (phone-keyed) twins when they share a customer-declared form/extracted phone.
 * Name-only matching is never enough. Preserves form phone on the surviving lead.
 *
 * Usage:
 *   npx tsx src/scripts/merge-social-wa-duplicates.ts
 *   npx tsx src/scripts/merge-social-wa-duplicates.ts --execute
 *   npx tsx src/scripts/merge-social-wa-duplicates.ts --execute --org=<uuid>
 */
import dotenv from 'dotenv';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  conversations,
  messages,
} from '../core/database/schema/conversations.js';
import {
  leadActivities,
  leadFollowups,
  leads,
  leadStates,
} from '../core/database/schema/leads.js';
import { tasks } from '../core/database/schema/tasks.js';
import {
  isPlatformSenderId,
  normalizePhoneNumber,
  toEvolutionCustomerPhone,
} from '../modules/leads/utils/phone.util.js';
import { ORG_PHONE_CONVERSATION_LOCK_NS } from '../modules/leads/utils/conversation-lead-lock.util.js';
import {
  isFormPhoneTwinMatch,
  phoneLast10,
  resolveCustomerDeclaredPhone,
  resolveSurvivingLeadPhoneAfterMerge,
  SOCIAL_WA_FORM_PHONE_MATCH_WINDOW_MS,
} from '../modules/leads/utils/social-wa-merge-match.util.js';

dotenv.config();

const EXECUTE = process.argv.includes('--execute');
const orgArg = process.argv.find((a) => a.startsWith('--org='));
const ORG_FILTER = orgArg ? orgArg.slice('--org='.length) : null;
const WINDOW_MS = SOCIAL_WA_FORM_PHONE_MATCH_WINDOW_MS;

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in env.');
  process.exit(1);
}

const client = postgres(dbUrl, { max: 1 });
const db = drizzle(client);

function normalizeName(name: string | null | undefined): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

async function mergePair(params: {
  organizationId: string;
  socialLeadId: string;
  socialConvId: string;
  socialPhone: string;
  socialLeadPhone: string | null;
  socialExtractedData: Record<string, unknown>;
  waLeadId: string;
  waConvId: string;
  waPhone: string;
  waLeadPhone: string | null;
  waExtractedData: Record<string, unknown>;
  originChannel: 'messenger' | 'instagram';
  matchPhoneLast10: string;
}): Promise<void> {
  const evoPhone =
    toEvolutionCustomerPhone(params.waPhone) ||
    toEvolutionCustomerPhone(params.matchPhoneLast10);
  if (!evoPhone) {
    throw new Error('Could not normalize WA phone');
  }

  const survivingPhone =
    resolveSurvivingLeadPhoneAfterMerge({
      socialLeadPhone: params.socialLeadPhone,
      socialExtractedData: params.socialExtractedData,
      waLeadPhone: params.waLeadPhone,
      waExtractedData: params.waExtractedData,
      waConversationPhone: params.waPhone,
      mergeTriggerPhone: params.matchPhoneLast10,
    }) || normalizePhoneNumber(evoPhone);

  await db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(${ORG_PHONE_CONVERSATION_LOCK_NS}, hashtext(${params.organizationId + ':' + evoPhone}))`,
    );

    const openOnWa = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, params.organizationId),
          eq(leads.conversationId, params.waConvId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
          sql`${leads.id} <> ${params.socialLeadId}`,
        ),
      );

    for (const other of openOnWa) {
      await tx
        .update(leads)
        .set({
          isOpen: false,
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(leads.id, other.id));
      await tx.insert(leadActivities).values({
        organizationId: params.organizationId,
        leadId: other.id,
        type: 'note',
        description: `Closed as duplicate by merge-social-wa-duplicates script → lead ${params.socialLeadId}`,
        metadata: {
          source: 'merge_social_wa_duplicates_script',
          survivingLeadId: params.socialLeadId,
        },
      });
    }

    await tx
      .update(messages)
      .set({ conversationId: params.waConvId })
      .where(eq(messages.conversationId, params.socialConvId));

    await tx
      .update(leadFollowups)
      .set({ conversationId: params.waConvId, updatedAt: new Date() })
      .where(eq(leadFollowups.conversationId, params.socialConvId));

    await tx
      .update(tasks)
      .set({ conversationId: params.waConvId, updatedAt: new Date() })
      .where(
        and(
          eq(tasks.conversationId, params.socialConvId),
          isNull(tasks.deletedAt),
        ),
      );

    const [socialLead] = await tx
      .select({ aiMemory: leads.aiMemory })
      .from(leads)
      .where(eq(leads.id, params.socialLeadId))
      .limit(1);

    const prevMemory = (socialLead?.aiMemory || {}) as Record<string, unknown>;
    const nextMemory = {
      ...prevMemory,
      social_sender_id:
        (typeof prevMemory.social_sender_id === 'string' &&
          prevMemory.social_sender_id) ||
        params.socialPhone,
      origin_channel: params.originChannel,
      merged_from_conversation_id: params.socialConvId,
      evolution_bridge_from_channel:
        prevMemory.evolution_bridge_from_channel || params.originChannel,
      whatsapp_thread_phone: evoPhone,
    };

    await tx
      .update(leads)
      .set({
        conversationId: params.waConvId,
        phone: survivingPhone,
        aiMemory: nextMemory as any,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, params.socialLeadId));

    await tx
      .update(conversations)
      .set({
        deletedAt: new Date(),
        activeLeadId: null,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, params.socialConvId));

    await tx
      .update(conversations)
      .set({
        activeLeadId: params.socialLeadId,
        status: 'open',
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, params.waConvId));

    await tx.insert(messages).values({
      organizationId: params.organizationId,
      conversationId: params.waConvId,
      senderType: 'system',
      isInternal: true,
      content: `Merged ${params.originChannel} conversation into this WhatsApp thread (cleanup script). Continuing on WhatsApp (${evoPhone}).`,
      metadata: {
        channel: 'whatsapp',
        source: 'merge_social_wa_duplicates_script',
        sourceChannel: params.originChannel,
        previousCustomerPhone: params.socialPhone,
        mergedFromConversationId: params.socialConvId,
        bridgedPhone: evoPhone,
        survivingLeadPhone: survivingPhone,
        matchPhoneLast10: params.matchPhoneLast10,
      },
    });

    await tx.insert(leadActivities).values({
      organizationId: params.organizationId,
      leadId: params.socialLeadId,
      type: 'note',
      description: `Cleanup merge: ${params.originChannel} → WhatsApp (form phone match). Source kept as ${params.originChannel}.`,
      metadata: {
        source: 'merge_social_wa_duplicates_script',
        waConversationId: params.waConvId,
        socialConversationId: params.socialConvId,
        survivingLeadPhone: survivingPhone,
        matchPhoneLast10: params.matchPhoneLast10,
      },
    });
  });
}

async function detectOrigin(
  conversationId: string,
): Promise<'messenger' | 'instagram'> {
  const rows = await db
    .select({ metadata: messages.metadata })
    .from(messages)
    .where(eq(messages.conversationId, conversationId))
    .orderBy(sql`${messages.createdAt} DESC`)
    .limit(10);
  for (const row of rows) {
    const ch = row.metadata?.channel;
    if (ch === 'instagram') return 'instagram';
    if (ch === 'messenger') return 'messenger';
  }
  return 'messenger';
}

async function run() {
  console.log(
    EXECUTE
      ? 'EXECUTE mode — will merge matching pairs (form-phone evidence only)'
      : 'DRY-RUN mode — pass --execute to apply',
  );
  if (ORG_FILTER) console.log('Org filter:', ORG_FILTER);
  console.log(`Match window: ${WINDOW_MS / 3600000}h (form-phone required)`);

  const rows = await db
    .select({
      organizationId: conversations.organizationId,
      convId: conversations.id,
      customerPhone: conversations.customerPhone,
      lastMessageAt: conversations.lastMessageAt,
      leadId: leads.id,
      leadName: leads.name,
      leadPhone: leads.phone,
      extractedData: leadStates.extractedData,
    })
    .from(conversations)
    .innerJoin(
      leads,
      and(
        eq(leads.conversationId, conversations.id),
        eq(leads.isOpen, true),
        isNull(leads.deletedAt),
      ),
    )
    .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
    .where(
      and(
        isNull(conversations.deletedAt),
        eq(conversations.status, 'open'),
        ORG_FILTER
          ? eq(conversations.organizationId, ORG_FILTER)
          : sql`true`,
      ),
    );

  type Cand = (typeof rows)[0] & {
    declaredPhone: string | null;
    declaredLast10: string | null;
  };

  const enriched: Cand[] = rows.map((r) => {
    const declaredPhone = resolveCustomerDeclaredPhone({
      leadPhone: r.leadPhone,
      extractedData: (r.extractedData as Record<string, unknown>) || {},
    });
    return {
      ...r,
      declaredPhone,
      declaredLast10: phoneLast10(declaredPhone),
    };
  });

  const social = enriched.filter((r) => isPlatformSenderId(r.customerPhone));
  const wa = enriched.filter((r) => !isPlatformSenderId(r.customerPhone));

  console.log(
    `Candidates: ${social.length} social (PSID) open, ${wa.length} phone-keyed open`,
  );

  type Pair = {
    organizationId: string;
    name: string;
    socialLeadId: string;
    socialConvId: string;
    socialPhone: string;
    socialLeadPhone: string | null;
    socialExtractedData: Record<string, unknown>;
    socialDeclaredPhone: string | null;
    waLeadId: string;
    waConvId: string;
    waPhone: string;
    waLeadPhone: string | null;
    waExtractedData: Record<string, unknown>;
    matchPhoneLast10: string;
    nameBoost: boolean;
    deltaHours: number;
  };

  const pairs: Pair[] = [];
  const usedWa = new Set<string>();
  const usedSocial = new Set<string>();

  for (const s of social) {
    if (!s.declaredLast10) continue;
    const sTime = s.lastMessageAt?.getTime() ?? 0;
    const sName = normalizeName(s.leadName);

    let best: (typeof wa)[0] | null = null;
    let bestDelta = Infinity;
    let bestNameBoost = false;

    for (const w of wa) {
      if (w.organizationId !== s.organizationId) continue;
      if (usedWa.has(w.convId)) continue;

      if (
        !isFormPhoneTwinMatch({
          socialDeclaredPhone: s.declaredPhone,
          waDeclaredPhone: w.declaredPhone,
          waConversationPhone: w.customerPhone,
        })
      ) {
        continue;
      }

      const wTime = w.lastMessageAt?.getTime() ?? 0;
      const delta = Math.abs(sTime - wTime);
      if (delta > WINDOW_MS) continue;

      const nameBoost =
        !!sName && sName.length >= 3 && normalizeName(w.leadName) === sName;

      // Prefer closer in time; name match is a tie-break only.
      const better =
        !best ||
        delta < bestDelta ||
        (delta === bestDelta && nameBoost && !bestNameBoost);

      if (better) {
        bestDelta = delta;
        best = w;
        bestNameBoost = nameBoost;
      }
    }

    if (!best || !s.declaredLast10) continue;
    usedWa.add(best.convId);
    usedSocial.add(s.convId);
    pairs.push({
      organizationId: s.organizationId,
      name: s.leadName || '(unnamed)',
      socialLeadId: s.leadId,
      socialConvId: s.convId,
      socialPhone: s.customerPhone,
      socialLeadPhone: s.leadPhone,
      socialExtractedData:
        (s.extractedData as Record<string, unknown>) || {},
      socialDeclaredPhone: s.declaredPhone,
      waLeadId: best.leadId,
      waConvId: best.convId,
      waPhone: best.customerPhone,
      waLeadPhone: best.leadPhone,
      waExtractedData: (best.extractedData as Record<string, unknown>) || {},
      matchPhoneLast10: s.declaredLast10,
      nameBoost: bestNameBoost,
      deltaHours: Math.round((bestDelta / 3600000) * 10) / 10,
    });
  }

  console.log(`Matched pairs (form-phone): ${pairs.length}`);
  for (const p of pairs) {
    console.log(
      JSON.stringify({
        org: p.organizationId,
        name: p.name,
        socialLeadId: p.socialLeadId,
        socialConvId: p.socialConvId,
        waLeadId: p.waLeadId,
        waConvId: p.waConvId,
        waPhone: p.waPhone,
        formPhone: p.socialDeclaredPhone,
        matchPhoneLast10: p.matchPhoneLast10,
        nameBoost: p.nameBoost,
        deltaHours: p.deltaHours,
      }),
    );
  }

  if (!EXECUTE) {
    console.log('Dry-run complete. Re-run with --execute to merge.');
    await client.end();
    return;
  }

  let ok = 0;
  let fail = 0;
  for (const p of pairs) {
    try {
      const originChannel = await detectOrigin(p.socialConvId);
      await mergePair({
        organizationId: p.organizationId,
        socialLeadId: p.socialLeadId,
        socialConvId: p.socialConvId,
        socialPhone: p.socialPhone,
        socialLeadPhone: p.socialLeadPhone,
        socialExtractedData: p.socialExtractedData,
        waLeadId: p.waLeadId,
        waConvId: p.waConvId,
        waPhone: p.waPhone,
        waLeadPhone: p.waLeadPhone,
        waExtractedData: p.waExtractedData,
        originChannel,
        matchPhoneLast10: p.matchPhoneLast10,
      });
      ok++;
      console.log(
        `✅ Merged ${p.name} form=${p.matchPhoneLast10} (${p.socialLeadId} → ${p.waConvId})`,
      );
    } catch (err: any) {
      fail++;
      console.error(`❌ Failed ${p.name}: ${err?.message || err}`);
    }
  }

  console.log(`Done. merged=${ok} failed=${fail}`);
  await client.end();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
