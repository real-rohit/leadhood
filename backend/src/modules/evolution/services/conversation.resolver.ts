import { orgModuleOn } from '../../../shared/utils/org-modules-gate.util.js';
import { Injectable, Logger, Inject, Optional, forwardRef } from '@nestjs/common';
import { queueJobId } from '../../../shared/utils/job-id.util.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import {
  leads,
  leadActivities,
  leadStages,
  leadStates,
} from '../../../core/database/schema/leads.js';
import { customers } from '../../../core/database/schema/customers.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { and, desc, eq, gte, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { NormalizedMessage } from '../normalization/message.normalizer.js';
import { withHumanInboxActivity } from '../../inbox/utils/human-inbox-activity.util.js';
import { isInboundMediaType } from '../../../infrastructure/storage/media-metadata.types.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  TEAM_OUTBOUND_MESSAGE_EVENT,
  type TeamOutboundMessageEvent,
} from '../../inbox/utils/promise-task.util.js';
import {
  TASK_ENGINE_WA_REPLY_EVENT,
  type TaskEngineWaReplyEvent,
} from '../../../shared/events/task-engine-wa.event.js';
import { MediaIngestService } from './media-ingest.service.js';
import {
  resolveInstanceAiMode,
  resolveInstanceOwner,
} from '../../../shared/utils/instance-ai-mode.util.js';
import {
  assigneesNeedWrite,
  resolvePassiveMessageAssignee,
  resolveSyncedAssignee,
  shouldApplyInstanceOwner,
  writeSyncedAssignees,
} from '../../../shared/utils/assignee-sync.util.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { InboxService } from '../../inbox/inbox.service.js';

import { Queue } from 'bullmq';
import {
  MEMORY_EXTRACT_DEBOUNCE_MS,
  requeueMemoryExtraction,
} from '../../ai/utils/memory-extraction-job.util.js';
import { InjectQueue } from '@nestjs/bullmq';
import {
  CONVERSATION_LEAD_LOCK_NS,
  ORG_PHONE_CONVERSATION_LOCK_NS,
  isPgUniqueViolation,
} from '../../leads/utils/conversation-lead-lock.util.js';
import {
  parseFacebookLeadFormMessage,
  resolveLeadPhoneForStorage,
  shouldSyncPhoneToLead,
  normalizePhoneNumber,
  isPlatformSenderId,
  coerceRealPhoneString,
  extractPhoneFromExtractedData,
  toStoredLeadPhone,
  storedPhoneWithOwnCode,
} from '../../leads/utils/phone.util.js';
import { sourceForInboundChannel } from '../../leads/utils/lead-source.util.js';
import { buildDealCarryForward } from '../../leads/utils/returning-deal-carry.util.js';
import { LeadFieldsService } from '../../leads/lead-fields/lead-fields.service.js';
import { findLiveConversationForSocialPsid, shouldSkipCreatingPsidConversationForAutomatedEcho } from '../../leads/utils/social-psid-resolve.util.js';
import {
  isOrgInternalCustomerPhone,
  shouldDropInboundContact,
} from '../../leads/utils/org-internal-phone.util.js';
import { loadOrgInternalPhones } from '../../leads/utils/org-internal-phones.loader.js';
import {
  OUTBOUND_LEAD_PLACEHOLDER_NAME,
  isPlaceholderLeadName,
  personNameForExtractionSeed,
  resolveInboundLeadName,
  shouldReplaceLeadName,
} from '../../leads/utils/lead-name.util.js';
import { resetSessionKeeperMemory } from '../../followups/utils/followup-dispatch.util.js';
import {
  MEDIA_INGEST_BACKOFF_MS,
  MEDIA_INGEST_MAX_ATTEMPTS,
  mediaIngestJobPriority,
} from '../queues/media-ingest.constants.js';
import { extractWhatsappJpegThumbnailDataUrl } from '../utils/whatsapp-jpeg-thumbnail.util.js';
import { isTransientInboundMediaUrl } from '../../../infrastructure/storage/media-url.util.js';
import { WhatsappContactNameService } from './whatsapp-contact-name.service.js';
import { CustomersService } from '../../customers/customers.service.js';
import { MarketingLinksService } from '../../social/growth/marketing-links.service.js';
import { MetaAdsSyncService } from '../../meta-ads/meta-ads-sync.service.js';
import { LeadRoutingService } from '../../leads/routing/lead-routing.service.js';
import { SocialWhatsAppMergeService } from '../../leads/services/social-whatsapp-merge.service.js';
import {
  shouldContinueExistingDeal,
  shouldSpawnReturningDeal,
  type ClosedDealStageKind,
} from '../../leads/utils/returning-deal.util.js';
import { fromMeLooksLikeCrmAutomatedEcho } from '../utils/crm-automated-echo.util.js';
import { isEchoOfCrmMessage } from '../utils/outbound-echo-match.util.js';
import { isMetaPlatformAutomatedReply } from '../../../shared/utils/meta-webhook-messaging.util.js';
import { AUTO_REPLY_META_KEY, looksLikeAutoReply } from '../../ai/utils/auto-reply.util.js';
import {
  CLOSED_DEAL_GUARD_META_KEY,
  DEFAULT_GREETING_SENDER_WINDOW_DAYS,
  GREETING_SENDER_LABEL,
  decideClosedDealReopen,
  guardLabelsAfter,
  hasLabel,
  shouldTagGreetingSender,
  type ReopenGuardDecision,
  type ReopenGuardKind,
  type ReopenGuardSettings,
} from '../../leads/utils/closed-deal-reopen-guard.util.js';
import { loadReopenGuardSettings } from '../../leads/utils/reopen-guard-settings.query.js';
import { ASSISTANT_PACK_INVALIDATE_EVENT } from '../../assistant/assistant-events.js';

@Injectable()
export class ConversationResolver {
  private readonly logger = new Logger(ConversationResolver.name);
  /** org → social (PSID) chats; refreshed at most once a minute. */
  private readonly socialChatIds = new Map<
    string,
    { at: number; ids: string[] }
  >();

  constructor(
    private readonly db: DatabaseService,
    @InjectQueue('memory-extraction') private readonly memoryQueue: Queue,
    @InjectQueue('media-ingest') private readonly mediaIngestQueue: Queue,
    private readonly eventEmitter: EventEmitter2,
    private readonly escalationTaskService: EscalationTaskService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    private readonly whatsappContactName: WhatsappContactNameService,
    private readonly customersService: CustomersService,
    private readonly metaAdsSyncService: MetaAdsSyncService,
    @Inject(forwardRef(() => SocialWhatsAppMergeService))
    private readonly socialWhatsAppMerge: SocialWhatsAppMergeService,
    private readonly mediaIngest: MediaIngestService,
    @Inject(forwardRef(() => LeadRoutingService))
    private readonly leadRouting: LeadRoutingService,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional() private readonly marketingLinks?: MarketingLinksService,
  ) {}

  /** Warn (no behaviour change) when a notifier sender is a member under a differently formatted number. */
  private async logStaffNumberMismatch(organizationId: string, phone: string) {
    try {
      const digits = String(phone ?? '').replace(/\D/g, '');
      if (digits.length < 10) return;
      const members = await this.db.db
        .select({ id: users.id, profile: users.profile })
        .from(users)
        .innerJoin(
          organizationMemberships,
          eq(users.id, organizationMemberships.userId),
        )
        .where(eq(organizationMemberships.organizationId, organizationId));
      const hit = members.find((m) => {
        const n = String((m.profile as any)?.whatsappNumber ?? '').replace(
          /\D/g,
          '',
        );
        return (
          n.length >= 10 && n !== digits && n.slice(-10) === digits.slice(-10)
        );
      });
      if (hit)
        this.logger.warn(
          `Notifier message from member ${hit.id} (org ${organizationId}) with a differently formatted number — kept the old rule (not dropped). Fix the profile number to match.`,
        );
    } catch {
      // logging only
    }
  }

  /**
   * Deal #N for a returning customer starts with what doesn't change between deals (city, lead
   * type, company) and a short note on the previous deal — see returning-deal-carry.util.ts.
   * Best effort: a failure here never blocks the inbound message.
   */
  private async carryForwardFromPriorDeal(
    tx: any,
    organizationId: string,
    priorLeadId: string | null | undefined,
    newLead: { id: string; company: string | null; aiMemory: unknown; customerData: unknown },
  ): Promise<void> {
    if (!priorLeadId) return;
    try {
      const [prior] = await tx
        .select({
          name: leads.name,
          email: leads.email,
          phone: leads.phone,
          company: leads.company,
          customerData: leads.customerData,
          aiMemory: leads.aiMemory,
          dealSequence: leads.dealSequence,
          value: leads.value,
          updatedAt: leads.updatedAt,
          stageName: leadStages.name,
          stageKind: leadStages.kind,
          facts: leadStates.facts,
          extractedData: leadStates.extractedData,
        })
        .from(leads)
        .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .where(eq(leads.id, priorLeadId))
        .limit(1);
      if (!prior) return;
      const index = await this.leadFields?.index(organizationId);
      const carry = buildDealCarryForward(
        {
          facts: prior.facts as Record<string, unknown> | null,
          extractedData: prior.extractedData as Record<string, unknown> | null,
          customerData: prior.customerData as Record<string, unknown> | null,
          aiMemory: prior.aiMemory as Record<string, unknown> | null,
          record: { name: prior.name, email: prior.email, phone: prior.phone, company: prior.company },
          dealSequence: prior.dealSequence,
          stageName: prior.stageName,
          stageKind: prior.stageKind,
          lastActiveAt: prior.updatedAt,
          value: prior.value,
        },
        index,
      );
      await tx
        .update(leads)
        .set({
          ...(!newLead.company && carry.company ? { company: carry.company } : {}),
          customerData: {
            ...((newLead.customerData as Record<string, unknown>) || {}),
            ...(carry.leadType ? { leadType: carry.leadType } : {}),
          },
          aiMemory: {
            ...((newLead.aiMemory as Record<string, unknown>) || {}),
            summary: carry.summary,
            previous_deal: carry.previousDeal,
          },
          updatedAt: new Date(),
        })
        .where(eq(leads.id, newLead.id));
      if (Object.keys(carry.facts).length) {
        const [state] = await tx
          .select({ facts: leadStates.facts })
          .from(leadStates)
          .where(eq(leadStates.leadId, newLead.id))
          .limit(1);
        await tx
          .update(leadStates)
          .set({ facts: { ...((state?.facts as Record<string, unknown>) || {}), ...carry.facts } })
          .where(eq(leadStates.leadId, newLead.id));
      }
    } catch (err) {
      this.logger.warn(`Carry-forward from deal ${priorLeadId} to ${newLead.id} failed: ${err}`);
    }
  }

  async resolveAndSaveMessage(
    organizationId: string,
    normalizedMsg: NormalizedMessage,
  ) {
    // Check if this is an agent replying to the notifier instance
    if (!normalizedMsg.fromMe) {
      const [instance] = await this.db.db
        .select({
          isDefaultAgentNotifier: whatsappInstances.isDefaultAgentNotifier,
        })
        .from(whatsappInstances)
        .where(
          eq(
            whatsappInstances.providerInstanceId,
            normalizedMsg.providerInstanceId || '',
          ),
        )
        .limit(1);

      if (instance?.isDefaultAgentNotifier) {
        // Is the sender an agent?
        const [agentUser] = await this.db.db
          .select({ id: users.id })
          .from(users)
          .innerJoin(
            organizationMemberships,
            eq(users.id, organizationMemberships.userId),
          )
          .where(
            and(
              eq(organizationMemberships.organizationId, organizationId),
              sql`${users.profile}->>'whatsappNumber' = ${normalizedMsg.customerPhone}`,
            ),
          )
          .limit(1);

        if (agentUser) {
          this.logger.log(
            `Ignoring message from agent ${normalizedMsg.customerPhone} on notifier instance`,
          );
          // Task Engine WhatsApp replies (S5): hand it over; the drop below stays as is.
          try {
            const event: TaskEngineWaReplyEvent = {
              organizationId,
              userId: agentUser.id,
              message: {
                id: normalizedMsg.id,
                type: normalizedMsg.type,
                content: normalizedMsg.content ?? '',
                timestamp: normalizedMsg.timestamp,
                mimeType: normalizedMsg.mimeType,
              },
              storeMedia: (key) =>
                this.mediaIngest.storeInboundMediaAt(normalizedMsg, key),
            };
            this.eventEmitter.emit(TASK_ENGINE_WA_REPLY_EVENT, event);
          } catch (err: any) {
            this.logger.warn(
              `Task Engine reply hand-off failed: ${err?.message || err}`,
            );
          }
          return null; // Signal to drop the message
        }
        // Old exact-match rule kept (Q-S5c). Only log when a member matches by the
        // last 10 digits, so number-format mismatches can be fixed in profiles.
        await this.logStaffNumberMismatch(
          organizationId,
          normalizedMsg.customerPhone,
        );
      }
    }

    const internalPhones = await this.loadOrgInternalPhones(organizationId);
    const isOrgInternal = isOrgInternalCustomerPhone(
      normalizedMsg.customerPhone,
      internalPhones,
    );
    if (isOrgInternal) {
      this.logger.log(
        `Dropping message from org member/instance phone ${normalizedMsg.customerPhone} — not creating a lead`,
      );
      return null;
    }

    // Find existing conversation for this customer (prefer most recently active).
    // Filter soft-deleted so a prior duplicate merge does not revive the loser.
    // Messenger/IG PSIDs: always go through findLiveConversationForSocialPsid so
    // a post-merge live ghost cannot beat the parked merged_into pointer.
    let conversation: typeof conversations.$inferSelect | null = null;
    if (isPlatformSenderId(normalizedMsg.customerPhone)) {
      conversation = await findLiveConversationForSocialPsid(
        this.db.db,
        organizationId,
        normalizedMsg.customerPhone,
      );
      if (conversation) {
        this.logger.log(
          `Resolved ${normalizedMsg.channel || 'social'} PSID ${normalizedMsg.customerPhone} to conversation ${conversation.id}`,
        );
        await this.socialWhatsAppMerge.collapseLivePsidGhostsOntoSuccessor({
          organizationId,
          psid: normalizedMsg.customerPhone,
          survivingConversationId: conversation.id,
        });
      }
    } else {
      const [existingByPhone] = await this.db.db
        .select()
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            eq(conversations.customerPhone, normalizedMsg.customerPhone),
            isNull(conversations.deletedAt),
          ),
        )
        .orderBy(
          sql`${conversations.lastMessageAt} DESC NULLS LAST`,
          desc(conversations.createdAt),
        )
        .limit(1);
      conversation = existingByPhone;
    }

    // Blocked contact: drop the message entirely. Do NOT revive the (soft-deleted)
    // conversation, do NOT create a lead, and do NOT save/reply. Returning null
    // signals the processor to mark the message processed and stop.
    //
    // Block also sets deleted_at (so the thread leaves inbox). The lookup above
    // ignores deleted rows, so we must look up blocked threads separately —
    // otherwise inbound creates a brand-new conversation + lead.
    //
    // Also drop when a *live* leak thread exists for a phone that was already
    // blocked on another row (same last-10). Finding the live row first used
    // to skip the blocked-twin check and reopen the lead.
    const blockedTwin = await this.findBlockedConversationForInbound(
      this.db.db,
      organizationId,
      normalizedMsg.customerPhone,
    );
    if (
      shouldDropInboundContact({
        isOrgInternal: false,
        liveConversationBlocked: !!conversation?.blockedAt,
        hasBlockedPhoneTwin: !!blockedTwin,
      })
    ) {
      this.logger.log(
        `Dropping message from blocked contact ${normalizedMsg.customerPhone} (conversation ${blockedTwin?.id || conversation?.id})`,
      );
      return null;
    }

    const aiMode = await resolveInstanceAiMode(
      this.db,
      normalizedMsg.providerInstanceId,
    );
    // Instance owner assignment is independent of AI mode. If a human owns the
    // WhatsApp number, any inbound or outbound on that instance belongs to
    // them — including when AI is still `active` on the same number.
    const ownerId = await resolveInstanceOwner(
      this.db,
      organizationId,
      normalizedMsg.providerInstanceId,
    );
    // A chat placed by a Lead Routing Rule keeps that agent: the number owner does not reclaim it.
    // (ownerId still marks who sent an outbound message.)
    const assignOwnerId = conversation?.routingRuleId ? null : ownerId;

    if (!conversation) {
      if (
        shouldSkipCreatingPsidConversationForAutomatedEcho({
          hasConversation: false,
          customerPhone: normalizedMsg.customerPhone,
          isAutomatedPageReply: this.isAutomatedMetaPageReply(normalizedMsg),
        })
      ) {
        this.logger.log(
          `Dropping Meta Axon echo for unknown PSID ${normalizedMsg.customerPhone} — not creating a ghost thread`,
        );
        return null;
      }
      // Serialize create per org+phone — DoubleTick can fan out the same inbound
      // across multiple webhook deliveries within ~50ms.
      try {
        conversation = await this.db.db.transaction(async (tx) => {
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(${ORG_PHONE_CONVERSATION_LOCK_NS}, hashtext(${organizationId + ':' + normalizedMsg.customerPhone}))`,
          );

          const [existing] = await tx
            .select()
            .from(conversations)
            .where(
              and(
                eq(conversations.organizationId, organizationId),
                eq(conversations.customerPhone, normalizedMsg.customerPhone),
                isNull(conversations.deletedAt),
              ),
            )
            .orderBy(
              sql`${conversations.lastMessageAt} DESC NULLS LAST`,
              desc(conversations.createdAt),
            )
            .limit(1);
          if (existing && !isPlatformSenderId(normalizedMsg.customerPhone)) {
            return existing;
          }

          if (isPlatformSenderId(normalizedMsg.customerPhone)) {
            const merged = await findLiveConversationForSocialPsid(
              tx,
              organizationId,
              normalizedMsg.customerPhone,
            );
            if (merged) return merged;
            if (existing) return existing;
          }

          const blocked = await this.findBlockedConversationForInbound(
            tx,
            organizationId,
            normalizedMsg.customerPhone,
          );
          if (blocked) return blocked;

          const [created] = await tx
            .insert(conversations)
            .values({
              organizationId,
              customerPhone: normalizedMsg.customerPhone,
              status: 'open',
              unreadCount: normalizedMsg.fromMe ? 0 : 1,
              ...withHumanInboxActivity(normalizedMsg.timestamp),
              assignedUserId: ownerId,
            })
            .returning();
          return created;
        });
      } catch (err) {
        if (!isPgUniqueViolation(err)) throw err;
        // Lost the race after unique index — load the winner.
        if (isPlatformSenderId(normalizedMsg.customerPhone)) {
          conversation = await findLiveConversationForSocialPsid(
            this.db.db,
            organizationId,
            normalizedMsg.customerPhone,
          );
        }
        if (!conversation) {
          [conversation] = await this.db.db
            .select()
            .from(conversations)
            .where(
              and(
                eq(conversations.organizationId, organizationId),
                eq(conversations.customerPhone, normalizedMsg.customerPhone),
                isNull(conversations.deletedAt),
              ),
            )
            .orderBy(
              sql`${conversations.lastMessageAt} DESC NULLS LAST`,
              desc(conversations.createdAt),
            )
            .limit(1);
        }
        if (!conversation) throw err;
      }
      if (conversation?.blockedAt) {
        this.logger.log(
          `Dropping message from blocked contact ${normalizedMsg.customerPhone} (conversation ${conversation.id})`,
        );
        return null;
      }
    } else {
      const updatePayload: any = {
        deletedAt: null,
        updatedAt: new Date(),
      };
      // Agent/device outbound clears unread. Inbound unread is incremented only
      // after a *new* message is inserted (history sync / duplicate upserts
      // must not revive the unread badge).
      if (normalizedMsg.fromMe) {
        updatePayload.unreadCount = 0;
      }
      // Customer inbound always floats the thread. fromMe (device/CRM echo)
      // must not bump here — CRM AI echoes would jump the inbox. Human phone
      // replies bump after a non-duplicate message is inserted (below).
      if (!normalizedMsg.fromMe) {
        Object.assign(updatePayload, withHumanInboxActivity(normalizedMsg.timestamp));
      }

      if (
        shouldApplyInstanceOwner({
          fromMe: !!normalizedMsg.fromMe,
          ownerId: assignOwnerId,
          currentAssigneeId: conversation.assignedUserId,
        })
      ) {
        updatePayload.assignedUserId = assignOwnerId;
        conversation.assignedUserId = assignOwnerId;
      }

      // Update existing conversation (and restore it if it was soft-deleted)
      await this.db.db
        .update(conversations)
        .set(updatePayload)
        .where(eq(conversations.id, conversation.id));

      // Sync local object properties returned by the service
      if (normalizedMsg.fromMe) {
        conversation.unreadCount = 0;
      }
      if (!normalizedMsg.fromMe) {
        conversation.lastMessageAt = normalizedMsg.timestamp;
        conversation.lastHumanMessageAt = normalizedMsg.timestamp;
      }
      conversation.deletedAt = null;
    }

    // By this point `conversation` is guaranteed non-null by the if/else above (the `if
    // (!conversation)` branch either returns/throws or assigns a real row inside the
    // transaction+catch; the `else` branch only runs when it was already non-null) — but that
    // invariant runs through a try/catch TS's control-flow analysis can't trace end-to-end, so
    // state it explicitly. Real runtime guard, not just a type-only assertion.
    if (!conversation) {
      throw new Error(
        `Conversation resolution invariant violated for ${normalizedMsg.customerPhone} in org ${organizationId} — no conversation after create/lookup.`,
      );
    }

    // Duplicate inbound (Evolution history dump / DoubleTick retry): do not
    // bump unread or re-run lead attach. Our own sends count too: a late phone echo
    // (minutes to a day later) or a repeated webhook of a message we already saved.
    if (normalizedMsg.id) {
      const existingInbound = await this.findMessageByProviderId(
        conversation.id,
        normalizedMsg.id,
      );
      if (existingInbound) {
        return { conversation, message: existingInbound };
      }
    }

    // Outbound-first: webhook pushName is the agent — fetch customer name from
    // Evolution contact store / profile before create (or to hydrate placeholders).
    const channelForName = normalizedMsg.channel || 'whatsapp';
    let resolvedWaProfileName: string | null = null;
    if (
      channelForName === 'whatsapp' &&
      normalizedMsg.fromMe &&
      normalizedMsg.providerInstanceId &&
      normalizedMsg.customerPhone
    ) {
      const [preLead] = await this.db.db
        .select({ id: leads.id, name: leads.name })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            eq(leads.conversationId, conversation.id),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      if (!preLead || isPlaceholderLeadName(preLead.name)) {
        resolvedWaProfileName =
          await this.whatsappContactName.resolveCustomerName(
            normalizedMsg.providerInstanceId,
            normalizedMsg.customerPhone,
          );
      }
    }

    // WA inbound/outbound: merge an open Messenger/IG twin onto this phone thread.
    if (
      (normalizedMsg.channel === 'whatsapp' || !normalizedMsg.channel) &&
      normalizedMsg.customerPhone &&
      !isPlatformSenderId(normalizedMsg.customerPhone)
    ) {
      const inboundForm = parseFacebookLeadFormMessage(
        normalizedMsg.content || '',
      );
      await this.mergeSocialTwinBeforeWhatsAppAttach(
        organizationId,
        normalizedMsg.customerPhone,
        normalizedMsg.fromMe ? ownerId : null,
        inboundForm?.phone,
      );
    }

    // One active lead per conversation — serialize DoubleTick multi-webhook races.
    let existingLead: typeof leads.$inferSelect | null = null;
    /** Set when this message created a lead — Lead Routing Rules run once it is fully saved. */
    let newlyCreatedLeadId: string | null = null;
    /** Reopen guard decision for an inbound that would open Deal #N on a Won/Lost deal. */
    const guardState: {
      decision: ReopenGuardDecision | null;
      settings: ReopenGuardSettings | null;
      held: boolean;
    } = { decision: null, settings: null, held: false };
    /** Guard switched off for the org (AI Orchestration) → every closed-deal inbound opens Deal #N. */
    const OPEN_GUARD_OFF: ReopenGuardDecision = { action: 'open', kind: 'requirement', signal: 'guard_off' };
    const decideReopen = async (): Promise<ReopenGuardDecision> => {
      if (guardState.decision) return guardState.decision;
      guardState.settings ??= await loadReopenGuardSettings(this.db.db, organizationId);
      if (!guardState.settings.enabled) return OPEN_GUARD_OFF;
      guardState.decision = decideClosedDealReopen({
        content: normalizedMsg.content,
        messageType: normalizedMsg.type,
        greetingWords: guardState.settings.greetingWords,
        requirementWords: guardState.settings.requirementWords,
        isGreetingSender: hasLabel(conversation!.labels, GREETING_SENDER_LABEL),
      });
      return guardState.decision;
    };
    /** Stay on the Won/Lost deal: no Deal #N, no stage change, no AI turn (processor reads the flag). */
    const holdOnClosedDeal = (closed: typeof leads.$inferSelect): typeof leads.$inferSelect => {
      guardState.held = true;
      return closed;
    };
    // Leads switched off for the org (colony workspaces): chats never open a lead.
    const leadsOn = await orgModuleOn(this.db.db, organizationId, 'leads');
    try {
      existingLead = !leadsOn ? null : await this.db.db.transaction(async (tx) => {
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(${CONVERSATION_LEAD_LOCK_NS}, hashtext(${conversation!.id}::text))`,
        );

        let [lead] = await tx
          .select()
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, organizationId),
              eq(leads.conversationId, conversation!.id),
              eq(leads.isOpen, true),
              isNull(leads.deletedAt),
            ),
          )
          .limit(1);

        // Prefer conversation.activeLeadId when it still points at an open deal.
        if (!lead && conversation!.activeLeadId) {
          const [active] = await tx
            .select()
            .from(leads)
            .where(
              and(
                eq(leads.id, conversation!.activeLeadId),
                eq(leads.organizationId, organizationId),
                eq(leads.isOpen, true),
                isNull(leads.deletedAt),
              ),
            )
            .limit(1);
          if (active) lead = active;
        }

        // Same org+phone open lead (Evolution bridge) — never reattach a Won deal.
        if (!lead && normalizedMsg.customerPhone) {
          const phoneDigits = normalizePhoneNumber(normalizedMsg.customerPhone);
          if (phoneDigits.length >= 10) {
            const last10 = phoneDigits.slice(-10);
            const [leadByPhone] = await tx
              .select()
              .from(leads)
              .where(
                and(
                  eq(leads.organizationId, organizationId),
                  eq(leads.isOpen, true),
                  isNull(leads.deletedAt),
                  sql`regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${'%' + last10}`,
                ),
              )
              .limit(1);

            if (leadByPhone) {
              lead = leadByPhone;
              if (leadByPhone.conversationId !== conversation!.id) {
                const [updated] = await tx
                  .update(leads)
                  .set({
                    conversationId: conversation!.id,
                    updatedAt: new Date(),
                  })
                  .where(eq(leads.id, leadByPhone.id))
                  .returning();
                lead = updated || {
                  ...leadByPhone,
                  conversationId: conversation!.id,
                };
                this.logger.log(
                  `Merged inbound phone ${normalizedMsg.customerPhone} onto existing open lead ${leadByPhone.id} (conversation ${conversation!.id})`,
                );
              }
            }
          }
        }

        // Closed Future / fromMe (AI follow-up echo) must stay on this thread's
        // lead. Spawning Deal #N here duplicated tasks for the same customer.
        if (!lead) {
          const prior = await this.findContinuablePriorLead(
            tx,
            organizationId,
            conversation!.id,
            normalizedMsg.customerPhone || conversation!.customerPhone,
          );
          if (
            prior &&
            shouldContinueExistingDeal({
              fromMe: !!normalizedMsg.fromMe,
              hasPriorLead: true,
              priorStageKind: prior.stageKind,
            })
          ) {
            lead = prior.lead;
            // A customer writing back on a closed lead whose stage is still open/future
            // continues that deal — reopen it, or the AI turn finds no open lead and the
            // message is dropped with no reply and no task.
            const reopen = !normalizedMsg.fromMe && !lead.isOpen;
            if (lead.conversationId !== conversation!.id || reopen) {
              const [updated] = await tx
                .update(leads)
                .set({
                  conversationId: conversation!.id,
                  ...(reopen ? { isOpen: true } : {}),
                  updatedAt: new Date(),
                })
                .where(eq(leads.id, lead.id))
                .returning();
              lead = updated || {
                ...lead,
                conversationId: conversation!.id,
                ...(reopen ? { isOpen: true } : {}),
              };
            }
            this.logger.log(
              `Keeping existing ${prior.stageKind || 'closed'} lead ${lead.id} on conversation ${conversation!.id} (fromMe=${!!normalizedMsg.fromMe}${reopen ? ', reopened' : ''}); not spawning Deal #N`,
            );
          } else if (prior && !normalizedMsg.fromMe) {
            // Won/Lost deal: only a requirement opens Deal #N — a greeting card does not.
            const guard = await decideReopen();
            if (guard.action !== 'open') {
              this.logger.log(
                `Reopen guard: ${guard.kind} inbound on ${prior.stageKind} lead ${prior.lead.id} (conversation ${conversation!.id}) — no Deal #N, ${guard.action}`,
              );
              return holdOnClosedDeal(prior.lead);
            }
          }
        }

        if (lead) {
          lead = await this.syncLeadPhoneToChattingNumber(
            tx,
            lead,
            normalizedMsg.customerPhone || conversation!.customerPhone,
            !normalizedMsg.fromMe && !!normalizedMsg.customerPhone,
          );
          const convPatch: Record<string, unknown> = {
            activeLeadId: lead.id,
            customerId: lead.customerId || conversation!.customerId,
            updatedAt: new Date(),
          };
          await tx
            .update(conversations)
            .set(convPatch)
            .where(eq(conversations.id, conversation!.id));

          const sync = await this.syncLeadConversationAssignees(tx, {
            organizationId,
            conversation: conversation!,
            lead,
            fromMe: !!normalizedMsg.fromMe,
            ownerId: assignOwnerId,
          });
          if (sync.wroteLead) {
            (lead as any).__ownerHandoff = sync.handoff;
            (lead as any).__previousAssigneeId = sync.previousAssignedUserId;
          }
          return lead;
        }

        // Returning customer / closed-only history → spawn Deal #N.
        // fromMe (AI follow-up / agent phone echo) never opens a sibling deal.
        if (!normalizedMsg.fromMe) {
          const phoneForCustomer =
            normalizedMsg.customerPhone || conversation!.customerPhone;
          let customerRow = phoneForCustomer
            ? await this.customersService.findByPhone(
                organizationId,
                phoneForCustomer,
                tx,
              )
            : null;

          if (!customerRow && phoneForCustomer) {
            const phoneDigits = normalizePhoneNumber(phoneForCustomer);
            if (phoneDigits.length >= 10) {
              const last10 = phoneDigits.slice(-10);
              const [priorClosed] = await tx
                .select()
                .from(leads)
                .where(
                  and(
                    eq(leads.organizationId, organizationId),
                    eq(leads.isOpen, false),
                    isNull(leads.deletedAt),
                    sql`regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${'%' + last10}`,
                  ),
                )
                .orderBy(desc(leads.dealSequence), desc(leads.updatedAt))
                .limit(1);

              if (priorClosed?.customerId) {
                const [c] = await tx
                  .select()
                  .from(customers)
                  .where(eq(customers.id, priorClosed.customerId))
                  .limit(1);
                customerRow = c || null;
              }

              if (priorClosed && !customerRow) {
                const [priorStage] = priorClosed.stageId
                  ? await tx
                      .select({ kind: leadStages.kind })
                      .from(leadStages)
                      .where(eq(leadStages.id, priorClosed.stageId))
                      .limit(1)
                  : [undefined];
                const spawn = shouldSpawnReturningDeal({
                  fromMe: false,
                  priorStageKind:
                    (priorStage?.kind as ClosedDealStageKind) || null,
                });
                const guard = spawn ? await decideReopen() : null;
                if (guard && guard.action !== 'open') return holdOnClosedDeal(priorClosed);
                if (spawn) {
                  // Closed lead without customer row yet — still spawn new deal from prior identity
                  const openStageId =
                    await this.customersService.resolveFirstOpenStageId(
                      organizationId,
                      tx,
                    );
                  const channel = normalizedMsg.channel || 'whatsapp';
                  const parsedForm = parseFacebookLeadFormMessage(
                    normalizedMsg.content || '',
                  );
                  const leadName =
                    resolveInboundLeadName({
                      fromMe: !!normalizedMsg.fromMe,
                      customerName: normalizedMsg.customerName,
                      resolvedProfileName: resolvedWaProfileName,
                      formFullName: parsedForm?.fullName,
                    }) ||
                    priorClosed.name ||
                    '';
                  const leadPhone = resolveLeadPhoneForStorage(
                    channel,
                    normalizedMsg.customerPhone,
                    normalizedMsg.content,
                    undefined,
                    undefined,
                    !normalizedMsg.fromMe,
                  );

                  const [newLead] = await tx
                    .insert(leads)
                    .values({
                      organizationId,
                      conversationId: conversation!.id,
                      customerId: priorClosed.customerId,
                      previousLeadId: priorClosed.id,
                      dealSequence: (priorClosed.dealSequence || 1) + 1,
                      isOpen: true,
                      name: leadName || priorClosed.name,
                      phone: leadPhone || priorClosed.phone,
                      email: priorClosed.email,
                      company: priorClosed.company,
                      priority: 'medium',
                      stageId: openStageId,
                      value: '0.00',
                      tags: ['returning-customer'],
                      source: sourceForInboundChannel(channel, !!parsedForm),
                      customerData: {},
                      industryData: {},
                      assignedUserId:
                        assignOwnerId ??
                        resolveSyncedAssignee(
                          conversation!.assignedUserId,
                          priorClosed.assignedUserId,
                        ),
                      aiMemory: {
                        summary:
                          'Returning customer — new deal opened after prior closed deal.',
                      },
                    })
                    .returning();
                    newlyCreatedLeadId = newLead.id;

                  await tx.insert(leadStates).values({
                    leadId: newLead.id,
                    extractedData: (() => {
                      const seed = personNameForExtractionSeed(newLead.name);
                      return seed ? { contact_name: seed } : {};
                    })(),
                  });
                  await tx.insert(leadActivities).values({
                    organizationId,
                    leadId: newLead.id,
                    type: 'lead_created',
                    description: `Deal #${newLead.dealSequence} opened for returning customer (prior lead ${priorClosed.id}).`,
                  });
                  await tx
                    .update(conversations)
                    .set({
                      activeLeadId: newLead.id,
                      customerId: priorClosed.customerId,
                      ...(newLead.assignedUserId && !conversation!.assignedUserId
                        ? { assignedUserId: newLead.assignedUserId }
                        : {}),
                      updatedAt: new Date(),
                    })
                    .where(eq(conversations.id, conversation!.id));
                  if (newLead.assignedUserId && !conversation!.assignedUserId) {
                    conversation!.assignedUserId = newLead.assignedUserId;
                  }

                  await this.carryForwardFromPriorDeal(tx, organizationId, priorClosed.id, newLead);
                  (newLead as any).__justCreated = true;
                  (newLead as any).__createChannel = channel;
                  (newLead as any).__returningDeal = true;
                  return newLead;
                }
              }
            }
          }

          if (customerRow) {
            const [priorLead] = await tx
              .select()
              .from(leads)
              .where(
                and(
                  eq(leads.organizationId, organizationId),
                  eq(leads.customerId, customerRow.id),
                  isNull(leads.deletedAt),
                ),
              )
              .orderBy(desc(leads.dealSequence), desc(leads.updatedAt))
              .limit(1);

            const [priorStage] = priorLead?.stageId
              ? await tx
                  .select({ kind: leadStages.kind })
                  .from(leadStages)
                  .where(eq(leadStages.id, priorLead.stageId))
                  .limit(1)
              : [undefined];
            const spawn = shouldSpawnReturningDeal({
              fromMe: false,
              priorStageKind:
                (priorStage?.kind as ClosedDealStageKind) || 'won',
            });
            if (spawn && priorLead) {
              const guard = await decideReopen();
              if (guard.action !== 'open') return holdOnClosedDeal(priorLead);
            }
            if (spawn) {
              const openStageId =
                await this.customersService.resolveFirstOpenStageId(
                  organizationId,
                  tx,
                );
              const channel = normalizedMsg.channel || 'whatsapp';
              const nextSeq = (priorLead?.dealSequence || 0) + 1;
              const [newLead] = await tx
                .insert(leads)
                .values({
                  organizationId,
                  conversationId: conversation!.id,
                  customerId: customerRow.id,
                  previousLeadId: priorLead?.id || null,
                  dealSequence: nextSeq,
                  isOpen: true,
                  name: customerRow.name,
                  phone: customerRow.phone,
                  email: customerRow.email,
                  company: customerRow.company,
                  priority: 'medium',
                  stageId: openStageId,
                  value: '0.00',
                  tags: ['returning-customer'],
                  source: sourceForInboundChannel(
                    channel,
                    !!parseFacebookLeadFormMessage(normalizedMsg.content || ''),
                  ),
                  customerData: {},
                  industryData: {},
                  assignedUserId:
                    assignOwnerId ??
                    resolveSyncedAssignee(
                      conversation!.assignedUserId,
                      priorLead?.assignedUserId,
                    ),
                  aiMemory: {
                    summary:
                      'Returning customer — new deal opened from customer record.',
                  },
                })
                .returning();
                newlyCreatedLeadId = newLead.id;

              await tx.insert(leadStates).values({
                leadId: newLead.id,
                extractedData: (() => {
                  const seed = personNameForExtractionSeed(newLead.name);
                  return seed ? { contact_name: seed } : {};
                })(),
              });
              await tx.insert(leadActivities).values({
                organizationId,
                leadId: newLead.id,
                type: 'lead_created',
                description: `Deal #${nextSeq} opened for returning customer ${customerRow.name}.`,
              });
              await tx
                .update(conversations)
                .set({
                  activeLeadId: newLead.id,
                  customerId: customerRow.id,
                  ...(newLead.assignedUserId && !conversation!.assignedUserId
                    ? { assignedUserId: newLead.assignedUserId }
                    : {}),
                  updatedAt: new Date(),
                })
                .where(eq(conversations.id, conversation!.id));
              if (newLead.assignedUserId && !conversation!.assignedUserId) {
                conversation!.assignedUserId = newLead.assignedUserId;
              }

              await this.carryForwardFromPriorDeal(tx, organizationId, priorLead?.id, newLead);
              (newLead as any).__justCreated = true;
              (newLead as any).__createChannel = channel;
              (newLead as any).__returningDeal = true;
              return newLead;
            }
          }
        }

        const channel = normalizedMsg.channel || 'whatsapp';
        const parsedForm = parseFacebookLeadFormMessage(
          normalizedMsg.content || '',
        );
        // fromMe pushName is the AGENT WhatsApp profile — use Evolution lookup, else placeholder.
        // Inbound: only keep profile names that look like real people (not shop/mojibake).
        const leadName = resolveInboundLeadName({
          fromMe: !!normalizedMsg.fromMe,
          customerName: normalizedMsg.customerName,
          resolvedProfileName: resolvedWaProfileName,
          formFullName: parsedForm?.fullName,
        });
        const leadPhone = resolveLeadPhoneForStorage(
          channel,
          normalizedMsg.customerPhone,
          normalizedMsg.content,
          undefined,
          undefined,
          !normalizedMsg.fromMe,
        );

        const openStageId = await this.customersService.resolveFirstOpenStageId(
          organizationId,
          tx,
        );

        const [newLead] = await tx
          .insert(leads)
          .values({
            organizationId,
            conversationId: conversation!.id,
            name: leadName,
            phone: leadPhone,
            priority: 'medium',
            stageId: openStageId,
            value: '0.00',
            tags: ['inbox-lead'],
            source: sourceForInboundChannel(channel, !!parsedForm),
            customerData: {},
            industryData: {},
            assignedUserId:
              assignOwnerId ??
              resolveSyncedAssignee(conversation!.assignedUserId, null),
            isOpen: true,
            dealSequence: 1,
            aiMemory: {
              summary:
                channel === 'whatsapp'
                  ? 'Lead generated automatically via incoming WhatsApp message.'
                  : `Lead generated automatically via incoming ${channel} message.`,
            },
          })
          .returning();
          newlyCreatedLeadId = newLead.id;

        const newLeadAssignee = newLead.assignedUserId;
        if (newLeadAssignee) {
          await tx.insert(leadActivities).values({
            organizationId,
            leadId: newLead.id,
            type: 'lead_assigned',
            description: 'Lead automatically assigned to instance owner.',
            metadata: {
              source: 'passive_instance',
              assignedUserId: newLeadAssignee,
              fromMe: !!normalizedMsg.fromMe,
            },
          });
        }

        if (
          parsedForm?.phone ||
          parsedForm?.city ||
          personNameForExtractionSeed(leadName)
        ) {
          const extractedData: Record<string, string> = {};
          if (parsedForm?.phone) extractedData.phone = parsedForm.phone;
          if (parsedForm?.city) extractedData.location = parsedForm.city;
          const seedName =
            personNameForExtractionSeed(parsedForm?.fullName) ||
            personNameForExtractionSeed(leadName);
          if (seedName) extractedData.contact_name = seedName;

          await tx.insert(leadStates).values({
            leadId: newLead.id,
            extractedData,
          });
        }

        const createDirection = normalizedMsg.fromMe ? 'outbound' : 'incoming';
        await tx.insert(leadActivities).values({
          organizationId,
          leadId: newLead.id,
          type: 'stage_change',
          description:
            channel === 'whatsapp'
              ? `Lead created automatically via ${createDirection} WhatsApp message.`
              : `Lead created automatically via ${createDirection} ${channel} message.`,
        });

        await tx
          .update(conversations)
          .set({
            activeLeadId: newLead.id,
            ...(newLeadAssignee && !conversation!.assignedUserId
              ? { assignedUserId: newLeadAssignee }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, conversation!.id));
        if (newLeadAssignee && !conversation!.assignedUserId) {
          conversation!.assignedUserId = newLeadAssignee;
        }

        // Side effects outside pure DB — schedule after commit via returned flag
        (newLead as any).__justCreated = true;
        (newLead as any).__createChannel = channel;
        return newLead;
      });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        this.logger.warn(
          `Lead unique race for conversation ${conversation.id}; reloading existing open lead`,
        );
        const [lead] = await this.db.db
          .select()
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, organizationId),
              eq(leads.conversationId, conversation.id),
              eq(leads.isOpen, true),
              isNull(leads.deletedAt),
            ),
          )
          .limit(1);
        existingLead = lead || null;
      } else {
        this.logger.error(
          `Failed to auto-create lead for phone ${normalizedMsg.customerPhone}: ${err}`,
        );
      }
    }

    if (existingLead && (existingLead as any).__justCreated) {
      const channel =
        (existingLead as any).__createChannel ||
        normalizedMsg.channel ||
        'whatsapp';
      if ((existingLead as any).__returningDeal) {
        try {
          await this.escalationTaskService.onSuccessorDealOpened({
            organizationId,
            previousLeadId: existingLead.previousLeadId,
            newLeadId: existingLead.id,
            conversationId: conversation.id,
          });
        } catch (err) {
          this.logger.warn(
            `Failed to close prior-deal tasks after Deal #N spawn: ${err}`,
          );
        }
        delete (existingLead as any).__returningDeal;
      }
      // A new lead on an AI-active number is the AI's to open: a person comes in later, when the
      // chat really needs one (escalation, silence, a promise). Only a passive / disabled number,
      // where nobody answers otherwise, gets a human task on the first message (owner rule 2026-11-02).
      if (
        assignOwnerId &&
        (aiMode === 'passive' || aiMode === 'disabled') &&
        !normalizedMsg.fromMe &&
        !looksLikeAutoReply(normalizedMsg.content)
      ) {
        await this.escalationTaskService.onHumanOwnedActivity({
          organizationId,
          leadId: existingLead.id,
          conversationId: conversation.id,
          assignedUserId: assignOwnerId,
          leadName: existingLead.name || 'Lead',
          // The new lead's first message goes through the same gate: "Hi" alone opens no task.
          messageContent:
            (normalizedMsg.content || '').trim() || `[${normalizedMsg.type || 'media'}]`,
          messageMedia: isInboundMediaType(normalizedMsg.type)
            ? {
                mediaType: normalizedMsg.type,
                imageRef:
                  (normalizedMsg.type === 'image' &&
                  normalizedMsg.mediaUrl &&
                  !isTransientInboundMediaUrl(normalizedMsg.mediaUrl)
                    ? normalizedMsg.mediaUrl
                    : null) ||
                  extractWhatsappJpegThumbnailDataUrl(normalizedMsg.rawPayload) ||
                  null,
                pending: true,
              }
            : undefined,
        });
      }
      this.eventEmitter.emit('lead.created', {
        leadId: existingLead.id,
        organizationId,
        timestamp: new Date(),
        source: 'webhook_inbound',
        channel:
          channel === 'instagram' || channel === 'messenger' || channel === 'email'
            ? channel
            : 'whatsapp',
        providerInstanceId: normalizedMsg.providerInstanceId,
      });
      delete (existingLead as any).__justCreated;
      delete (existingLead as any).__createChannel;

      if (
        (channel === 'messenger' || channel === 'instagram') &&
        existingLead.phone &&
        !isPlatformSenderId(existingLead.phone)
      ) {
        const mergeResult =
          await this.socialWhatsAppMerge.maybeMergeAfterPhoneSet({
            organizationId,
            leadId: existingLead.id,
            previousPhone: null,
            newPhone: existingLead.phone,
            conversationId: conversation.id,
            forceSocial: true,
            originChannel: channel === 'instagram' ? 'instagram' : 'messenger',
            sendingUserId: normalizedMsg.fromMe ? ownerId : null,
          });
        if (
          mergeResult?.survivingConversationId &&
          mergeResult.survivingConversationId !== conversation.id
        ) {
          const [surviving] = await this.db.db
            .select()
            .from(conversations)
            .where(eq(conversations.id, mergeResult.survivingConversationId))
            .limit(1);
          if (surviving) conversation = surviving;
        }
      }
    } else if (
      existingLead &&
      (normalizedMsg.channel === 'messenger' ||
        normalizedMsg.channel === 'instagram')
    ) {
      const parsedForm = parseFacebookLeadFormMessage(
        normalizedMsg.content || '',
      );
      if (parsedForm) {
        const leadUpdates: { phone?: string; name?: string; updatedAt: Date } =
          { updatedAt: new Date() };

        if (
          parsedForm.phone &&
          shouldSyncPhoneToLead(existingLead.phone, parsedForm.phone)
        ) {
          leadUpdates.phone = parsedForm.phone;
        }

        if (
          parsedForm.fullName &&
          shouldReplaceLeadName(existingLead.name, parsedForm.fullName)
        ) {
          leadUpdates.name = parsedForm.fullName;
        }

        if (leadUpdates.phone || leadUpdates.name) {
          await this.db.db
            .update(leads)
            .set(leadUpdates)
            .where(eq(leads.id, existingLead.id));
        }

        if (leadUpdates.phone) {
          const mergeResult =
            await this.socialWhatsAppMerge.maybeMergeAfterPhoneSet({
              organizationId,
              leadId: existingLead.id,
              previousPhone: existingLead.phone,
              newPhone: leadUpdates.phone,
              conversationId: conversation.id,
              forceSocial: true,
              originChannel:
                normalizedMsg.channel === 'instagram'
                  ? 'instagram'
                  : 'messenger',
              sendingUserId: normalizedMsg.fromMe ? ownerId : null,
            });
          existingLead.phone = leadUpdates.phone;

          // Prefer WhatsApp talk thread for the rest of this inbound (message insert).
          if (
            mergeResult?.survivingConversationId &&
            mergeResult.survivingConversationId !== conversation.id
          ) {
            const [surviving] = await this.db.db
              .select()
              .from(conversations)
              .where(eq(conversations.id, mergeResult.survivingConversationId))
              .limit(1);
            if (surviving) {
              conversation = surviving;
            }
          }
        }
      }
    }

    if (existingLead) {
      // Keep lead ↔ conversation assignees aligned (either side may be set alone).
      const sync = await this.syncLeadConversationAssignees(this.db.db, {
        organizationId,
        conversation,
        lead: existingLead,
        fromMe: !!normalizedMsg.fromMe,
        ownerId: assignOwnerId,
        skipActivity: !!(existingLead as any).__ownerHandoff,
      });
      if (sync.wroteLead) {
        (existingLead as any).__ownerHandoff =
          sync.handoff || !!(existingLead as any).__ownerHandoff;
        (existingLead as any).__previousAssigneeId =
          sync.previousAssignedUserId ??
          (existingLead as any).__previousAssigneeId;
      }

      // Hydrate unreliable/placeholder from Evolution profile lookup or inbound pushName
      const hydrateName = !normalizedMsg.fromMe
        ? resolveInboundLeadName({
            fromMe: false,
            customerName: normalizedMsg.customerName,
          })
        : resolvedWaProfileName;
      if (
        hydrateName &&
        shouldReplaceLeadName(existingLead.name, hydrateName)
      ) {
        await this.db.db
          .update(leads)
          .set({ name: hydrateName, updatedAt: new Date() })
          .where(eq(leads.id, existingLead.id));
        existingLead.name = hydrateName;

        const seedName = personNameForExtractionSeed(hydrateName);
        if (seedName) {
          await this.seedContactNameOnLeadState(existingLead.id, seedName);
        }
      }

      // Phase 1: reset session-keeper touches + last-chance when customer replies (not their bot)
      if (!normalizedMsg.fromMe && !looksLikeAutoReply(normalizedMsg.content)) {
        const mem = {
          ...((existingLead.aiMemory || {}) as Record<string, unknown>),
        };
        const hadTouches = Number(mem.session_keeper_touch_count) > 0;
        const hadLastChance = Boolean(mem.session_keeper_last_chance_sent);
        if (hadTouches || hadLastChance) {
          await this.db.db
            .update(leads)
            .set({
              aiMemory: resetSessionKeeperMemory(mem),
              updatedAt: new Date(),
            })
            .where(eq(leads.id, existingLead.id));
        }
      }

      if (
        (aiMode === 'passive' || aiMode === 'disabled') &&
        !normalizedMsg.fromMe &&
        !guardState.held &&
        !looksLikeAutoReply(normalizedMsg.content) &&
        conversation.assignedUserId
      ) {
        await this.escalationTaskService.onHumanOwnedActivity({
          organizationId,
          leadId: existingLead.id,
          conversationId: conversation.id,
          assignedUserId: conversation.assignedUserId,
          leadName: existingLead.name || 'Lead',
          // Media without a caption arrives with empty content: judge it as "[image]" etc.
          messageContent:
            (normalizedMsg.content || '').trim() || `[${normalizedMsg.type || 'media'}]`,
          messageMedia: isInboundMediaType(normalizedMsg.type)
            ? {
                mediaType: normalizedMsg.type,
                imageRef:
                  (normalizedMsg.type === 'image' &&
                  normalizedMsg.mediaUrl &&
                  !isTransientInboundMediaUrl(normalizedMsg.mediaUrl)
                    ? normalizedMsg.mediaUrl
                    : null) ||
                  extractWhatsappJpegThumbnailDataUrl(normalizedMsg.rawPayload) ||
                  null,
                // Not saved yet; media ingest is queued right after the save below.
                pending: true,
              }
            : undefined,
        });
      }

      // Move open tasks when outbound phone handoff changed the assignee.
      if ((existingLead as any).__ownerHandoff && existingLead.assignedUserId) {
        const previousId =
          ((existingLead as any).__previousAssigneeId as string | null) || null;
        try {
          const nameById = new Map<string, string>();
          const ids = [
            existingLead.assignedUserId,
            ...(previousId ? [previousId] : []),
          ];
          const rows = await this.db.db
            .select({ id: users.id, name: users.name })
            .from(users)
            .where(inArray(users.id, ids));
          for (const row of rows) {
            nameById.set(row.id, row.name || 'Agent');
          }
          await this.escalationTaskService.onLeadReassign({
            organizationId,
            leadId: existingLead.id,
            conversationId: conversation.id,
            newAssigneeId: existingLead.assignedUserId,
            previousAssigneeId: previousId,
            newAssigneeName:
              nameById.get(existingLead.assignedUserId) || 'Instance owner',
            previousAssigneeName: previousId
              ? nameById.get(previousId) || null
              : null,
          });
        } catch (err) {
          this.logger.warn(
            `Failed to reassign open task on outbound owner handoff: ${err}`,
          );
        }
      }
      delete (existingLead as any).__ownerHandoff;
      delete (existingLead as any).__previousAssigneeId;
    }

    // Check for duplicate fromMe message (echo from webhook)
    if (normalizedMsg.fromMe) {
      const recentMessages = await this.db.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversation.id),
            eq(messages.senderType, 'user'),
            sql`created_at > NOW() - INTERVAL '60 seconds'`,
          ),
        );

      let isDuplicate = false;
      let matchedMessage = null;

      for (const msg of recentMessages) {
        if (isEchoOfCrmMessage(msg.content, normalizedMsg.content)) {
          isDuplicate = true;
          matchedMessage = msg;
          break;
        }
      }

      if (isDuplicate && matchedMessage) {
        const existingMeta =
          (matchedMessage.metadata as Record<string, unknown>) || {};
        const providerId = normalizedMsg.id;
        const nextMeta: Record<string, unknown> = { ...existingMeta };
        let changed = false;

        if (
          !existingMeta.sentBy &&
          conversation.assignedUserId &&
          matchedMessage.senderType === 'user' &&
          !this.isAutomatedMetaPageReply(normalizedMsg)
        ) {
          nextMeta.sentBy = conversation.assignedUserId;
          changed = true;
        }

        if (providerId) {
          if (!existingMeta.providerMessageId) {
            nextMeta.providerMessageId = providerId;
            changed = true;
          }
          if (!existingMeta.messageId) {
            nextMeta.messageId = providerId;
            changed = true;
          }
          const ids = Array.isArray(existingMeta.providerMessageIds)
            ? [...(existingMeta.providerMessageIds as string[])]
            : [];
          if (!ids.includes(providerId)) {
            ids.push(providerId);
            nextMeta.providerMessageIds = ids;
            changed = true;
          }
          if (
            !existingMeta.deliveryStatus ||
            existingMeta.deliveryStatus === 'pending'
          ) {
            nextMeta.deliveryStatus = 'sent';
            nextMeta.deliveryStatusAt = new Date().toISOString();
            delete nextMeta.deliveryError;
            changed = true;
          }
        }

        if (changed) {
          const [updated] = await this.db.db
            .update(messages)
            .set({
              metadata: nextMeta,
              updatedAt: new Date(),
            })
            .where(eq(messages.id, matchedMessage.id))
            .returning();
          if (updated) {
            return { conversation, message: updated };
          }
        }
        return { conversation, message: matchedMessage };
      }
    }

    // Email channel: keep the sender address on the lead (first one wins).
    if (existingLead && normalizedMsg.customerEmail && !existingLead.email) {
      try {
        await this.db.db
          .update(leads)
          .set({ email: normalizedMsg.customerEmail, updatedAt: new Date() })
          .where(eq(leads.id, existingLead.id));
        existingLead.email = normalizedMsg.customerEmail;
      } catch (err) {
        this.logger.warn(`Could not save email on lead ${existingLead.id}: ${err}`);
      }
    }

    const messageContent =
      normalizedMsg.content ||
      (normalizedMsg.type === 'image'
        ? '[Image]'
        : normalizedMsg.type === 'video'
          ? '[Video]'
          : normalizedMsg.type === 'audio'
            ? '[Audio]'
            : normalizedMsg.type === 'document'
              ? normalizedMsg.fileName || normalizedMsg.content || '[Document]'
              : `[${normalizedMsg.type}]`);

    const thumbnailDataUrl = isInboundMediaType(normalizedMsg.type)
      ? extractWhatsappJpegThumbnailDataUrl(normalizedMsg.rawPayload)
      : undefined;

    const baseMetadata = {
      providerInstanceId: normalizedMsg.providerInstanceId,
      messageId: normalizedMsg.id,
      channel: normalizedMsg.channel || 'whatsapp',
      parentMessageId: normalizedMsg.parentMessageId,
      replyContextMessageIds: normalizedMsg.replyContextMessageIds,
      ...(normalizedMsg.extraMetadata || {}),
      ...(normalizedMsg.referral
        ? {
            referral: {
              adId: normalizedMsg.referral.adId || null,
              adTitle: normalizedMsg.referral.adTitle || null,
              source: normalizedMsg.referral.source || null,
              type: normalizedMsg.referral.type || null,
              ref: normalizedMsg.referral.ref || null,
              postId: normalizedMsg.referral.postId || null,
            },
          }
        : {}),
      ...(isInboundMediaType(normalizedMsg.type)
        ? {
            mediaType: normalizedMsg.type,
            fileName: normalizedMsg.fileName,
            mimeType: normalizedMsg.mimeType,
            mediaIngestPending: true,
            mediaIngestFailed: false,
            mediaRetryPayload: normalizedMsg.rawPayload,
            mediaSource: normalizedMsg.mediaSource,
            ...(normalizedMsg.mediaUrl &&
            !isTransientInboundMediaUrl(normalizedMsg.mediaUrl)
              ? { mediaUrl: normalizedMsg.mediaUrl }
              : {}),
            ...(thumbnailDataUrl ? { thumbnailDataUrl } : {}),
          }
        : {}),
    };

    const isAutoReply =
      !normalizedMsg.fromMe &&
      !isInboundMediaType(normalizedMsg.type) &&
      looksLikeAutoReply(messageContent);

    const [savedMessage] = await this.db.db
      .insert(messages)
      .values({
        organizationId,
        conversationId: conversation.id,
        senderType: normalizedMsg.fromMe ? 'user' : 'customer',
        content: messageContent,
        metadata: {
          ...baseMetadata,
          ...(isAutoReply ? { [AUTO_REPLY_META_KEY]: true } : {}),
          ...(guardState.decision
            ? {
                [CLOSED_DEAL_GUARD_META_KEY]: {
                  action: guardState.held ? guardState.decision.action : 'open',
                  kind: guardState.decision.kind,
                  ...(guardState.decision.signal ? { signal: guardState.decision.signal } : {}),
                  leadId: existingLead?.id ?? null,
                },
              }
            : {}),
          ...(normalizedMsg.fromMe &&
          conversation.assignedUserId &&
          !this.isAutomatedMetaPageReply(normalizedMsg)
            ? { sentBy: conversation.assignedUserId }
            : {}),
          ...(this.isAutomatedMetaPageReply(normalizedMsg)
            ? { metaAiGenerated: true, sentBy: 'system' }
            : {}),
        },
        createdAt: normalizedMsg.timestamp,
      })
      .returning();

    // AI Agent lead context pack (spec §3.2): anything saved on the chat makes the cached pack stale.
    this.eventEmitter.emit(ASSISTANT_PACK_INVALIDATE_EVENT, {
      organizationId,
      leadId: conversation.activeLeadId ?? null,
      conversationId: conversation.id,
      reason: normalizedMsg.fromMe ? 'member_send' : 'inbound',
    });

    // Device / phone outbound that wasn't a CRM echo — float the inbox thread.
    // AI/system/followup echoes must not jump the conversation to the top.
    if (normalizedMsg.fromMe) {
      const isLikelyCrmAutomatedEcho = await this.hasRecentAutomatedCrmOutbound(
        conversation.id,
        messageContent,
      );
      const skipHumanAgentSideEffects =
        isLikelyCrmAutomatedEcho ||
        this.isAutomatedMetaPageReply(normalizedMsg);
      await this.db.db
        .update(conversations)
        .set({
          ...(skipHumanAgentSideEffects
            ? {}
            : withHumanInboxActivity(normalizedMsg.timestamp)),
          unreadCount: 0,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conversation.id));
      if (!skipHumanAgentSideEffects) {
        conversation.lastMessageAt = normalizedMsg.timestamp;
        conversation.lastHumanMessageAt = normalizedMsg.timestamp;
      }
      conversation.unreadCount = 0;
    } else if (!isAutoReply && this.shouldCountInboundUnread(normalizedMsg)) {
      const [bumped] = await this.db.db
        .update(conversations)
        .set({
          unreadCount: sql`${conversations.unreadCount} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conversation.id))
        .returning({ unreadCount: conversations.unreadCount });
      if (bumped) conversation.unreadCount = bumped.unreadCount;
    }

    // Media: enqueue async ingest so a hung CDN/Evolution download cannot block
    // message-processing (and thus AI replies). Worker retries until storageKey
    // is saved (or attempts exhausted).
    if (isInboundMediaType(normalizedMsg.type)) {
      try {
        await this.mediaIngestQueue.add(
          'ingest',
          {
            organizationId,
            conversationId: conversation.id,
            messageId: savedMessage.id,
            normalizedMessage: {
              ...normalizedMsg,
              // Ensure JSON-serializable timestamp for BullMQ
              timestamp:
                normalizedMsg.timestamp instanceof Date
                  ? normalizedMsg.timestamp.toISOString()
                  : normalizedMsg.timestamp,
            },
          },
          {
            jobId: queueJobId('media', normalizedMsg.id),
            priority: mediaIngestJobPriority(normalizedMsg.type),
            attempts: MEDIA_INGEST_MAX_ATTEMPTS,
            backoff: { type: 'exponential', delay: MEDIA_INGEST_BACKOFF_MS },
            removeOnComplete: { age: 3600 },
            removeOnFail: { age: 7 * 86400 },
          },
        );
      } catch (err: any) {
        this.logger.warn(
          `Failed to enqueue media ingest for message ${savedMessage.id}: ${err?.message || err}`,
        );
      }
    }

    if (guardState.decision && !normalizedMsg.fromMe) {
      await this.applyReopenGuardEffects({
        organizationId,
        conversation,
        lead: existingLead,
        decision: guardState.decision,
        settings: guardState.settings,
        held: guardState.held,
        messageContent,
      }).catch((err: any) =>
        this.logger.warn(`Reopen guard follow-up failed for ${conversation.id}: ${err?.message || err}`),
      );
    }

    // Debounce memory extraction job (5 min, at most 15 min / 12 customer messages) — do not block inbox emit.
    void (async () => {
      try {
        await requeueMemoryExtraction(
          this.memoryQueue,
          { conversationId: conversation.id, organizationId },
          {
            debounceMs: MEMORY_EXTRACT_DEBOUNCE_MS,
            countMessage: !normalizedMsg.fromMe,
            trigger: 'message',
          },
        );
      } catch (qErr) {
        this.logger.error(`Failed to queue memory extraction: ${qErr}`);
      }
    })();

    if (normalizedMsg.referral && !normalizedMsg.fromMe) {
      try {
        await this.metaAdsSyncService.upsertReferralAttribution({
          organizationId,
          leadId: existingLead?.id || conversation.activeLeadId || null,
          phone: existingLead?.phone || null,
          providerMessageId: normalizedMsg.id,
          referral: normalizedMsg.referral,
          createdTime: normalizedMsg.timestamp,
          // Messenger / Instagram ad chat: Page (or IG account) id + the person's scoped id, for
          // Conversions API business-messaging events.
          messaging: {
            channel: (normalizedMsg as any).channel ?? null,
            pageId: (normalizedMsg as any).rawPayload?.recipient?.id ?? null,
            userId: normalizedMsg.customerPhone ?? null,
          },
        });
      } catch (err: any) {
        this.logger.warn(
          `Failed to persist Meta ad referral attribution: ${err?.message || err}`,
        );
      }
    }

    // DoubleTick marks a chat that started from a click-to-WhatsApp ad with isCTWA even when it
    // sends no referral object: the lead's source is still the Meta ad.
    const rawCtwa = (normalizedMsg as any).rawPayload?.isCTWA === true || (normalizedMsg as any).rawPayload?.isCtwa === true;
    if (!normalizedMsg.referral && rawCtwa && !normalizedMsg.fromMe) {
      const adLeadId = newlyCreatedLeadId || existingLead?.id || conversation.activeLeadId;
      if (adLeadId) await this.metaAdsSyncService.applyAdMatchToLead(adLeadId, 'meta_ctwa').catch(() => undefined);
    }

    // A tracked post/website link ("ref P7K2Q" in the customer's message): first-touch
    // attribution, so marketing is measured by the enquiries and sales it starts.
    if (!normalizedMsg.fromMe && this.marketingLinks) {
      await this.marketingLinks.attributeFromMessage({
        organizationId,
        leadId:
          newlyCreatedLeadId || existingLead?.id || conversation.activeLeadId,
        text: messageContent,
        isNewLead: Boolean(newlyCreatedLeadId),
      });
    }

    // Lead Routing Rules for a lead this customer message just created (after the ad
    // referral above, so Meta ad sources are already set). Never blocks the inbox.
    if (newlyCreatedLeadId && !normalizedMsg.fromMe) {
      void this.leadRouting.onLeadCreated(organizationId, newlyCreatedLeadId);
    }

    // fromMe that wasn't matched as a CRM duplicate: either a real phone
    // reply, or an unmatched system/followup/holding echo. Never treat
    // automated CRM outbounds as human agent replies (that closed escalation
    // tasks while AI stayed paused).
    if (normalizedMsg.fromMe) {
      const isLikelyCrmAutomatedEcho = await this.hasRecentAutomatedCrmOutbound(
        conversation.id,
        savedMessage.content,
      );
      const skipHumanAgentSideEffects =
        isLikelyCrmAutomatedEcho ||
        this.isAutomatedMetaPageReply(normalizedMsg);

      // A Messenger / Instagram echo can land on a chat whose lead now lives on another chat
      // (merged into WhatsApp) — fall back to the chat's active lead so its tasks still close.
      const repliedLeadId = existingLead?.id || conversation.activeLeadId || null;
      if (repliedLeadId && !skipHumanAgentSideEffects) {
        // "Promise detected" task + closing a kept promise (inbox/utils/promise-task.util.ts).
        // Phone replies carry no CRM user: the chat's (or lead's) owner is the one who wrote.
        const promiseEvt: TeamOutboundMessageEvent = {
          organizationId,
          conversationId: conversation.id,
          leadId: repliedLeadId,
          userId: conversation.assignedUserId || existingLead?.assignedUserId || null,
          messageId: savedMessage.id,
          content: savedMessage.content || '',
          metadata: (savedMessage.metadata as Record<string, unknown>) || {},
          at: new Date(savedMessage.createdAt || Date.now()).toISOString(),
        };
        this.eventEmitter.emit(TEAM_OUTBOUND_MESSAGE_EVENT, promiseEvt);
        try {
          await this.escalationTaskService.onAgentAction(
            organizationId,
            repliedLeadId,
            'agent_replied',
          );
        } catch (err) {
          this.logger.warn(
            `Failed to auto-complete task on fromMe webhook: ${err}`,
          );
        }
      }

      // Soft-pause AI when a human replies from the connected WhatsApp phone.
      // Skip CRM automated echoes and Meta Page Axon / ai_generated auto-replies.
      if (!skipHumanAgentSideEffects) {
        const [freshConv] = await this.db.db
          .select()
          .from(conversations)
          .where(eq(conversations.id, conversation.id))
          .limit(1);
        if (freshConv) {
          await this.softPauseAiAfterDeviceReply(organizationId, freshConv);
        }
      }
    }

    return { conversation, message: savedMessage };
  }

  /** Skip unread for Evolution/DoubleTick history dumps of already-seen chats. */
  private shouldCountInboundUnread(normalizedMsg: NormalizedMessage): boolean {
    if (normalizedMsg.fromMe) return false;
    const raw = normalizedMsg.timestamp;
    const ts =
      raw instanceof Date ? raw.getTime() : raw ? new Date(raw).getTime() : NaN;
    if (!Number.isFinite(ts)) return true;
    return Date.now() - ts < 10 * 60 * 1000;
  }

  private async findMessageByProviderId(
    conversationId: string,
    providerId: string,
  ) {
    const id = String(providerId || '').trim();
    if (!id) return null;
    const [row] = await this.db.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          sql`(
            ${messages.metadata}->>'providerMessageId' = ${id}
            OR ${messages.metadata}->>'messageId' = ${id}
            OR coalesce(${messages.metadata}->'providerMessageIds', '[]'::jsonb)
              @> ${JSON.stringify([id])}::jsonb
          )`,
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /**
   * Evolution echoes CRM holding/AI/follow-up sends as fromMe. Only treat the
   * webhook as an echo when the body matches a recent automated outbound —
   * a real phone reply in the same 90s window (typical after "agent will
   * connect shortly") must still complete the open task.
   */
  private isAutomatedMetaPageReply(normalizedMsg: NormalizedMessage): boolean {
    const channel = String(normalizedMsg.channel || '').toLowerCase();
    if (channel !== 'messenger' && channel !== 'instagram') return false;
    return isMetaPlatformAutomatedReply(normalizedMsg.rawPayload);
  }

  private async hasRecentAutomatedCrmOutbound(
    conversationId: string,
    fromMeContent: string,
  ): Promise<boolean> {
    const rows = await this.db.db
      .select({ content: messages.content })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'user'),
          sql`created_at > NOW() - INTERVAL '90 seconds'`,
          sql`(
            coalesce(metadata->>'sentBy', '') IN ('system', 'system_agent')
            OR coalesce(metadata->>'isFollowup', '') = 'true'
            OR coalesce(metadata->>'isEscalationHolding', '') = 'true'
          )`,
        ),
      )
      .limit(8);
    if (rows.length === 0) return false;
    return fromMeLooksLikeCrmAutomatedEcho(
      fromMeContent,
      rows.map((r) => r.content),
    );
  }

  /** Org instance + teammate numbers — inbound/outbound on these must not create CRM leads. */
  private loadOrgInternalPhones(organizationId: string): Promise<string[]> {
    return loadOrgInternalPhones(this.db.db, organizationId);
  }

  /**
   * Find a blocked conversation for this inbound sender, including threads that
   * were soft-deleted as part of block (they leave inbox but must stay blocked).
   * Matches exact customer_phone, last-10 digits for real phones, and social
   * PSID via lead.ai_memory.social_sender_id (deleted leads included).
   */
  private async findBlockedConversationForInbound(
    db: any,
    organizationId: string,
    customerPhone: string,
  ): Promise<typeof conversations.$inferSelect | null> {
    const [exact] = await db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.customerPhone, customerPhone),
          isNotNull(conversations.blockedAt),
        ),
      )
      .orderBy(desc(conversations.blockedAt))
      .limit(1);
    if (exact) return exact;

    if (!isPlatformSenderId(customerPhone)) {
      const last10 = normalizePhoneNumber(customerPhone).slice(-10);
      if (last10.length === 10) {
        const [byDigits] = await db
          .select()
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, organizationId),
              isNotNull(conversations.blockedAt),
              sql`length(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g')) BETWEEN 10 AND 13`,
              sql`right(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g'), 10) = ${last10}`,
            ),
          )
          .orderBy(desc(conversations.blockedAt))
          .limit(1);
        if (byDigits) return byDigits;
      }
      return null;
    }

    const [viaSocial] = await db
      .select({
        conversation: conversations,
      })
      .from(leads)
      .innerJoin(conversations, eq(conversations.id, leads.conversationId))
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNotNull(conversations.blockedAt),
          sql`${leads.aiMemory}->>'social_sender_id' = ${customerPhone}`,
        ),
      )
      .orderBy(desc(conversations.blockedAt))
      .limit(1);
    return viaSocial?.conversation || null;
  }

  /**
   * Latest lead on this thread, else same-phone history. Used so fromMe / Future
   * keep the existing deal instead of opening Deal #N.
   */
  /**
   * After the message is saved: a held message is logged on the closed deal; an unclear one gets
   * the Review label + one low-priority task; 3+ greeting / media-only holds in 14 days tag the
   * chat Greeting Sender (Fix 3); a requirement takes that tag off again.
   */
  private async applyReopenGuardEffects(params: {
    organizationId: string;
    conversation: typeof conversations.$inferSelect;
    lead: typeof leads.$inferSelect | null;
    decision: ReopenGuardDecision;
    settings: ReopenGuardSettings | null;
    held: boolean;
    messageContent: string;
  }): Promise<void> {
    const { organizationId, conversation, lead, decision, held } = params;
    let tagGreetingSender = false;

    if (held && lead) {
      await this.db.db.insert(leadActivities).values({
        organizationId,
        leadId: lead.id,
        type: 'reopen_guard_held',
        description:
          decision.kind === 'greeting'
            ? 'Customer sent a greeting on a closed deal — no new deal opened, no AI reply.'
            : decision.kind === 'media_only'
              ? 'Customer sent media without a caption on a closed deal — no new deal opened, no AI reply.'
              : 'Customer wrote on a closed deal without a clear requirement — no new deal opened; marked for review.',
        metadata: {
          conversationId: conversation.id,
          kind: decision.kind,
          action: decision.action,
          message: params.messageContent.slice(0, 200),
        },
      });
      if (decision.action === 'review') {
        await this.escalationTaskService.onClosedDealReviewNeeded({
          organizationId,
          leadId: lead.id,
          conversationId: conversation.id,
          assignedUserId: conversation.assignedUserId || lead.assignedUserId,
          leadName: lead.name || 'Lead',
          messageContent: params.messageContent,
          kind: decision.kind,
        });
      }
    }

    if (
      held &&
      (decision.kind === 'greeting' || decision.kind === 'media_only') &&
      !hasLabel(conversation.labels, GREETING_SENDER_LABEL)
    ) {
      const windowDays = params.settings?.greetingSenderWindowDays ?? DEFAULT_GREETING_SENDER_WINDOW_DAYS;
      const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);
      const recent = await this.db.db
        .select({
          kind: sql<string | null>`${messages.metadata}->${CLOSED_DEAL_GUARD_META_KEY}->>'kind'`,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversation.id),
            eq(messages.senderType, 'customer'),
            isNull(messages.deletedAt),
            gte(messages.createdAt, since),
            sql`${messages.metadata} ? ${CLOSED_DEAL_GUARD_META_KEY}`,
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(50);
      tagGreetingSender = shouldTagGreetingSender(
        recent.map((r) => r.kind as ReopenGuardKind | null),
        params.settings?.greetingSenderMinHolds,
      );
    }

    const labels = guardLabelsAfter(conversation.labels, { held, action: decision.action, tagGreetingSender });
    const before = Array.isArray(conversation.labels) ? conversation.labels : [];
    if (labels.length !== before.length || labels.some((l, i) => l !== before[i])) {
      await this.db.db
        .update(conversations)
        .set({ labels, updatedAt: new Date() })
        .where(eq(conversations.id, conversation.id));
      conversation.labels = labels;
      if (tagGreetingSender) {
        this.logger.log(`Reopen guard: tagged ${conversation.id} ${GREETING_SENDER_LABEL}`);
      }
    }
  }

  private async findContinuablePriorLead(
    tx: any,
    organizationId: string,
    conversationId: string,
    customerPhone?: string | null,
  ): Promise<{
    lead: typeof leads.$inferSelect;
    stageKind: ClosedDealStageKind;
  } | null> {
    const [onThread] = await tx
      .select({
        lead: leads,
        stageKind: leadStages.kind,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          eq(leads.organizationId, organizationId),
          eq(leads.conversationId, conversationId),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(leads.dealSequence), desc(leads.updatedAt))
      .limit(1);
    if (onThread?.lead) {
      return {
        lead: onThread.lead,
        stageKind: (onThread.stageKind as ClosedDealStageKind) || null,
      };
    }

    if (!customerPhone || isPlatformSenderId(customerPhone)) return null;
    const phoneDigits = normalizePhoneNumber(customerPhone);
    if (phoneDigits.length < 10) return null;
    const last10 = phoneDigits.slice(-10);

    const [byPhone] = await tx
      .select({
        lead: leads,
        stageKind: leadStages.kind,
      })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          sql`regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${'%' + last10}`,
        ),
      )
      .orderBy(desc(leads.dealSequence), desc(leads.updatedAt))
      .limit(1);
    if (!byPhone?.lead) return null;
    return {
      lead: byPhone.lead,
      stageKind: (byPhone.stageKind as ClosedDealStageKind) || null,
    };
  }

  /**
   * WhatsApp chatting JID wins over a form-declared number on the lead row.
   * Previous real phone is kept in extractedData so it is not lost.
   */
  private async syncLeadPhoneToChattingNumber(
    tx: any,
    lead: typeof leads.$inferSelect,
    customerPhone: string | null | undefined,
    /** Inbound WhatsApp id: always carries its own country code. */
    customerSentIt = false,
  ): Promise<typeof leads.$inferSelect> {
    if (!customerPhone || isPlatformSenderId(customerPhone)) return lead;
    const chatting = normalizePhoneNumber(customerPhone);
    if (chatting.length < 10) return lead;
    if (!shouldSyncPhoneToLead(lead.phone, chatting)) return lead;

    const previous = coerceRealPhoneString(lead.phone);
    if (previous && normalizePhoneNumber(previous) !== chatting) {
      await this.preserveDeclaredPhoneOnLeadStateTx(tx, lead.id, previous);
    }

    // Compare on the local form above, but store WITH the country code so the
    // lead never looks foreign (bare 10 digits → "non +91" to the AI/Validate).
    const stored =
      (customerSentIt && storedPhoneWithOwnCode(customerPhone.replace(/\D/g, ''))) ||
      toStoredLeadPhone(customerPhone) ||
      chatting;
    const [updated] = await tx
      .update(leads)
      .set({ phone: stored, updatedAt: new Date() })
      .where(eq(leads.id, lead.id))
      .returning();
    return updated || { ...lead, phone: stored };
  }

  private async preserveDeclaredPhoneOnLeadStateTx(
    tx: any,
    leadId: string,
    previousPhone: string,
  ): Promise<void> {
    const [state] = await tx
      .select({
        id: leadStates.id,
        extractedData: leadStates.extractedData,
      })
      .from(leadStates)
      .where(eq(leadStates.leadId, leadId))
      .limit(1);

    const existing = (state?.extractedData || {}) as Record<string, unknown>;
    if (extractPhoneFromExtractedData(existing)) return;

    const nextData = {
      ...existing,
      phone: normalizePhoneNumber(previousPhone),
    };
    if (state) {
      await tx
        .update(leadStates)
        .set({ extractedData: nextData, updatedAt: new Date() })
        .where(eq(leadStates.id, state.id));
    } else {
      await tx.insert(leadStates).values({
        leadId,
        extractedData: nextData,
      });
    }
  }

  /** Seed contact_name into lead_states when we have a reliable person name. */
  private async seedContactNameOnLeadState(
    leadId: string,
    contactName: string,
  ): Promise<void> {
    try {
      const [state] = await this.db.db
        .select({
          id: leadStates.id,
          extractedData: leadStates.extractedData,
        })
        .from(leadStates)
        .where(eq(leadStates.leadId, leadId))
        .limit(1);

      const existing = (state?.extractedData || {}) as Record<string, unknown>;
      const current = existing.contact_name;
      if (
        typeof current === 'string' &&
        current.trim() &&
        !shouldReplaceLeadName(String(current), contactName)
      ) {
        return;
      }

      const nextData = { ...existing, contact_name: contactName };
      if (state) {
        await this.db.db
          .update(leadStates)
          .set({ extractedData: nextData, updatedAt: new Date() })
          .where(eq(leadStates.id, state.id));
      } else {
        await this.db.db.insert(leadStates).values({
          leadId,
          extractedData: nextData,
        });
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to seed contact_name for lead ${leadId}: ${err?.message || err}`,
      );
    }
  }

  /**
   * Soft auto-pause (same window as inbox Pause / inbox reply) when the agent
   * messages from the Evolution-connected WhatsApp device.
   */
  private async softPauseAiAfterDeviceReply(
    organizationId: string,
    conversation: typeof conversations.$inferSelect,
  ): Promise<void> {
    try {
      const agentUserId =
        conversation.assignedUserId || conversation.aiPausedBy || null;

      if (conversation.aiStatus === 'active') {
        await this.inboxService.autoPauseForAgentReply(
          organizationId,
          conversation.id,
          agentUserId,
        );
      } else if (
        conversation.aiStatus === 'paused_by_human' &&
        conversation.aiAutoResumeAt
      ) {
        await this.inboxService.extendAutoResumeWindow(
          organizationId,
          conversation.id,
          agentUserId,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Soft pause after WhatsApp device reply failed for ${conversation.id}: ${err}`,
      );
    }
  }

  /**
   * Before attaching a WA inbound to a lead: if an open Messenger/IG lead
   * already has this JID or form phone on a PSID thread, merge now.
   */
  private async mergeSocialTwinBeforeWhatsAppAttach(
    organizationId: string,
    customerPhone: string,
    sendingUserId?: string | null,
    formPhone?: string | null,
  ): Promise<void> {
    const phoneDigits = normalizePhoneNumber(customerPhone);
    const jidLast10 =
      phoneDigits.length >= 10 ? phoneDigits.slice(-10) : null;
    const formDigits = formPhone ? normalizePhoneNumber(formPhone) : '';
    const formLast10 =
      formDigits.length >= 10 ? formDigits.slice(-10) : null;
    const keys = [...new Set([jidLast10, formLast10].filter(Boolean))] as string[];
    if (keys.length === 0) return;

    const keyList = sql.join(
      keys.map((k) => sql`${k}`),
      sql`, `,
    );

    // Only a lead on a social (PSID) chat can be merged. Matching phones
    // across every lead on every inbound was a full leads + lead_states scan
    // (~30s on 75k leads); narrow to the org's few social chats first.
    const socialIds = await this.socialChatIdsFor(organizationId);
    if (socialIds.length === 0) return;

    const candidates = await this.db.db
      .select({
        leadId: leads.id,
        conversationId: leads.conversationId,
        customerPhone: conversations.customerPhone,
      })
      .from(leads)
      .innerJoin(conversations, eq(conversations.id, leads.conversationId))
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(
        and(
          eq(leads.organizationId, organizationId),
          inArray(leads.conversationId, socialIds),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
          isNull(conversations.deletedAt),
          or(
            sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) IN (${keyList})`,
            sql`right(regexp_replace(coalesce(${leadStates.extractedData}->>'phone', ''), '[^0-9]', '', 'g'), 10) IN (${keyList})`,
            sql`right(regexp_replace(coalesce(${leadStates.extractedData}->>'mobileNumber', ''), '[^0-9]', '', 'g'), 10) IN (${keyList})`,
            sql`right(regexp_replace(coalesce(${leadStates.extractedData}->>'phoneNumber', ''), '[^0-9]', '', 'g'), 10) IN (${keyList})`,
          ),
        ),
      )
      .limit(8);

    for (const row of candidates) {
      if (!row.conversationId || !isPlatformSenderId(row.customerPhone)) {
        continue;
      }
      await this.socialWhatsAppMerge.mergeSocialLeadOntoWhatsAppPhone({
        organizationId,
        leadId: row.leadId,
        phone: customerPhone,
        forceSocial: true,
        sendingUserId: sendingUserId || undefined,
      });
      break;
    }
  }

  /** Chats whose customer id is a Messenger/IG PSID (see isPlatformSenderId). */
  private async socialChatIdsFor(organizationId: string): Promise<string[]> {
    const cached = this.socialChatIds.get(organizationId);
    if (cached && Date.now() - cached.at < 60_000) return cached.ids;
    const rows = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          // Cheap guards first; same rule as isPlatformSenderId.
          sql`length(${conversations.customerPhone}) >= 14`,
          sql`${conversations.customerPhone} NOT LIKE '+%'`,
          sql`length(regexp_replace(${conversations.customerPhone}, '[^0-9]', '', 'g')) BETWEEN 14 AND 20`,
        ),
      );
    const ids = rows.map((r) => r.id);
    this.socialChatIds.set(organizationId, { at: Date.now(), ids });
    return ids;
  }

  /**
   * After attach/merge, write the same assignee on lead and conversation.
   * An instance owner always wins (inbound and outbound). Handoff logging uses
   * the lead's pre-sync assignee because the conversation row may already have
   * been flipped to owner earlier in this request.
   */
  private async syncLeadConversationAssignees(
    db: any,
    params: {
      organizationId: string;
      conversation: { id: string; assignedUserId: string | null };
      lead: { id: string; assignedUserId: string | null };
      fromMe: boolean;
      ownerId: string | null;
      skipActivity?: boolean;
    },
  ): Promise<{
    assignee: string | null;
    handoff: boolean;
    previousAssignedUserId: string | null;
    wroteLead: boolean;
  }> {
    const previousAssignedUserId =
      params.lead.assignedUserId ?? params.conversation.assignedUserId ?? null;
    const decision = resolvePassiveMessageAssignee({
      fromMe: params.fromMe,
      ownerId: params.ownerId,
      conversationAssignedUserId: params.conversation.assignedUserId,
      leadAssignedUserId: params.lead.assignedUserId,
    });
    const assignee = decision.assignee;
    const { writeLead, writeConversation } = assigneesNeedWrite({
      conversationAssignedUserId: params.conversation.assignedUserId,
      leadAssignedUserId: params.lead.assignedUserId,
      target: assignee,
    });
    if (!assignee || (!writeLead && !writeConversation)) {
      return {
        assignee,
        handoff: false,
        previousAssignedUserId,
        wroteLead: false,
      };
    }

    await writeSyncedAssignees(db, {
      leadId: writeLead ? params.lead.id : null,
      conversationId: writeConversation ? params.conversation.id : null,
      assignee,
    });
    if (writeLead) params.lead.assignedUserId = assignee;
    if (writeConversation) params.conversation.assignedUserId = assignee;

    const handoff = decision.handoff;

    if (writeLead && !params.skipActivity) {
      await db.insert(leadActivities).values({
        organizationId: params.organizationId,
        leadId: params.lead.id,
        type: handoff ? 'assignment' : 'lead_assigned',
        description: handoff
          ? params.fromMe
            ? 'Outbound handoff: lead reassigned to instance owner (agent messaged from phone).'
            : 'Inbound handoff: lead reassigned to instance owner (customer messaged this number).'
          : 'Lead automatically assigned to instance owner.',
        metadata: {
          source: handoff
            ? params.fromMe
              ? 'passive_outbound_owner_handoff'
              : 'instance_inbound_owner_handoff'
            : 'instance_owner',
          assignedUserId: assignee,
          previousAssignedUserId,
          fromMe: params.fromMe,
        },
      });
    }

    return {
      assignee,
      handoff,
      previousAssignedUserId,
      wroteLead: writeLead,
    };
  }
}
