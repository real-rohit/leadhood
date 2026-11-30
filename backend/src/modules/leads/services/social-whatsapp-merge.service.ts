import { Injectable, Logger, Optional } from '@nestjs/common';
import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import {
  leadActivities,
  leadFollowups,
  leads,
  leadStates,
} from '../../../core/database/schema/leads.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import { detectChannel } from '../../ai/utils/channel-detection.util.js';
import { ORG_PHONE_CONVERSATION_LOCK_NS } from '../utils/conversation-lead-lock.util.js';
import {
  coerceRealPhoneString,
  isPlatformSenderId,
  normalizePhoneNumber,
  shouldSyncPhoneToLead,
  toEvolutionCustomerPhone,
} from '../utils/phone.util.js';
import {
  phoneLast10,
  resolveCustomerDeclaredPhone,
  resolveSurvivingLeadPhoneAfterMerge,
} from '../utils/social-wa-merge-match.util.js';
import {
  resolveSyncedAssignee,
  writeSyncedAssignees,
} from '../../../shared/utils/assignee-sync.util.js';

export type SocialOriginChannel = 'messenger' | 'instagram';

export interface SocialWhatsAppMergeResult {
  ok: boolean;
  reason: string;
  action?: 'merged_onto_wa' | 'relinked_phone' | 'noop';
  survivingConversationId?: string;
  survivingLeadId?: string;
  softDeletedConversationId?: string;
  closedLeadId?: string;
}

@Injectable()
export class SocialWhatsAppMergeService {
  private readonly logger = new Logger(SocialWhatsAppMergeService.name);

  constructor(
    private readonly db: DatabaseService,
    @Optional() private readonly realtimeGateway?: RealtimeGateway,
  ) {}

  /**
   * When a real phone lands on a Messenger/IG lead: prefer the WhatsApp
   * (phone-keyed) conversation for talking, keep the social lead (source),
   * full-merge messages. If no WA twin exists, relink the social thread onto
   * the phone so future WA traffic lands here.
   */
  async mergeSocialLeadOntoWhatsAppPhone(params: {
    organizationId: string;
    leadId: string;
    phone: string;
    /** Skip social-channel detection (cleanup script / known PSID). */
    forceSocial?: boolean;
    originChannel?: SocialOriginChannel;
    /** Agent currently sending — they keep the merged thread. */
    sendingUserId?: string | null;
  }): Promise<SocialWhatsAppMergeResult> {
    const evoPhone = toEvolutionCustomerPhone(params.phone);
    if (!evoPhone) {
      return { ok: false, reason: 'invalid_phone' };
    }

    const phoneDigits = normalizePhoneNumber(evoPhone);
    const last10 = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : phoneDigits;

    try {
      const result: SocialWhatsAppMergeResult = await this.db.db.transaction(
        async (tx): Promise<SocialWhatsAppMergeResult> => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(${ORG_PHONE_CONVERSATION_LOCK_NS}, hashtext(${params.organizationId + ':' + evoPhone}))`,
        );

        const [lead] = await tx
          .select({
            id: leads.id,
            organizationId: leads.organizationId,
            conversationId: leads.conversationId,
            assignedUserId: leads.assignedUserId,
            phone: leads.phone,
            aiMemory: leads.aiMemory,
            isOpen: leads.isOpen,
            deletedAt: leads.deletedAt,
          })
          .from(leads)
          .where(
            and(
              eq(leads.id, params.leadId),
              eq(leads.organizationId, params.organizationId),
              isNull(leads.deletedAt),
            ),
          )
          .limit(1);

        if (!lead?.conversationId) {
          return { ok: false, reason: 'lead_or_conversation_missing' };
        }

        const [leadState] = await tx
          .select({ extractedData: leadStates.extractedData })
          .from(leadStates)
          .where(eq(leadStates.leadId, lead.id))
          .limit(1);

        const socialDeclaredPhone = resolveCustomerDeclaredPhone({
          leadPhone: lead.phone,
          extractedData:
            (leadState?.extractedData as Record<string, unknown>) || {},
        });
        // Twin search uses merge trigger phone, else customer-declared form phone.
        const twinSearchPhone =
          coerceRealPhoneString(params.phone) || socialDeclaredPhone || phoneDigits;
        const twinLast10 = phoneLast10(twinSearchPhone) || last10;

        const [socialConv] = await tx
          .select({
            id: conversations.id,
            customerPhone: conversations.customerPhone,
            assignedUserId: conversations.assignedUserId,
            status: conversations.status,
            deletedAt: conversations.deletedAt,
            lastMessageAt: conversations.lastMessageAt,
          })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, lead.conversationId),
              eq(conversations.organizationId, params.organizationId),
            ),
          )
          .limit(1);

        if (!socialConv || socialConv.deletedAt) {
          return { ok: false, reason: 'social_conversation_missing' };
        }

        const memory = (lead.aiMemory || {}) as Record<string, unknown>;
        const memoryOrigin =
          memory.origin_channel === 'messenger' ||
          memory.origin_channel === 'instagram'
            ? (memory.origin_channel as SocialOriginChannel)
            : null;

        let originChannel: SocialOriginChannel | null =
          params.originChannel || memoryOrigin;

        const alreadyOnPhone =
          !isPlatformSenderId(socialConv.customerPhone) &&
          (normalizePhoneNumber(socialConv.customerPhone) === phoneDigits ||
            socialConv.customerPhone === evoPhone);

        if (alreadyOnPhone && memory.social_sender_id && memoryOrigin) {
          // Ensure lead.phone is synced; otherwise idempotent.
          if (shouldSyncPhoneToLead(lead.phone, phoneDigits)) {
            await tx
              .update(leads)
              .set({ phone: phoneDigits, updatedAt: new Date() })
              .where(eq(leads.id, lead.id));
          }
          return {
            ok: true,
            reason: 'already_merged',
            action: 'noop',
            survivingConversationId: socialConv.id,
            survivingLeadId: lead.id,
          };
        }

        const isPsId = isPlatformSenderId(socialConv.customerPhone);
        if (!params.forceSocial && !isPsId && !memoryOrigin && !memory.social_sender_id) {
          // Detect via recent message channel outside the lock path's tx-less helper:
          // use a lightweight metadata scan in this transaction.
          const recent = await tx
            .select({ metadata: messages.metadata })
            .from(messages)
            .where(eq(messages.conversationId, socialConv.id))
            .orderBy(sql`${messages.createdAt} DESC`)
            .limit(10);
          for (const msg of recent) {
            const ch = msg.metadata?.channel;
            if (ch === 'messenger' || ch === 'instagram') {
              originChannel = ch;
              break;
            }
          }
          if (!originChannel) {
            return { ok: false, reason: 'not_social_lead' };
          }
        }

        if (!originChannel) {
          // PSID without metadata: prefer messenger (Meta ads CTM); IG PSIDs
          // still work for talking — source stamp is best-effort.
          originChannel = params.originChannel || 'messenger';
        }

        const twinEvo =
          toEvolutionCustomerPhone(twinSearchPhone) || evoPhone;
        const twinDigits = normalizePhoneNumber(twinEvo);
        const waTwin = await this.findWhatsAppTwin(tx, {
          organizationId: params.organizationId,
          excludeConversationId: socialConv.id,
          excludeLeadId: lead.id,
          evoPhone: twinEvo,
          phoneDigits: twinDigits,
          last10: twinLast10,
        });

        if (waTwin) {
          return await this.mergeOntoWhatsApp(tx, {
            organizationId: params.organizationId,
            lead,
            socialConv,
            waConv: waTwin,
            evoPhone: twinEvo,
            phoneDigits: twinDigits,
            originChannel,
            previousSocialPhone: socialConv.customerPhone,
            socialExtractedData:
              (leadState?.extractedData as Record<string, unknown>) || {},
            mergeTriggerPhone: params.phone,
            sendingUserId: params.sendingUserId,
          });
        }

        return await this.relinkSocialOntoPhone(tx, {
          organizationId: params.organizationId,
          lead,
          socialConv,
          evoPhone: twinEvo,
          phoneDigits: twinDigits,
          originChannel,
          previousSocialPhone: socialConv.customerPhone,
          socialExtractedData:
            (leadState?.extractedData as Record<string, unknown>) || {},
          mergeTriggerPhone: params.phone,
          sendingUserId: params.sendingUserId,
        });
      });
      this.emitMergeClientEvents(
        params.organizationId,
        result as SocialWhatsAppMergeResult,
      );
      return result as SocialWhatsAppMergeResult;
    } catch (err: any) {
      this.logger.error(
        `Social→WA merge failed for lead ${params.leadId}: ${err?.message || err}`,
        err?.stack,
      );
      return { ok: false, reason: `error:${err?.message || 'unknown'}` };
    }
  }

  /**
   * Fire-and-forget safe entry: only runs when phone newly became real on a
   * likely-social lead. Never throws to callers.
   */
  async maybeMergeAfterPhoneSet(params: {
    organizationId: string;
    leadId: string;
    previousPhone?: string | null;
    newPhone: string;
    conversationId?: string | null;
    forceSocial?: boolean;
    originChannel?: SocialOriginChannel;
    sendingUserId?: string | null;
  }): Promise<SocialWhatsAppMergeResult | null> {
    if (!shouldSyncPhoneToLead(params.previousPhone, params.newPhone)) {
      return null;
    }
    const evo = toEvolutionCustomerPhone(params.newPhone);
    if (!evo) return null;

    try {
      if (!params.forceSocial && params.conversationId) {
        const [conv] = await this.db.db
          .select({ customerPhone: conversations.customerPhone })
          .from(conversations)
          .where(eq(conversations.id, params.conversationId))
          .limit(1);
        const memOrigin = params.originChannel;
        if (
          !memOrigin &&
          conv &&
          !isPlatformSenderId(conv.customerPhone)
        ) {
          // Quick check: already phone-keyed and previous wasn't PSID path —
          // still allow if detectChannel says social (bridged mid-flight).
          const channel = await detectChannel(
            this.db,
            conv.customerPhone,
            params.conversationId,
          );
          if (channel !== 'messenger' && channel !== 'instagram') {
            const [leadRow] = await this.db.db
              .select({ aiMemory: leads.aiMemory })
              .from(leads)
              .where(eq(leads.id, params.leadId))
              .limit(1);
            const mem = (leadRow?.aiMemory || {}) as Record<string, unknown>;
            if (
              mem.origin_channel !== 'messenger' &&
              mem.origin_channel !== 'instagram' &&
              !mem.social_sender_id
            ) {
              return null;
            }
          }
        }
      }

      const result = await this.mergeSocialLeadOntoWhatsAppPhone({
        organizationId: params.organizationId,
        leadId: params.leadId,
        phone: params.newPhone,
        forceSocial: params.forceSocial,
        originChannel: params.originChannel,
        sendingUserId: params.sendingUserId,
      });
      if (result.ok && result.action && result.action !== 'noop') {
        this.logger.log(
          `Social→WA ${result.action} for lead ${params.leadId}: ${result.reason}`,
        );
      }
      return result;
    } catch (err: any) {
      this.logger.warn(
        `maybeMergeAfterPhoneSet ignored error for lead ${params.leadId}: ${err?.message}`,
      );
      return { ok: false, reason: `error:${err?.message || 'unknown'}` };
    }
  }

  private async findWhatsAppTwin(
    tx: any,
    params: {
      organizationId: string;
      excludeConversationId: string;
      excludeLeadId: string;
      evoPhone: string;
      phoneDigits: string;
      last10: string;
    },
  ): Promise<{
    id: string;
    customerPhone: string;
    assignedUserId: string | null;
    activeLeadId: string | null;
    status: string;
  } | null> {
    // 1) Direct: conversation keyed by this phone (classic WA JID match).
    const [byConvPhone] = await tx
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
        assignedUserId: conversations.assignedUserId,
        activeLeadId: conversations.activeLeadId,
        status: conversations.status,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, params.organizationId),
          isNull(conversations.deletedAt),
          ne(conversations.id, params.excludeConversationId),
          or(
            eq(conversations.customerPhone, params.evoPhone),
            eq(conversations.customerPhone, params.phoneDigits),
            eq(conversations.customerPhone, params.last10),
            eq(conversations.customerPhone, `91${params.last10}`),
            sql`right(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g'), 10) = ${params.last10}`,
          ),
        ),
      )
      .orderBy(
        sql`${conversations.lastMessageAt} DESC NULLS LAST`,
        sql`${conversations.createdAt} DESC`,
      )
      .limit(1);

    if (byConvPhone && !isPlatformSenderId(byConvPhone.customerPhone)) {
      return byConvPhone;
    }

    // 2) Form-phone twin: another open lead shares the same declared/form
    //    phone, but its WhatsApp conversation may be keyed by a different JID
    //    (Meta ads: form number ≠ WhatsApp sender).
    const formTwinRows = await tx
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
        assignedUserId: conversations.assignedUserId,
        activeLeadId: conversations.activeLeadId,
        status: conversations.status,
        leadPhone: leads.phone,
        extractedData: leadStates.extractedData,
      })
      .from(leads)
      .innerJoin(conversations, eq(conversations.id, leads.conversationId))
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(
        and(
          eq(leads.organizationId, params.organizationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
          isNull(conversations.deletedAt),
          ne(leads.id, params.excludeLeadId),
          ne(conversations.id, params.excludeConversationId),
          or(
            sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${params.last10}`,
            sql`right(regexp_replace(coalesce(${leadStates.extractedData}->>'phone', ''), '[^0-9]', '', 'g'), 10) = ${params.last10}`,
            sql`right(regexp_replace(coalesce(${leadStates.extractedData}->>'mobileNumber', ''), '[^0-9]', '', 'g'), 10) = ${params.last10}`,
            sql`right(regexp_replace(coalesce(${leadStates.extractedData}->>'phoneNumber', ''), '[^0-9]', '', 'g'), 10) = ${params.last10}`,
          ),
        ),
      )
      .orderBy(
        sql`${conversations.lastMessageAt} DESC NULLS LAST`,
        sql`${conversations.createdAt} DESC`,
      )
      .limit(5);

    for (const row of formTwinRows) {
      if (isPlatformSenderId(row.customerPhone)) continue;
      const declared = resolveCustomerDeclaredPhone({
        leadPhone: row.leadPhone,
        extractedData: (row.extractedData as Record<string, unknown>) || {},
      });
      if (phoneLast10(declared) !== params.last10) continue;
      return {
        id: row.id,
        customerPhone: row.customerPhone,
        assignedUserId: row.assignedUserId ?? null,
        activeLeadId: row.activeLeadId,
        status: row.status,
      };
    }

    return null;
  }

  private async mergeOntoWhatsApp(
    tx: any,
    params: {
      organizationId: string;
      lead: {
        id: string;
        phone: string | null;
        assignedUserId?: string | null;
        aiMemory: unknown;
      };
      socialConv: {
        id: string;
        customerPhone: string;
        assignedUserId?: string | null;
      };
      waConv: {
        id: string;
        customerPhone: string;
        assignedUserId?: string | null;
        activeLeadId: string | null;
        status: string;
      };
      evoPhone: string;
      phoneDigits: string;
      originChannel: SocialOriginChannel;
      previousSocialPhone: string;
      socialExtractedData?: Record<string, unknown>;
      mergeTriggerPhone?: string;
      sendingUserId?: string | null;
    },
  ): Promise<SocialWhatsAppMergeResult> {
    const {
      organizationId,
      lead,
      socialConv,
      waConv,
      originChannel,
      previousSocialPhone,
    } = params;

    let waLeadPhone: string | null = null;
    let waExtracted: Record<string, unknown> = {};
    if (waConv.activeLeadId) {
      const [waLead] = await tx
        .select({ phone: leads.phone })
        .from(leads)
        .where(eq(leads.id, waConv.activeLeadId))
        .limit(1);
      waLeadPhone = waLead?.phone ?? null;
      const [waState] = await tx
        .select({ extractedData: leadStates.extractedData })
        .from(leadStates)
        .where(eq(leadStates.leadId, waConv.activeLeadId))
        .limit(1);
      waExtracted =
        (waState?.extractedData as Record<string, unknown>) || {};
    }

    const survivingPhone =
      resolveSurvivingLeadPhoneAfterMerge({
        socialLeadPhone: lead.phone,
        socialExtractedData: params.socialExtractedData,
        waLeadPhone,
        waExtractedData: waExtracted,
        waConversationPhone: waConv.customerPhone,
        mergeTriggerPhone: params.mergeTriggerPhone || params.phoneDigits,
      }) || params.phoneDigits;

    let closedLeadId: string | undefined;
    const openOnWa = await tx
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          eq(leads.conversationId, waConv.id),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
          ne(leads.id, lead.id),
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
        organizationId,
        leadId: other.id,
        type: 'note',
        description: `Closed as duplicate: merged into ${originChannel}-origin lead ${lead.id} (prefer WhatsApp talk thread).`,
        metadata: {
          source: 'social_whatsapp_merge',
          survivingLeadId: lead.id,
          waConversationId: waConv.id,
          socialConversationId: socialConv.id,
        },
      });
      closedLeadId = other.id;
    }

    await tx
      .update(messages)
      .set({ conversationId: waConv.id })
      .where(eq(messages.conversationId, socialConv.id));

    await tx
      .update(leadFollowups)
      .set({ conversationId: waConv.id, updatedAt: new Date() })
      .where(eq(leadFollowups.conversationId, socialConv.id));

    const closedLeadIds = openOnWa.map((other: { id: string }) => other.id);
    await tx
      .update(tasks)
      .set({
        conversationId: waConv.id,
        leadId: lead.id,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
          inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
          or(
            eq(tasks.conversationId, socialConv.id),
            eq(tasks.leadId, lead.id),
            ...(closedLeadIds.length
              ? [inArray(tasks.leadId, closedLeadIds)]
              : []),
          ),
        ),
      );

    const prevMemory = (lead.aiMemory || {}) as Record<string, unknown>;
    const waEvo =
      toEvolutionCustomerPhone(waConv.customerPhone) || params.evoPhone;
    const nextMemory = {
      ...prevMemory,
      social_sender_id:
        (typeof prevMemory.social_sender_id === 'string' &&
          prevMemory.social_sender_id) ||
        (isPlatformSenderId(previousSocialPhone)
          ? previousSocialPhone
          : undefined),
      origin_channel: originChannel,
      merged_from_conversation_id: socialConv.id,
      evolution_bridge_from_channel:
        prevMemory.evolution_bridge_from_channel || originChannel,
      whatsapp_thread_phone: waEvo,
    };

    await tx
      .update(leads)
      .set({
        conversationId: waConv.id,
        phone: survivingPhone,
        aiMemory: nextMemory as any,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, lead.id));

    await tx
      .update(conversations)
      .set({
        deletedAt: new Date(),
        activeLeadId: null,
        mergedIntoConversationId: waConv.id,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, socialConv.id));

    const [lastSocialMsg] = await tx
      .select({ createdAt: messages.createdAt })
      .from(messages)
      .where(eq(messages.conversationId, waConv.id))
      .orderBy(sql`${messages.createdAt} DESC`)
      .limit(1);

    await tx
      .update(conversations)
      .set({
        activeLeadId: lead.id,
        status: 'open',
        lastMessageAt: lastSocialMsg?.createdAt || new Date(),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, waConv.id));

    // Agent who is sending wins. Otherwise keep the WhatsApp talk-thread owner.
    const syncedAssignee =
      params.sendingUserId ||
      resolveSyncedAssignee(
        waConv.assignedUserId,
        lead.assignedUserId,
        socialConv.assignedUserId,
      );
    if (syncedAssignee) {
      await writeSyncedAssignees(tx, {
        leadId: lead.id,
        conversationId: waConv.id,
        assignee: syncedAssignee,
      });
    }

    const waInstanceId = await this.latestSuccessfulWhatsAppInstanceId(
      tx,
      waConv.id,
    );

    await tx.insert(messages).values({
      organizationId,
      conversationId: waConv.id,
      senderType: 'system',
      isInternal: true,
      content: `Merged ${originChannel} conversation into this WhatsApp thread. Continuing on WhatsApp (${waEvo}).`,
      metadata: {
        channel: 'whatsapp',
        source: 'social_whatsapp_merge',
        event: 'social_merged_onto_whatsapp',
        sourceChannel: originChannel,
        previousCustomerPhone: previousSocialPhone,
        mergedFromConversationId: socialConv.id,
        bridgedPhone: waEvo,
        survivingLeadPhone: survivingPhone,
        ...(waInstanceId ? { providerInstanceId: waInstanceId } : {}),
      },
    });

    await tx.insert(leadActivities).values({
      organizationId,
      leadId: lead.id,
      type: 'note',
      description: `Full merge: ${originChannel} thread joined WhatsApp conversation ${waConv.id}. Source kept as ${originChannel}.`,
      metadata: {
        source: 'social_whatsapp_merge',
        action: 'merged_onto_wa',
        originChannel,
        waConversationId: waConv.id,
        socialConversationId: socialConv.id,
        closedLeadId,
        survivingLeadPhone: survivingPhone,
      },
    });

    this.logger.log(
      `Merged social conv ${socialConv.id} onto WA ${waConv.id} for lead ${lead.id} (origin=${originChannel}, phone=${survivingPhone})`,
    );

    return {
      ok: true,
      reason: 'merged_onto_wa',
      action: 'merged_onto_wa',
      survivingConversationId: waConv.id,
      survivingLeadId: lead.id,
      softDeletedConversationId: socialConv.id,
      closedLeadId,
    };
  }

  private async relinkSocialOntoPhone(
    tx: any,
    params: {
      organizationId: string;
      lead: {
        id: string;
        phone: string | null;
        assignedUserId?: string | null;
        aiMemory: unknown;
      };
      socialConv: {
        id: string;
        customerPhone: string;
        assignedUserId?: string | null;
      };
      evoPhone: string;
      phoneDigits: string;
      originChannel: SocialOriginChannel;
      previousSocialPhone: string;
      socialExtractedData?: Record<string, unknown>;
      mergeTriggerPhone?: string;
      sendingUserId?: string | null;
    },
  ): Promise<SocialWhatsAppMergeResult> {
    const {
      organizationId,
      lead,
      socialConv,
      evoPhone,
      phoneDigits,
      originChannel,
      previousSocialPhone,
    } = params;

    const survivingPhone =
      resolveSurvivingLeadPhoneAfterMerge({
        socialLeadPhone: lead.phone,
        socialExtractedData: params.socialExtractedData,
        waConversationPhone: evoPhone,
        mergeTriggerPhone: params.mergeTriggerPhone || phoneDigits,
      }) || phoneDigits;

    const alreadyLinked =
      normalizePhoneNumber(socialConv.customerPhone) === phoneDigits ||
      socialConv.customerPhone === evoPhone;

    if (!alreadyLinked) {
      // Park the PSID on a deleted alias BEFORE rewriting customerPhone, so
      // later Messenger/IG inbound still resolves to this thread.
      await this.parkSocialPsidAlias(tx, {
        organizationId,
        psid: previousSocialPhone,
        survivingConversationId: socialConv.id,
        assignedUserId: socialConv.assignedUserId ?? null,
      });
      await tx
        .update(conversations)
        .set({
          customerPhone: evoPhone,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, socialConv.id));
    }

    const prevMemory = (lead.aiMemory || {}) as Record<string, unknown>;
    const nextMemory = {
      ...prevMemory,
      social_sender_id:
        (typeof prevMemory.social_sender_id === 'string' &&
          prevMemory.social_sender_id) ||
        (isPlatformSenderId(previousSocialPhone)
          ? previousSocialPhone
          : undefined),
      origin_channel: originChannel,
      evolution_bridge_from_channel:
        prevMemory.evolution_bridge_from_channel || originChannel,
      whatsapp_thread_phone: evoPhone,
    };

    await tx
      .update(leads)
      .set({
        phone: survivingPhone,
        aiMemory: nextMemory as any,
        updatedAt: new Date(),
      })
      .where(eq(leads.id, lead.id));

    const relinkAssignee =
      params.sendingUserId ||
      resolveSyncedAssignee(
        socialConv.assignedUserId,
        lead.assignedUserId,
      );
    if (relinkAssignee) {
      await writeSyncedAssignees(tx, {
        leadId: lead.id,
        conversationId: socialConv.id,
        assignee: relinkAssignee,
      });
    }

    if (!alreadyLinked) {
      const waInstanceId = await this.latestSuccessfulWhatsAppInstanceId(
        tx,
        socialConv.id,
      );
      await tx.insert(messages).values({
        organizationId,
        conversationId: socialConv.id,
        senderType: 'system',
        isInternal: true,
        content: `Linked this ${originChannel} chat to WhatsApp number ${evoPhone}. Future WhatsApp messages stay on this thread.`,
        metadata: {
          channel: 'whatsapp',
          source: 'social_whatsapp_merge',
          event: 'social_relinked_to_whatsapp_phone',
          sourceChannel: originChannel,
          previousCustomerPhone: previousSocialPhone,
          bridgedPhone: evoPhone,
          survivingLeadPhone: survivingPhone,
          ...(waInstanceId ? { providerInstanceId: waInstanceId } : {}),
        },
      });
    }

    await tx.insert(leadActivities).values({
      organizationId,
      leadId: lead.id,
      type: 'note',
      description: `Relinked ${originChannel} conversation onto phone ${evoPhone} (no prior WhatsApp thread). Source kept as ${originChannel}.`,
      metadata: {
        source: 'social_whatsapp_merge',
        action: 'relinked_phone',
        originChannel,
        conversationId: socialConv.id,
        bridgedPhone: evoPhone,
        survivingLeadPhone: survivingPhone,
      },
    });

    this.logger.log(
      `Relinked social conv ${socialConv.id} to phone ${evoPhone} for lead ${lead.id}`,
    );

    return {
      ok: true,
      reason: 'relinked_phone',
      action: 'relinked_phone',
      survivingConversationId: socialConv.id,
      survivingLeadId: lead.id,
    };
  }

  /**
   * After social→WA merge, Meta Axon / Inbox echoes can still open a *live*
   * PSID row (unique index only covers non-deleted). Fold that ghost onto
   * the surviving phone thread so inbox does not show two chats.
   */
  async collapseLivePsidGhostsOntoSuccessor(params: {
    organizationId: string;
    psid: string;
    survivingConversationId: string;
  }): Promise<{ collapsed: number }> {
    if (!isPlatformSenderId(params.psid)) return { collapsed: 0 };
    if (!params.survivingConversationId) return { collapsed: 0 };

    try {
      return await this.db.db.transaction(async (tx) => {
        const ghosts: Array<{
          id: string;
          activeLeadId: string | null;
          assignedUserId: string | null;
        }> = await tx
          .select({
            id: conversations.id,
            activeLeadId: conversations.activeLeadId,
            assignedUserId: conversations.assignedUserId,
          })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, params.organizationId),
              eq(conversations.customerPhone, params.psid),
              isNull(conversations.deletedAt),
              ne(conversations.id, params.survivingConversationId),
            ),
          )
          .limit(10);

        const now = new Date();
        for (const ghost of ghosts) {
          await tx
            .update(messages)
            .set({ conversationId: params.survivingConversationId })
            .where(eq(messages.conversationId, ghost.id));

          await tx
            .update(leadFollowups)
            .set({
              conversationId: params.survivingConversationId,
              updatedAt: now,
            })
            .where(eq(leadFollowups.conversationId, ghost.id));

          await tx
            .update(tasks)
            .set({
              conversationId: params.survivingConversationId,
              updatedAt: now,
            })
            .where(
              and(
                eq(tasks.organizationId, params.organizationId),
                eq(tasks.conversationId, ghost.id),
                isNull(tasks.deletedAt),
              ),
            );

          const ghostLeadIds: string[] = [];
          if (ghost.activeLeadId) ghostLeadIds.push(ghost.activeLeadId);
          const extraLeads: Array<{ id: string }> = await tx
            .select({ id: leads.id })
            .from(leads)
            .where(
              and(
                eq(leads.organizationId, params.organizationId),
                eq(leads.conversationId, ghost.id),
                isNull(leads.deletedAt),
              ),
            )
            .limit(20);
          for (const row of extraLeads) {
            if (!ghostLeadIds.includes(row.id)) ghostLeadIds.push(row.id);
          }

          for (const leadId of ghostLeadIds) {
            await tx
              .update(leads)
              .set({
                isOpen: false,
                deletedAt: now,
                updatedAt: now,
              })
              .where(eq(leads.id, leadId));
            await tx.insert(leadActivities).values({
              organizationId: params.organizationId,
              leadId,
              type: 'note',
              description: `Closed as duplicate: post-merge PSID ghost folded into conversation ${params.survivingConversationId}.`,
              metadata: {
                source: 'social_whatsapp_merge',
                action: 'collapse_psid_ghost',
                survivingConversationId: params.survivingConversationId,
                ghostConversationId: ghost.id,
              },
            });
          }

          await tx
            .update(conversations)
            .set({
              deletedAt: now,
              activeLeadId: null,
              mergedIntoConversationId: params.survivingConversationId,
              status: 'closed',
              updatedAt: now,
            })
            .where(eq(conversations.id, ghost.id));
        }

        if (ghosts.length) {
          const [lastMsg] = await tx
            .select({ createdAt: messages.createdAt })
            .from(messages)
            .where(eq(messages.conversationId, params.survivingConversationId))
            .orderBy(sql`${messages.createdAt} DESC`)
            .limit(1);
          await tx
            .update(conversations)
            .set({
              status: 'open',
              lastMessageAt: lastMsg?.createdAt || now,
              updatedAt: now,
            })
            .where(eq(conversations.id, params.survivingConversationId));
          this.logger.log(
            `Collapsed ${ghosts.length} live PSID ghost(s) for ${params.psid} onto ${params.survivingConversationId}`,
          );
        }

        return { collapsed: ghosts.length };
      });
    } catch (err: any) {
      this.logger.warn(
        `Failed collapsing PSID ghost ${params.psid} onto ${params.survivingConversationId}: ${err?.message || err}`,
      );
      return { collapsed: 0 };
    }
  }

  /**
   * Keep the Messenger/IG PSID on a hidden (deleted) conversation row that
   * points at the surviving phone-keyed thread. Unique index only covers
   * live rows, so this alias never blocks the WhatsApp number.
   */
  private async parkSocialPsidAlias(
    tx: any,
    params: {
      organizationId: string;
      psid: string;
      survivingConversationId: string;
      assignedUserId?: string | null;
    },
  ): Promise<void> {
    const { organizationId, psid, survivingConversationId, assignedUserId } =
      params;
    if (!isPlatformSenderId(psid)) return;

    const existing: Array<{
      id: string;
      deletedAt: Date | null;
      mergedIntoConversationId: string | null;
    }> = await tx
      .select({
        id: conversations.id,
        deletedAt: conversations.deletedAt,
        mergedIntoConversationId: conversations.mergedIntoConversationId,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.customerPhone, psid),
        ),
      )
      .limit(20);

    const alias = existing.find((row) => row.id !== survivingConversationId);
    const now = new Date();
    if (alias) {
      if (
        alias.mergedIntoConversationId !== survivingConversationId ||
        !alias.deletedAt
      ) {
        await tx
          .update(conversations)
          .set({
            mergedIntoConversationId: survivingConversationId,
            deletedAt: alias.deletedAt || now,
            status: 'closed',
            updatedAt: now,
          })
          .where(eq(conversations.id, alias.id));
      }
      return;
    }

    await tx.insert(conversations).values({
      organizationId,
      customerPhone: psid,
      status: 'closed',
      deletedAt: now,
      mergedIntoConversationId: survivingConversationId,
      assignedUserId: assignedUserId || null,
    });
  }

  /**
   * Open chat screens still hold the old social conversation id after a merge.
   * Tell clients to jump to the surviving WhatsApp thread.
   */
  private emitMergeClientEvents(
    organizationId: string,
    result: SocialWhatsAppMergeResult,
  ): void {
    if (!this.realtimeGateway || !result.ok) return;

    const survivingId = result.survivingConversationId;
    const deletedId = result.softDeletedConversationId;

    if (
      result.action === 'merged_onto_wa' &&
      deletedId &&
      survivingId &&
      deletedId !== survivingId
    ) {
      this.realtimeGateway.emitToOrganization(
        organizationId,
        'conversation_deleted',
        {
          conversationId: deletedId,
          successorConversationId: survivingId,
          reason: 'merged_onto_whatsapp',
        },
      );
    }

    if (survivingId && result.action && result.action !== 'noop') {
      this.realtimeGateway.emitToOrganization(
        organizationId,
        'conversation_updated',
        { conversation: { id: survivingId } },
      );
    }
  }

  private async latestSuccessfulWhatsAppInstanceId(
    tx: {
      select: (...args: any[]) => any;
    },
    conversationId: string,
  ): Promise<string | undefined> {
    const [row] = await tx
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          sql`coalesce(${messages.metadata}->>'providerInstanceId', '') <> ''`,
          sql`lower(coalesce(${messages.metadata}->>'channel', '')) = 'whatsapp'`,
          sql`lower(coalesce(${messages.metadata}->>'deliveryStatus', '')) <> 'failed'`,
        ),
      )
      .orderBy(sql`${messages.createdAt} DESC`)
      .limit(1);
    const id = (row?.metadata as { providerInstanceId?: string } | undefined)
      ?.providerInstanceId;
    return typeof id === 'string' && id.trim() ? id.trim() : undefined;
  }
}
