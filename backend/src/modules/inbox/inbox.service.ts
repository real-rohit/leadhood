import { canAccessVendors } from '../vendors/vendor-access.util.js';
import { attachVendorSources } from '../vendors/vendor-product-source.util.js';
import { orgAppUrl } from '../app-domains/app-domain.service.js';
import { recordAiMistake, takeoverMistakeInput } from '../ai/utils/ai-mistakes.util.js';
import { createHash } from 'crypto';
import { physicalConnectedCallSql } from '../agent-reports/agent-reports-advanced.metrics.js';
import { sameRecordingCall } from './utils/call-recording-call-identity.util.js';
import {
  TEAM_OUTBOUND_MESSAGE_EVENT,
  type TeamOutboundMessageEvent,
} from './utils/promise-task.util.js';
import { unsafeTemplateValuesReason } from '../evolution/utils/whatsapp-template.util.js';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { LEAD_CONTEXT_CHANGED, type LeadContextChangedEvent } from '../ai/constants/lead-context-events.js';
import { emitCallTranscribed } from '../agent-reports/call-transcribed.util.js';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  Logger,
  BadRequestException,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common';
import {
  eq,
  and,
  or,
  like,
  desc,
  isNull,
  isNotNull,
  sql,
  lt,
  gt,
  gte,
  lte,
  inArray,
  ne,
  type SQL,
} from 'drizzle-orm';
import {
  effectiveLeadSourceSql,
  isNonChannelLeadSource,
} from '../leads/utils/lead-source.util.js';
import {
  assignedUserCondition,
  canAccessAssignedUser,
  isAgent,
  RequestScope,
  resolveTeamDataScope,
  sqlAssignedToTeam,
} from '../../core/auth/rbac/scope.util.js';
import { asUserUuid } from '../../shared/utils/as-user-uuid.util.js';
import { assertCanReassign } from '../../core/auth/rbac/reassign.util.js';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  PG_LOCK_NOT_AVAILABLE,
  pgErrorCode,
} from '../../core/database/pg-timeout.util.js';
import { parseOutboundMessageContent, safeOutboundCustomerText } from './utils/parse-outbound-content.util.js';
import { withHumanInboxActivity } from './utils/human-inbox-activity.util.js';
import { isUnreadOnly, withUnreadOnly } from './utils/inbox-unread.util.js';
import { applyContactBlock } from './utils/block-contact-rows.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import { appendLedgerEvent } from '../ledger/ledger-outbox.util.js';
import {
  leads,
  leadActivities,
  leadStages,
  leadStates,
  leadFollowups,
} from '../../core/database/schema/leads.js';
import { customers } from '../../core/database/schema/customers.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { agentPhoneCallEvents } from '../../core/database/schema/agent_phone_call_events.js';
import {
  MISSING_FILTER_VALUE,
  phoneCallingCodeSql,
} from '../leads/utils/phone-country.util.js';
import {
  nurtureChannelSettings,
  nurtureSegments,
} from '../../core/database/schema/nurture.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { resolveEscalationSla } from '../escalations/escalation-sla.util.js';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { NotificationsService } from '../notifications/notifications.service.js';
import { EventBusService } from '../../core/events/event-bus.service.js';
import { users } from '../../core/database/schema/users.js';
import { isAnyOrgInternalPhone } from '../leads/utils/org-internal-phones.loader.js';
import * as schema from '../../core/database/schema/index.js';
import { EscalationDiagnosisService } from '../ai/services/escalation-diagnosis.service.js';
import { RuntimeStateService } from '../ai/services/lead-runtime/runtime-state.service.js';
import { resolveInstanceAiMode } from '../../shared/utils/instance-ai-mode.util.js';
import {
  EscalationCategory,
  HumanDiagnosis,
} from '../ai/constants/escalation-category.js';
import {
  buildAgentEscalationWhatsAppPayload,
  buildAgentFollowUpWhatsAppPayload,
  buildAgentStaleFollowUpPayload,
  buildAgentUrgentReminderPayload,
  formatHumanDuration,
  parseOutboundMessageText,
} from './utils/agent-escalation-whatsapp.util.js';
import {
  fillOutboundSendAudit,
  outboundContentPreview,
  type OutboundSendAudit,
} from './utils/outbound-send-audit.util.js';
import { resolveChannelFromInstance } from './utils/active-send-channel.util.js';
import {
  inferOutboundDocumentMediaType,
  inferOutboundMediaType,
  normalizeMediaContentForPersistence,
  resolveOutboundMediaRef,
} from '../../infrastructure/storage/media-url.util.js';
import {
  isPlaygroundDummyInstance,
  isPlaygroundProviderInstanceId,
} from '../playground/playground.util.js';
import {
  phoneDigitsForSearch,
  resolveCustomerWaMeUrl,
  isPlatformSenderId,
  normalizeDefaultCountryCode,
  resolvePhoneForWhatsAppBridge,
} from '../leads/utils/phone.util.js';
import { LeadRoutingService } from '../leads/routing/lead-routing.service.js';
import { LeadsService } from '../leads/leads.service.js';
import { humanLabelToSegmentSlug, isRejected } from '../nurture/utils/segment-decision.util.js';
import { segmentPlaybooks } from '../../core/database/schema/business_rules.js';
import { SocialWhatsAppMergeService } from '../leads/services/social-whatsapp-merge.service.js';
import {
  buildInboxWhatsAppBridgeFields,
  planInboxWhatsAppOverride,
  shouldClearInstanceOnSocialWhatsAppRelink,
} from './utils/inbox-social-wa-send.util.js';
import {
  CONVERSATION_LEAD_LOCK_NS,
  isPgUniqueViolation,
} from '../leads/utils/conversation-lead-lock.util.js';
import {
  leadOriginChannelCond,
  leadOriginIndiaMartCond,
  leadOriginInstanceCond,
  leadOriginMessagesSubquery,
} from '../leads/utils/lead-origin-filter.util.js';
import { parseFiltersParam } from '../leads/filter/lead-filter.util.js';
import { LeadFilterSqlBuilder } from '../leads/filter/lead-filter-sql.builder.js';
import { LeadFilterCatalogService } from '../leads/filter/lead-filter-catalog.service.js';
import { LeadInsightCanonicalizerService } from '../leads/filter/lead-insight-canonicalizer.service.js';
import { buildEscalationHoldingMessage } from '../ai/utils/escalation-holding-message.util.js';
import { AgentGuidanceService } from '../ai/services/escalation-arbiter/agent-guidance.service.js';
import { EscalationReminderService } from './services/escalation-reminder.service.js';
import {
  AiAutoResumeService,
  DEFAULT_AGENT_REPLY_PAUSE_MS,
} from './services/ai-auto-resume.service.js';
import { AgentNotifyActivityService } from './services/agent-notify-activity.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { EscalationRoutingService } from '../organizations/escalation-routing.service.js';
import { isAgentWhatsAppNotificationsEnabled } from '../organizations/agent-whatsapp-notifications.util.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { PhoneCallEventsService } from '../agent-reports/phone-call-events.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import {
  shouldCreateHumanCollabTask,
  isSilenceMutePause,
} from '../ai/utils/phase3-collab-task.util.js';
import {
  isCustomerOptOutMessage,
  isOptOutPause,
} from '../ai/utils/customer-opt-out.util.js';
import { bridgeAgentNoteToAdminHints } from '../ai/utils/agent-note-bridge.util.js';
import { isAgentReplySoftPauseReason } from './utils/soft-agent-reply-pause.util.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { tagsFromLabelsUpdate } from '../../shared/utils/labels-tags-sync.util.js';
import {
  DEFAULT_QUICK_NOTES,
  canCreateTags,
  keepAllowedTags,
  normalizeQuickNotes,
} from '../../shared/utils/tag-governance.util.js';
import { writeSyncedAssignees } from '../../shared/utils/assignee-sync.util.js';
import { WhatsappInstancesService } from '../evolution/services/whatsapp-instances.service.js';
import {
  contentContainsChatEmoji,
  sanitizeOutboundChatContent,
  stripChatEmojis,
} from './utils/chat-emoji.util.js';
import {
  looksLikeMobileTail,
  phonesMatch,
  phoneTail10,
  UNMATCHED_CALL_VAULT_PREFIX,
  digitsOnly,
  truthPhoneFromRecordingMeta,
  unmatchedCallVaultPhone,
  isUnmatchedCallVaultPhone,
} from './utils/call-recording-phone.util.js';
import { canReviewNonCrmRecordings } from '../../shared/policies/non-crm-recordings.policy.js';
import { probeAudioDurationSeconds } from '../../shared/utils/audio-duration.util.js';
import {
  callAudioContentHash,
  callImportIdentityKeys,
} from './utils/call-import-identity.util.js';
import {
  loadOrgTimezone,
  sqlTzLiteral,
  zonedDayStart,
} from '../../shared/utils/org-timezone.util.js';
import {
  parseClientBoundary,
  parseClientDateTime,
} from '../../shared/utils/client-datetime.util.js';
import {
  shouldReplaceImportedAudio,
  storedAudioBytesFromMeta,
  storedContentHashFromMeta,
} from './utils/call-recording-replace.util.js';
import { LeadFieldsService } from '../leads/lead-fields/lead-fields.service.js';
import {
  cityKeySql,
  INBOX_CITY_FACET_LIMIT,
  leadCityValueSql,
  normalizeCityKey,
  tidyCityLabelSql,
} from './utils/inbox-city.util.js';
import { agentLeadSummaryText } from '../leads/utils/agent-lead-summary.util.js';
import {
  followupDueCondition,
  loadLatestLeadTasks,
  loadNextLeadFollowups,
  parseFollowupDue,
  type InboxLatestTask,
  type InboxNextFollowup,
} from './utils/inbox-latest-task.util.js';
import { AiStopLabelsService } from './ai-stop-labels/ai-stop-labels.service.js';
import {
  AWAITING_MEDIA,
  INBOUND_MEDIA_SETTLED_EVENT,
  cleanIgnoreWords,
  DEFAULT_IGNORE_WORDS,
  resolveAckTaskOnlyAfterQuestion,
  resolveIgnoreWords,
} from '../tasks/utils/paused-reply-gate.util.js';
import {
  filledFormCondition,
  isVisitFormSql,
} from '../operations/forms/form-lead-link.util.js';

import {
  VENDOR_DETECTED_EVENT,
  firstVendorLabel,
  type VendorDetectedEvent,
} from '../vendors/vendor-guard.js';
import {
  ASSISTANT_HANDOFF_REMIND_EVENT,
  ASSISTANT_LEAD_HANDOFF_EVENT,
  ASSISTANT_PACK_INVALIDATE_EVENT,
  customerReplyInlineDelivery,
  type AssistantHandoffRemindEvent,
  type AssistantLeadHandoffEvent,
  type AssistantPackInvalidateEvent,
} from '../assistant/assistant-events.js';
import { readLeadAggregation } from '../leads/utils/lead-aggregation.util.js';

/** aiPauseReason prefix for a stop-label pause (so removing the label resumes only those). */
export const STOP_LABEL_PAUSE_PREFIX = 'Label "';

/**
 * A jsonb array column as something jsonb_array_elements* can always read: SQL NULL, JSON null,
 * a string or an object becomes '[]' (COALESCE alone misses JSON null, and one such row made the
 * whole unfiltered inbox facets query fail with "cannot extract elements from a scalar").
 */
function jsonbArrayOrEmpty(col: unknown): SQL {
  return sql`(CASE WHEN jsonb_typeof(${col}) = 'array' THEN ${col} ELSE '[]'::jsonb END)`;
}

function csvTokens(raw?: string): string[] {
  if (!raw) return [];
  return [
    ...new Set(
      raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
}

export interface PauseAiOptions {
  skipAgentNotification?: boolean;
  /**
   * Phase 3A: pause AI without creating an escalation / human_owned task.
   * Use for terminal Won/Lost, bot-loop stops, opt-out, infra failures, etc.
   */
  skipTaskCreation?: boolean;
  /** Phase 3A: force task creation even if category is normally filtered. */
  createHumanTask?: boolean;
  /**
   * Soft pause: AI auto-resumes after the org agent-reply window (default 30m).
   * Prevents silenced chats when humans forget to turn AI back on.
   * Only applies to paused_by_human.
   */
  autoResume?: boolean;
  escalationCategory?: EscalationCategory;
  humanDiagnosis?: HumanDiagnosis;
  leadState?: {
    extractedData?: Record<string, unknown>;
  };
  maxRetries?: boolean;
}

export interface ResumeAiOptions {
  hint?: string;
  skipMessageReplay?: boolean;
  /** Replays the customer's last message so AI replies immediately on resume. */
  replayLastMessage?: boolean;
  force?: boolean;
  triggerAi?: boolean;
  /** Keep open agent tasks (used when lifting auto-lost mute so the assignee still has work). */
  skipTaskComplete?: boolean;
  /**
   * Team-late takeover "backup mode" only: resume even on a passive (Extract Only) number and let
   * that one AI turn send. Disabled numbers stay blocked. The caller puts the chat back on pause.
   */
  allowPassive?: boolean;
}

function resolveOutboundImage(
  img: unknown,
  getPublicUrl: (key: string) => string,
): { url: string; caption: string; key?: string } | null {
  const resolved = resolveOutboundMediaRef(img, getPublicUrl);
  if (!resolved) return null;
  return {
    url: resolved.url,
    caption: safeOutboundCustomerText(resolved.caption) || '',
    key: resolved.key,
  };
}

function resolveOutboundDocument(
  doc: unknown,
  getPublicUrl: (key: string) => string,
): { url: string; fileName: string; caption: string; key?: string } | null {
  const resolved = resolveOutboundMediaRef(doc, getPublicUrl);
  if (!resolved) return null;
  return {
    url: resolved.url,
    fileName: resolved.fileName || 'document.pdf',
    caption: safeOutboundCustomerText(resolved.caption) || '',
    key: resolved.key,
  };
}

/** Redis key: a paused-chat ping waiting for the customer's picture to download. */
const REPLY_NOTIFY_MEDIA_KEY = 'customer_reply_notify_media';

/** A real agent's user id (system / system_agent / 'mcp' sends are not agents). */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET / PUT /inbox/paused-reply/ignore-words and the MCP paused-reply tools. */
export interface PausedReplyIgnoreWordsView {
  words: string[];
  isDefault: boolean;
  defaults: string[];
  /** A bare "ok" / "ji" opens a task only when our last message asked a question. */
  ackTaskOnlyAfterQuestion: boolean;
}

/** Fit text into a varchar(255) column; longer text fails the whole UPDATE. */
function clipForColumn(text: string, max = 255): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);
  private static readonly MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
  private readonly instanceMapCache = new Map<
    string,
    { at: number; map: Record<string, { channel: string; name: string }> }
  >();

  constructor(
    private readonly dbService: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
    private readonly notificationsService: NotificationsService,
    private readonly eventBus: EventBusService,
    private readonly escalationDiagnosis: EscalationDiagnosisService,
    private readonly runtimeStateService: RuntimeStateService,
    private readonly agentGuidance: AgentGuidanceService,
    @Inject(forwardRef(() => EscalationReminderService))
    private readonly escalationReminders: EscalationReminderService,
    private readonly aiAutoResume: AiAutoResumeService,
    private readonly agentNotifyActivity: AgentNotifyActivityService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    private readonly escalationRouting: EscalationRoutingService,
    private readonly storage: StorageService,
    private readonly redisService: RedisService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    private readonly leadFilterCatalogService: LeadFilterCatalogService,
    private readonly leadInsightCanonicalizer: LeadInsightCanonicalizerService,
    @Inject(forwardRef(() => WhatsappInstancesService))
    private readonly whatsappInstances: WhatsappInstancesService,
    @Inject(forwardRef(() => SocialWhatsAppMergeService))
    private readonly socialWhatsAppMerge: SocialWhatsAppMergeService,
    @Inject(forwardRef(() => LeadRoutingService))
    private readonly leadRouting: LeadRoutingService,
    private readonly phoneCallEvents: PhoneCallEventsService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional() private readonly aiStopLabels?: AiStopLabelsService,
    @Optional()
    @Inject(forwardRef(() => LeadsService))
    private readonly leadsService?: LeadsService,
  ) {}

  /** §10ba: a note / call changed what the AI should know — refresh the lead's summary soon. */
  private emitLeadContextChanged(event: LeadContextChangedEvent): void {
    this.events?.emit(LEAD_CONTEXT_CHANGED, event);
  }

  private get db() {
    return this.dbService.db;
  }

  /** Same visibility check, for other modules (e.g. the WhatsApp template picker). */
  async assertCanAccessConversation(orgId: string, conversationId: string, scope?: RequestScope) {
    return this.assertConversationAccess(orgId, conversationId, scope);
  }

  /**
   * Ensures the caller may only touch a conversation in their visibility
   * tree. Owners, admins, and internal callers (no scope) are unrestricted.
   */
  private async assertConversationAccess(
    orgId: string,
    conversationId: string,
    scope?: RequestScope,
    /** Recording writes may move a call out of the caller's own non-CRM store. */
    opts?: { ownVaultOf?: string },
  ): Promise<void> {
    if (!scope) return;

    const [conversation] = await this.db
      .select({
        id: conversations.id,
        assignedUserId: conversations.assignedUserId,
        customerPhone: conversations.customerPhone,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (
      conversation &&
      opts?.ownVaultOf &&
      conversation.customerPhone === unmatchedCallVaultPhone(opts.ownVaultOf)
    ) {
      return;
    }

    await this.assertConversationRowAccess(orgId, conversation, scope);
  }

  private async assertConversationRowAccess(
    orgId: string,
    conversation:
      | { id: string; assignedUserId: string | null; customerPhone: string }
      | undefined,
    scope: RequestScope,
  ): Promise<void> {
    // The non-CRM recording store does not exist for anyone but the owner.
    if (
      !conversation ||
      (isUnmatchedCallVaultPhone(conversation.customerPhone) &&
        !canReviewNonCrmRecordings(scope.role))
    ) {
      throw new NotFoundException('Conversation not found');
    }

    const teamScope = await resolveTeamDataScope(this.db, orgId, scope);
    if (canAccessAssignedUser(teamScope, conversation.assignedUserId)) return;
    // The daily task cap moves a task (not the lead) to another member when the owner's
    // limit is full. Whoever holds an open task on this chat must be able to open it.
    if (await this.hasOpenTaskOnConversation(orgId, conversation.id, scope.userId)) return;
    throw new ForbiddenException(
      'You do not have access to this conversation',
    );
  }

  /** An open task on this chat (or a lead on it) assigned to, or shared with, this user. */
  private async hasOpenTaskOnConversation(
    orgId: string,
    conversationId: string,
    userId: string,
  ): Promise<boolean> {
    const rows = (await this.db.execute(sql`
      SELECT 1 FROM tasks t
      WHERE t.organization_id = ${orgId}
        AND t.deleted_at IS NULL
        AND t.status IN ('todo', 'in_progress', 'blocked')
        AND (t.assigned_to_id = ${userId}
             OR t.candidate_user_ids @> ${JSON.stringify([userId])}::jsonb)
        AND (t.conversation_id = ${conversationId}
             OR t.lead_id IN (SELECT l.id FROM leads l
                              WHERE l.organization_id = ${orgId}
                                AND l.conversation_id = ${conversationId}))
      LIMIT 1
    `)) as unknown as Array<unknown>;
    return rows.length > 0;
  }

  /**
   * Recording upload access. An agent who called another agent's lead from
   * their own phone takes the lead over — the same handoff as messaging it
   * from their WhatsApp. Proof is this user's own call log: a call to the
   * chat's number synced from their phone.
   */
  private async assertCallRecordingAccess(
    orgId: string,
    conversationId: string,
    userId: string,
    scope?: RequestScope,
  ): Promise<void> {
    try {
      await this.assertConversationAccess(orgId, conversationId, scope);
      return;
    } catch (err) {
      if (!(err instanceof ForbiddenException)) throw err;
      const claimed = await this.handOffLeadToCaller(
        orgId,
        conversationId,
        userId,
      );
      if (!claimed) throw err;
    }
  }

  private async handOffLeadToCaller(
    orgId: string,
    conversationId: string,
    userId: string,
  ): Promise<boolean> {
    const [conv] = await this.db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
        assignedUserId: conversations.assignedUserId,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    const tail = phoneTail10(conv?.customerPhone || '');
    if (!conv || tail.length < 8) return false;

    const [call] = await this.db
      .select({ id: agentPhoneCallEvents.id })
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.organizationId, orgId),
          eq(agentPhoneCallEvents.userId, userId),
          sql`${agentPhoneCallEvents.sourceFingerprint} LIKE 'calllog:%'`,
          sql`right(regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ''), '[^0-9]', '', 'g'), 10) = ${tail}`,
          sql`coalesce(${agentPhoneCallEvents.calledAt}, ${agentPhoneCallEvents.createdAt}) > now() - interval '7 days'`,
        ),
      )
      .limit(1);
    if (!call) return false;

    const [lead] = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, orgId),
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(leads.updatedAt))
      .limit(1);
    const previousId = lead?.assignedUserId ?? conv.assignedUserId ?? null;

    await writeSyncedAssignees(this.db, {
      leadId: lead?.id ?? null,
      conversationId,
      assignee: userId,
      syncOpenTasks: !lead,
    });
    if (!lead) return true;

    await this.db.insert(leadActivities).values({
      organizationId: orgId,
      leadId: lead.id,
      type: 'assignment',
      performedById: userId,
      description:
        'Call handoff: lead reassigned to the agent who called it from their phone.',
      metadata: {
        source: 'call_owner_handoff',
        assignedUserId: userId,
        previousAssignedUserId: previousId,
      },
    });
    try {
      const ids = [userId, ...(previousId ? [previousId] : [])];
      const rows = await this.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, ids));
      const nameById = new Map(rows.map((r) => [r.id, r.name || 'Agent']));
      await this.escalationTasks.onLeadReassign({
        organizationId: orgId,
        leadId: lead.id,
        conversationId,
        newAssigneeId: userId,
        previousAssigneeId: previousId,
        newAssigneeName: nameById.get(userId) || 'Agent',
        previousAssigneeName: previousId
          ? nameById.get(previousId) || null
          : null,
        leadName: lead.name,
      });
    } catch (err: any) {
      this.logger.warn(`Call handoff task move failed: ${err?.message || err}`);
    }
    this.logger.log(
      `Call handoff: lead ${lead.id} ${previousId || 'unassigned'} → ${userId}`,
    );
    return true;
  }

  /**
   * Social→WhatsApp merge soft-deletes the old thread. Follow that pointer
   * so an agent still sitting on the social chat can send/read.
   */
  private async findMergedSuccessorConversationId(
    orgId: string,
    deletedConversationId: string,
  ): Promise<string | null> {
    const [fromLead] = await this.db
      .select({ conversationId: leads.conversationId })
      .from(leads)
      .innerJoin(conversations, eq(conversations.id, leads.conversationId))
      .where(
        and(
          eq(leads.organizationId, orgId),
          isNull(leads.deletedAt),
          isNull(conversations.deletedAt),
          sql`${leads.aiMemory}->>'merged_from_conversation_id' = ${deletedConversationId}`,
        ),
      )
      .limit(1);

    if (fromLead?.conversationId) return fromLead.conversationId;

    const [fromMsg] = await this.db
      .select({ conversationId: messages.conversationId })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(messages.organizationId, orgId),
          isNull(conversations.deletedAt),
          sql`${messages.metadata}->>'mergedFromConversationId' = ${deletedConversationId}`,
        ),
      )
      .limit(1);

    return fromMsg?.conversationId ?? null;
  }

  async resolveLiveConversationId(
    orgId: string,
    conversationId: string,
  ): Promise<string> {
    const [live] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (live) return conversationId;

    const successor = await this.findMergedSuccessorConversationId(
      orgId,
      conversationId,
    );
    if (successor) {
      this.logger.log(
        `Following merged conversation ${conversationId} → ${successor}`,
      );
      return successor;
    }

    throw new NotFoundException('Conversation not found');
  }

  private async bindLiveConversation(
    orgId: string,
    conversationId: string,
    scope?: RequestScope,
  ): Promise<string> {
    if (scope) {
      // Common case (live thread): one lookup serves both the live check and access.
      const [live] = await this.db
        .select({
          id: conversations.id,
          assignedUserId: conversations.assignedUserId,
          customerPhone: conversations.customerPhone,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, orgId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      if (live) {
        await this.assertConversationRowAccess(orgId, live, scope);
        return conversationId;
      }
    }
    const liveId = await this.resolveLiveConversationId(orgId, conversationId);
    await this.assertConversationAccess(orgId, liveId, scope);
    return liveId;
  }

  private async loadInstanceMap(
    orgId: string,
  ): Promise<Record<string, { channel: string; name: string }>> {
    const cached = this.instanceMapCache.get(orgId);
    if (cached && Date.now() - cached.at < 30_000) {
      return cached.map;
    }

    const [wInstances, igInstances, msgInstances] = await Promise.all([
      this.db
        .select({
          id: schema.whatsappInstances.providerInstanceId,
          name: schema.whatsappInstances.name,
        })
        .from(schema.whatsappInstances)
        .where(eq(schema.whatsappInstances.organizationId, orgId)),
      this.db
        .select({
          id: schema.instagramInstances.id,
          name: schema.instagramInstances.name,
        })
        .from(schema.instagramInstances)
        .where(eq(schema.instagramInstances.organizationId, orgId)),
      this.db
        .select({
          id: schema.messengerInstances.id,
          name: schema.messengerInstances.name,
        })
        .from(schema.messengerInstances)
        .where(eq(schema.messengerInstances.organizationId, orgId)),
    ]);

    const instanceMap: Record<string, { channel: string; name: string }> = {};
    wInstances.forEach((i) => {
      if (i.id) {
        instanceMap[i.id] = { channel: 'whatsapp', name: i.name || 'WhatsApp' };
      }
    });
    igInstances.forEach(
      (i) =>
        (instanceMap[i.id] = {
          channel: 'instagram',
          name: i.name || 'Instagram',
        }),
    );
    msgInstances.forEach(
      (i) =>
        (instanceMap[i.id] = {
          channel: 'messenger',
          name: i.name || 'Messenger',
        }),
    );
    this.instanceMapCache.set(orgId, { at: Date.now(), map: instanceMap });
    return instanceMap;
  }

  /** Inbox New: assigned/reassigned or imported in the last 7 days. */
  private recentlyAssignedOrImportedActivitySql() {
    return sql`(
      la.type IN ('assignment', 'lead_assigned')
      OR (
        la.type = 'lead_created'
        AND (
          COALESCE(la.metadata->>'source', '') = 'csv_import'
          OR la.description ILIKE 'Lead imported%'
          OR la.description ILIKE 'Customer imported%'
        )
      )
    )`;
  }

  /** Open chats whose lead was assigned or imported in the last 7 days. */
  private recentlyAssignedConversationSql(orgId: string) {
    return this.recentlyAssignedMatchSql(
      orgId,
      sql`${conversations.activeLeadId}`,
      sql`${conversations.id}`,
    );
  }

  /**
   * The chat's lead (leadIdCol) or the chat itself (convIdCol) had an assignment / import in the
   * last 7 days. Two uncorrelated IN lists (run once), not EXISTS with an OR per chat: that
   * re-scanned 7 days of activity for every open chat (19–28s on prod → 504).
   */
  private recentlyAssignedMatchSql(orgId: string, leadIdCol: SQL, convIdCol: SQL) {
    const recentLeads = (column: SQL) => sql`
      SELECT ${column}
      FROM ${leadActivities} la
      INNER JOIN ${leads} l ON l.id = la.lead_id
      WHERE la.organization_id = ${orgId}
        AND ${this.recentlyAssignedOrImportedActivitySql()}
        AND la.created_at > now() - interval '7 days'
        AND l.deleted_at IS NULL
        AND ${column} IS NOT NULL`;
    return sql`(
      ${leadIdCol} IN (${recentLeads(sql`l.id`)})
      OR ${convIdCol} IN (${recentLeads(sql`l.conversation_id`)})
    )`;
  }

  /** The active lead's city (org's city-role Lead Field + aliases); needs leads + lead_states. */
  private async inboxCityValueSql(orgId: string): Promise<SQL> {
    const index = await this.leadFields?.index(orgId).catch(() => undefined);
    return leadCityValueSql(index);
  }

  /** OR across city keys; `__na__` = no lead or no city known. */
  private async inboxCityFilterSql(
    orgId: string,
    raw: string,
  ): Promise<SQL | null> {
    const keys = [
      ...new Set(
        csvTokens(raw)
          .map(normalizeCityKey)
          .filter((t) => t && t !== 'all'),
      ),
    ];
    if (!keys.length) return null;
    const cityKey = cityKeySql(await this.inboxCityValueSql(orgId));
    const leadCity = (cond: SQL) => sql`EXISTS (
      SELECT 1 FROM ${leads}
      LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
      WHERE ${leads.id} = ${conversations.activeLeadId}
        AND ${leads.deletedAt} IS NULL
        AND ${cond}
    )`;
    const named = keys.filter((k) => k !== MISSING_FILTER_VALUE);
    const parts: SQL[] = [];
    if (named.length) {
      parts.push(
        leadCity(
          sql`${cityKey} IN (${sql.join(
            named.map((k) => sql`${k}`),
            sql`, `,
          )})`,
        ),
      );
    }
    if (keys.includes(MISSING_FILTER_VALUE)) {
      parts.push(sql`NOT ${leadCity(sql`${cityKey} IS NOT NULL`)}`);
    }
    return parts.length === 1 ? parts[0] : or(...parts)!;
  }

  private async buildConversationListWhere(
    orgId: string,
    query: {
      status?: string;
      search?: string;
      assignedUserId?: string;
      aiStatus?: string;
      whatsappInstanceId?: string;
      providerInstanceId?: string;
      /** Lead origin (first message / IndiaMART) — same semantics as leads instanceId */
      originInstanceId?: string;
      escalationCategory?: string;
      channel?: string;
      messagesAfter?: string;
      messagesBefore?: string;
      /** today | overdue | due | later | none — the lead's next follow-up, org day. */
      followupDue?: string;
      followupCountMin?: number;
      followupCountMax?: number;
      /** Exact / case-insensitive match against conversations.labels jsonb array */
      label?: string;
      /** Lead filter spec JSON ({filters, logic}) — same as GET /leads?filters= (city, state, …). */
      filters?: string;
      /** Filter by linked lead pipeline stage */
      stageId?: string;
      /** Filter by nurture segment on the active lead */
      segmentId?: string;
      /** When true/1, only conversations with a call-recording internal note */
      hasCallRecording?: string;
      /** Fetch a single conversation by id (full inbox payload). */
      conversationId?: string;
      /** When true, never skip the team scope (used for bulk select-all ids). */
      forceTeamScope?: boolean;
      campaignId?: string;
      followupOutcome?: string;
      /** CSV calling codes (91,971) or __na__ — same as leads phoneCountryCode */
      phoneCountryCode?: string;
      /** CSV normalized city keys (see normalizeCityKey) or __na__ — active lead's city Lead Field */
      city?: string;
      /**
       * CSV call buckets: crm_incoming,crm_outgoing,non_crm_incoming,non_crm_outgoing,
       * incoming,outgoing
       */
      callBucket?: string;
      /** true/1 = has at least one visitor-form submission linked to lead/chat */
      hasVisits?: string;
      /** CSV of form ids: chats whose lead filled one of them (Operations Forms lead link). */
      filledFormId?: string;
    },
    scope?: RequestScope,
    options?: { omitPlaygroundScan?: boolean },
  ) {
    const filters: any[] = [
      eq(conversations.organizationId, orgId),
      isNull(conversations.deletedAt),
      // Per-agent unmatched-call vault must never appear in the live inbox.
      sql`${conversations.customerPhone} NOT LIKE 'unmatched:%'`,
    ];

    if (query.conversationId?.trim()) {
      filters.push(eq(conversations.id, query.conversationId.trim()));
    } else if (!options?.omitPlaygroundScan) {
      // AI Training Center chats must not appear in the live inbox.
      filters.push(
        sql`NOT EXISTS (
          SELECT 1
          FROM ${messages} m
          WHERE m.conversation_id = ${conversations.id}
            AND m.organization_id = ${orgId}
            AND COALESCE(m.metadata->>'providerInstanceId', '') LIKE 'playground_instance_%'
        )`,
      );
    }

    // `calls` / `new_assigned` are not conversation.status values.
    let statusFilter = (query.status || '').trim();
    const wantCallRecordings =
      statusFilter === 'calls' ||
      query.hasCallRecording === 'true' ||
      query.hasCallRecording === '1' ||
      query.hasCallRecording === 'yes';
    const wantNewAssigned =
      statusFilter === 'new_assigned' ||
      csvTokens(statusFilter).includes('new_assigned');
    if (statusFilter === 'calls') {
      statusFilter = '';
    }
    if (wantNewAssigned) {
      statusFilter = csvTokens(statusFilter)
        .filter((t) => t !== 'new_assigned')
        .join(',');
      filters.push(eq(conversations.status, 'open'));
      filters.push(this.recentlyAssignedConversationSql(orgId));
    }
    if (statusFilter) {
      const statusTokens = csvTokens(statusFilter)
        .filter(
          (t) =>
            t !== 'all' &&
            t !== 'unread' &&
            t !== 'calls' &&
            t !== 'new_assigned',
        )
        .map((t) => (t === 'waiting' ? 'snoozed' : t));
      if (statusTokens.length === 1) {
        filters.push(eq(conversations.status, statusTokens[0] as any));
      } else if (statusTokens.length > 1) {
        filters.push(inArray(conversations.status, statusTokens as any));
      }
    }

    if (wantCallRecordings) {
      // Match internal notes that are (or look like) imported call recordings.
      filters.push(
        sql`EXISTS (
          SELECT 1
          FROM ${messages} m
          WHERE m.conversation_id = ${conversations.id}
            AND m.deleted_at IS NULL
            AND m.is_internal = true
            AND (
              (m.metadata->>'isCallRecording') = 'true'
              OR m.content ILIKE '%Call recording%'
              OR m.content LIKE '%📞%'
            )
        )`,
      );
    }

    if (query.label && query.label.trim()) {
      const needles = csvTokens(query.label)
        .filter((t) => t.toLowerCase() !== 'all')
        .map((t) => t.toLowerCase());
      if (needles.length === 1) {
        filters.push(
          sql`EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(${jsonbArrayOrEmpty(conversations.labels)}) AS lbl
            WHERE lower(lbl) = ${needles[0]}
          )`,
        );
      } else if (needles.length > 1) {
        filters.push(
          sql`EXISTS (
            SELECT 1
            FROM jsonb_array_elements_text(${jsonbArrayOrEmpty(conversations.labels)}) AS lbl
            WHERE lower(lbl) IN (${sql.join(
              needles.map((n) => sql`${n}`),
              sql`, `,
            )})
          )`,
        );
      }
    }

    if (query.stageId && query.stageId.trim()) {
      // Supports a single id or comma-separated multi-select: "id1,id2,id3"
      const stageIds = query.stageId
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (stageIds.length === 1) {
        filters.push(eq(leads.stageId, stageIds[0]));
      } else if (stageIds.length > 1) {
        filters.push(inArray(leads.stageId, stageIds));
      }
    }

    if (query.filters) {
      const filterSpec = parseFiltersParam(query.filters);
      if (filterSpec?.filters?.length) {
        const catalog = await this.leadInsightCanonicalizer.enrichCatalogWithClusters(
          orgId,
          await this.leadFilterCatalogService.buildCatalog(orgId),
        );
        const leadSql = LeadFilterSqlBuilder.buildConditions(
          filterSpec,
          catalog,
          await loadOrgTimezone(this.db, orgId),
        );
        // EXISTS keeps it valid in the count / facet queries, which join only leads.
        if (leadSql) {
          filters.push(sql`EXISTS (
            SELECT 1 FROM ${leads}
            LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
            WHERE ${leads.id} = ${conversations.activeLeadId} AND ${leadSql}
          )`);
        }
      }
    }

    if (query.segmentId && query.segmentId.trim()) {
      const segmentIds = csvTokens(query.segmentId).filter(
        (t) => t.toLowerCase() !== 'all',
      );
      if (segmentIds.length === 1) {
        filters.push(eq(leads.segmentId, segmentIds[0]));
      } else if (segmentIds.length > 1) {
        filters.push(inArray(leads.segmentId, segmentIds));
      }
    }

    // Agents only ever see conversations assigned to them — except when
    // searching, so they can find a lead assigned to someone else (read-only
    // listing; message access stays blocked in assertConversationAccess).
    const teamScope = await resolveTeamDataScope(this.db, orgId, scope);
    const searching = Boolean(query.search?.trim());
    const skipTeamFilter = Boolean(
      !query.forceTeamScope &&
      scope &&
      isAgent(scope.role) &&
      searching &&
      !query.conversationId?.trim(),
    );
    const teamCond = assignedUserCondition(
      conversations.assignedUserId,
      teamScope,
    );
    if (teamCond && !skipTeamFilter) filters.push(teamCond);

    if (query.assignedUserId && !(scope && isAgent(scope.role))) {
      const assigneeIds = csvTokens(query.assignedUserId).filter(
        (t) => t.toLowerCase() !== 'all',
      );
      const wantsUnassigned = assigneeIds.includes('unassigned');
      const userIds = assigneeIds.filter((id) => id !== 'unassigned');
      if (wantsUnassigned && userIds.length === 0) {
        filters.push(isNull(conversations.assignedUserId));
      } else if (wantsUnassigned && userIds.length > 0) {
        filters.push(
          or(
            isNull(conversations.assignedUserId),
            inArray(conversations.assignedUserId, userIds),
          )!,
        );
      } else if (userIds.length === 1) {
        filters.push(eq(conversations.assignedUserId, userIds[0]));
      } else if (userIds.length > 1) {
        filters.push(inArray(conversations.assignedUserId, userIds));
      }
    }

    if (query.aiStatus) {
      const aiTokens = csvTokens(query.aiStatus).filter(
        (t) => t.toLowerCase() !== 'all',
      );
      if (aiTokens.length === 1) {
        filters.push(eq(conversations.aiStatus, aiTokens[0] as any));
      } else if (aiTokens.length > 1) {
        filters.push(inArray(conversations.aiStatus, aiTokens as any));
      }
    }

    if (query.whatsappInstanceId) {
      const waTokens = csvTokens(query.whatsappInstanceId).filter(
        (t) => t.toLowerCase() !== 'all',
      );
      if (waTokens.length === 1) {
        filters.push(
          sql`(
            SELECT m.metadata->>'providerInstanceId'
            FROM messages m
            WHERE m.conversation_id = conversations.id
              AND m.deleted_at IS NULL
            ORDER BY m.created_at DESC
            LIMIT 1
          ) = ${waTokens[0]}`,
        );
      } else if (waTokens.length > 1) {
        filters.push(
          sql`(
            SELECT m.metadata->>'providerInstanceId'
            FROM messages m
            WHERE m.conversation_id = conversations.id
              AND m.deleted_at IS NULL
            ORDER BY m.created_at DESC
            LIMIT 1
          ) IN (${sql.join(
            waTokens.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        );
      }
    }

    if (query.providerInstanceId) {
      const providerTokens = csvTokens(query.providerInstanceId).filter(
        (t) => t.toLowerCase() !== 'all',
      );
      if (providerTokens.length === 1) {
        filters.push(
          sql`(
            SELECT m.metadata->>'providerInstanceId'
            FROM messages m
            WHERE m.conversation_id = conversations.id
              AND m.deleted_at IS NULL
            ORDER BY m.created_at DESC
            LIMIT 1
          ) = ${providerTokens[0]}`,
        );
      } else if (providerTokens.length > 1) {
        filters.push(
          sql`(
            SELECT m.metadata->>'providerInstanceId'
            FROM messages m
            WHERE m.conversation_id = conversations.id
              AND m.deleted_at IS NULL
            ORDER BY m.created_at DESC
            LIMIT 1
          ) IN (${sql.join(
            providerTokens.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        );
      }
    }

    if (query.originInstanceId) {
      // CSV: several sources at once (OR). Values are WhatsApp numbers, IG / FB pages,
      // indiamart, or a lead source (import / manual / meta_*).
      const parts: SQL[] = [];
      for (const originId of csvTokens(query.originInstanceId).filter(
        (t) => t.toLowerCase() !== 'all',
      )) {
        if (originId !== 'indiamart' && isNonChannelLeadSource(originId)) {
          parts.push(sql`EXISTS (
            SELECT 1 FROM leads l
            WHERE l.conversation_id = conversations.id
              AND l.organization_id = ${orgId}
              AND l.deleted_at IS NULL
              AND ${effectiveLeadSourceSql(sql`l.source`)} = ${originId}
          )`);
          continue;
        }
        if (originId === 'indiamart') {
          parts.push(sql`(
            EXISTS (
              SELECT 1 FROM leads l
              WHERE l.conversation_id = conversations.id
                AND l.organization_id = ${orgId}
                AND l.deleted_at IS NULL
                AND (
                  (l.tags::jsonb ? 'indiamart')
                  OR EXISTS (
                    SELECT 1 FROM indiamart_leads il
                    WHERE il.lead_id = l.id
                      AND il.organization_id = ${orgId}
                  )
                )
            )
          )`);
        } else if (
          originId === 'instagram' ||
          originId === 'messenger'
        ) {
          const channel = originId;
          const channelInstances =
            channel === 'instagram'
              ? await this.db
                  .select({ id: schema.instagramInstances.id })
                  .from(schema.instagramInstances)
                  .where(eq(schema.instagramInstances.organizationId, orgId))
              : await this.db
                  .select({ id: schema.messengerInstances.id })
                  .from(schema.messengerInstances)
                  .where(eq(schema.messengerInstances.organizationId, orgId));
          const channelIds = channelInstances.map((i) => i.id).filter(Boolean);
          const instanceInList =
            channelIds.length > 0
              ? sql`o.origin_instance IN (${sql.join(
                  channelIds.map((id) => sql`${id}`),
                  sql`, `,
                )})`
              : sql`FALSE`;
          parts.push(sql`(
            NOT EXISTS (
              SELECT 1 FROM leads l
              WHERE l.conversation_id = conversations.id
                AND l.organization_id = ${orgId}
                AND l.deleted_at IS NULL
                AND (
                  (l.tags::jsonb ? 'indiamart')
                  OR EXISTS (
                    SELECT 1 FROM indiamart_leads il
                    WHERE il.lead_id = l.id AND il.organization_id = ${orgId}
                  )
                )
            )
            AND (
              EXISTS (
                SELECT 1 FROM leads l
                WHERE l.conversation_id = conversations.id
                  AND l.organization_id = ${orgId}
                  AND l.deleted_at IS NULL
                  AND COALESCE(l.ai_memory->>'origin_channel', '') = ${channel}
              )
              OR conversations.id IN (
                SELECT o.conversation_id
                FROM ${leadOriginMessagesSubquery(orgId)} o
                WHERE ${instanceInList}
                   OR COALESCE(o.origin_channel, '') = ${channel}
              )
            )
          )`);
        } else {
          parts.push(sql`(
            NOT EXISTS (
              SELECT 1 FROM leads l
              WHERE l.conversation_id = conversations.id
                AND l.organization_id = ${orgId}
                AND l.deleted_at IS NULL
                AND (
                  (l.tags::jsonb ? 'indiamart')
                  OR EXISTS (
                    SELECT 1 FROM indiamart_leads il
                    WHERE il.lead_id = l.id AND il.organization_id = ${orgId}
                  )
                )
            )
            AND conversations.id IN (
              SELECT o.conversation_id
              FROM ${leadOriginMessagesSubquery(orgId)} o
              WHERE o.origin_instance = ${originId}
            )
          )`);
        }
    
      }
      if (parts.length === 1) filters.push(parts[0]);
      else if (parts.length > 1) filters.push(sql`(${sql.join(parts, sql` OR `)})`);
    }

    if (query.channel) {
      const channelTokens = csvTokens(query.channel).filter(
        (t) => t.toLowerCase() !== 'all',
      );
      if (channelTokens.length === 0) {
        // no-op
      } else {
      const wInstances = await this.db
        .select({ id: schema.whatsappInstances.providerInstanceId })
        .from(schema.whatsappInstances)
        .where(eq(schema.whatsappInstances.organizationId, orgId));
      const wIds = wInstances.map((i) => i.id).filter(Boolean);

      const igInstances = await this.db
        .select({ id: schema.instagramInstances.id })
        .from(schema.instagramInstances)
        .where(eq(schema.instagramInstances.organizationId, orgId));
      const igIds = igInstances.map((i) => i.id).filter(Boolean);

      const msgInstances = await this.db
        .select({ id: schema.messengerInstances.id })
        .from(schema.messengerInstances)
        .where(eq(schema.messengerInstances.organizationId, orgId));
      const msgIds = msgInstances.map((i) => i.id).filter(Boolean);

      let caseSql = sql`CASE`;
      if (wIds.length > 0) {
        caseSql = sql`${caseSql} WHEN pid IN (${sql.join(
          wIds.map((id) => sql`${id}`),
          sql`, `,
        )}) THEN 'whatsapp'`;
      }
      if (igIds.length > 0) {
        caseSql = sql`${caseSql} WHEN pid IN (${sql.join(
          igIds.map((id) => sql`${id}`),
          sql`, `,
        )}) THEN 'instagram'`;
      }
      if (msgIds.length > 0) {
        caseSql = sql`${caseSql} WHEN pid IN (${sql.join(
          msgIds.map((id) => sql`${id}`),
          sql`, `,
        )}) THEN 'messenger'`;
      }
      caseSql = sql`${caseSql} ELSE COALESCE(chan, 'Unknown') END`;

      filters.push(
        sql`(
          SELECT ${caseSql}
          FROM (
            SELECT 
              m.metadata->>'providerInstanceId' as pid,
              m.metadata->>'channel' as chan
            FROM messages m
            WHERE m.conversation_id = conversations.id
              AND m.deleted_at IS NULL
            ORDER BY m.created_at DESC
            LIMIT 1
          ) last_msg
        ) IN (${sql.join(
          channelTokens.map((c) => sql`${c}`),
          sql`, `,
        )})`,
      );
      }
    }

    if (query.messagesAfter) {
      const parsedDate = parseClientBoundary(query.messagesAfter, 'start');
      if (parsedDate) {
        filters.push(gt(conversations.lastMessageAt, parsedDate));
      }
    }

    if (query.messagesBefore) {
      const parsedDate = parseClientBoundary(query.messagesBefore, 'end');
      if (parsedDate) {
        filters.push(lt(conversations.lastMessageAt, parsedDate));
      }
    }

    const followupDue = parseFollowupDue(query.followupDue);
    if (followupDue) {
      const tz = await loadOrgTimezone(this.db, orgId);
      const now = new Date();
      filters.push(
        followupDueCondition(
          orgId,
          sql`${conversations.activeLeadId}`,
          followupDue,
          zonedDayStart(now, tz),
          zonedDayStart(now, tz, 1),
        ),
      );
    }

    const followupExpr = sql`COALESCE((${leads.aiMemory}->>'followup_count')::numeric, 0)`;
    if (
      query.followupCountMin !== undefined &&
      !Number.isNaN(Number(query.followupCountMin))
    ) {
      filters.push(sql`${followupExpr} >= ${Number(query.followupCountMin)}`);
    }
    if (
      query.followupCountMax !== undefined &&
      !Number.isNaN(Number(query.followupCountMax))
    ) {
      filters.push(sql`${followupExpr} <= ${Number(query.followupCountMax)}`);
    }

    if (query.escalationCategory) {
      const escTokens = csvTokens(query.escalationCategory).filter(
        (t) => t.toLowerCase() !== 'all',
      );
      const escParts: any[] = [];
      for (const token of escTokens) {
        if (token === 'stall') {
          escParts.push(
            or(
              eq(conversations.escalationCategory, 'stall'),
              and(
                eq(conversations.aiStatus, 'paused_by_system'),
                isNull(conversations.escalationCategory),
              ),
            ) as any,
          );
        } else {
          escParts.push(
            eq(
              conversations.escalationCategory,
              token as EscalationCategory,
            ),
          );
        }
      }
      if (escParts.length === 1) filters.push(escParts[0]);
      else if (escParts.length > 1) filters.push(or(...escParts)!);
    }

    if (query.phoneCountryCode) {
      const phoneExpr = sql`COALESCE(${leads.phone}, ${conversations.customerPhone})`;
      const codeExpr = phoneCallingCodeSql(phoneExpr);
      const codes = csvTokens(query.phoneCountryCode);
      const hasMissing = codes.includes(MISSING_FILTER_VALUE);
      const rest = codes.filter((c) => c !== MISSING_FILTER_VALUE);
      const codeParts: any[] = [];
      if (hasMissing) codeParts.push(sql`${codeExpr} IS NULL`);
      if (rest.length === 1) codeParts.push(sql`${codeExpr} = ${rest[0]}`);
      else if (rest.length > 1) {
        codeParts.push(
          sql`${codeExpr} IN (${sql.join(
            rest.map((c) => sql`${c}`),
            sql`, `,
          )})`,
        );
      }
      if (codeParts.length === 1) filters.push(codeParts[0]);
      else if (codeParts.length > 1) filters.push(or(...codeParts)!);
    }

    if (query.city) {
      const cityFilter = await this.inboxCityFilterSql(orgId, query.city);
      if (cityFilter) filters.push(cityFilter);
    }

    if (query.callBucket) {
      const buckets = csvTokens(query.callBucket).map((b) =>
        b.trim().toLowerCase(),
      );
      const bucketParts: any[] = [];
      for (const b of buckets) {
        if (b === 'incoming' || b === 'outgoing') {
          bucketParts.push(
            sql`EXISTS (
              SELECT 1 FROM ${agentPhoneCallEvents} e
              WHERE e.organization_id = ${orgId}
                AND e.conversation_id = ${conversations.id}
                AND e.direction = ${b}
            )`,
          );
        } else if (
          b === 'crm_incoming' ||
          b === 'crm_outgoing' ||
          b === 'non_crm_incoming' ||
          b === 'non_crm_outgoing'
        ) {
          const isCrm = b.startsWith('crm_');
          const direction = b.endsWith('incoming') ? 'incoming' : 'outgoing';
          bucketParts.push(
            sql`EXISTS (
              SELECT 1 FROM ${agentPhoneCallEvents} e
              WHERE e.organization_id = ${orgId}
                AND e.conversation_id = ${conversations.id}
                AND e.is_crm = ${isCrm}
                AND e.direction = ${direction}
            )`,
          );
        }
      }
      if (bucketParts.length === 1) filters.push(bucketParts[0]);
      else if (bucketParts.length > 1) filters.push(or(...bucketParts)!);
    }

    const filledForms = filledFormCondition(query.filledFormId, query.hasVisits);
    if (filledForms) {
      filters.push(sql`EXISTS (
        SELECT 1
        FROM ops_form_submissions s
        JOIN ops_forms f ON f.id = s.form_id
        JOIN leads sl ON sl.id = s.lead_id
        WHERE s.organization_id = ${orgId}
          AND s.deleted_at IS NULL
          AND f.deleted_at IS NULL
          AND sl.deleted_at IS NULL
          AND (sl.conversation_id = ${conversations.id} OR sl.id = ${conversations.activeLeadId})
          AND ${filledForms}
      )`);
    }

    const campaignId = query.campaignId?.trim();
    if (campaignId) {
      const outcome = String(query.followupOutcome || '').toLowerCase();
      const outcomeSql =
        outcome === 'failed'
          ? sql`lf.status = 'cancelled'`
          : outcome === 'sent'
            ? sql`(lf.status in ('sent', 'completed', 'responded') or lf.completed_at is not null)`
            : sql`true`;
      filters.push(
        sql`EXISTS (
          SELECT 1 FROM lead_followups lf
          WHERE lf.organization_id = ${orgId}
            AND lf.campaign_id = ${campaignId}
            AND (
              lf.conversation_id = ${conversations.id}
              OR lf.lead_id = ${conversations.activeLeadId}
            )
            AND ${outcomeSql}
        )`,
      );
    }

    let searchFilter: any = null;
    if (query.search) {
      const uuidRegex =
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      const searchTerm = query.search.trim();
      const digitSearch = phoneDigitsForSearch(searchTerm);

      if (uuidRegex.test(searchTerm)) {
        searchFilter = eq(conversations.id, searchTerm);
      } else {
        const looksLikePhoneQuery =
          digitSearch.length >= 8 &&
          digitSearch.length >= searchTerm.replace(/\s/g, '').length * 0.8;

        if (looksLikePhoneQuery) {
          // Fast path: phone number search must not scan message bodies. Digits only (a raw
          // LIKE match implies it), as id sets so each side uses its phone-digits trigram
          // index (migration 0229) instead of an OR across the join that scans every chat.
          const digitsLike = '%' + digitSearch + '%';
          searchFilter = or(
            sql`${conversations.id} IN (
              SELECT c2.id FROM ${conversations} c2
              WHERE c2.organization_id = ${orgId}
                AND regexp_replace(COALESCE(c2.customer_phone, ''), '[^0-9]', '', 'g') LIKE ${digitsLike}
            )`,
            sql`${conversations.activeLeadId} IN (
              SELECT l2.id FROM ${leads} l2
              WHERE l2.organization_id = ${orgId}
                AND l2.deleted_at IS NULL
                AND regexp_replace(COALESCE(l2.phone, ''), '[^0-9]', '', 'g') LIKE ${digitsLike}
            )`,
          );
        } else {
          const searchStr = `%${searchTerm}%`;
          const searchConditions = [
            like(leads.name, searchStr),
            like(leads.company, searchStr),
            like(leads.phone, searchStr),
            like(conversations.customerPhone, searchStr),
            sql`EXISTS (
              SELECT 1 FROM ${leadStates} ls
              WHERE ls.lead_id = ${leads.id}
              AND (
                ls.extracted_data::text ILIKE ${searchStr}
                OR ls.facts::text ILIKE ${searchStr}
              )
            )`,
            sql`EXISTS (
              SELECT 1 FROM ${messages} m
              WHERE m.conversation_id = ${conversations.id}
              AND m.deleted_at IS NULL
              AND m.content ILIKE ${searchStr}
            )`,
          ];

          if (digitSearch.length >= 6) {
            searchConditions.push(
              sql`regexp_replace(COALESCE(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${'%' + digitSearch + '%'}`,
              sql`regexp_replace(COALESCE(${conversations.customerPhone}, ''), '[^0-9]', '', 'g') LIKE ${'%' + digitSearch + '%'}`,
            );
          }

          searchFilter = or(...searchConditions);
        }
      }
    }

    return searchFilter ? and(...filters, searchFilter) : and(...filters);
  }

  /**
   * Default inbox order is last *human* activity (customer or agent), not AI
   * automated / follow-up / holding messages that would float resumed chats.
   */
  private conversationListOrderBy(sort?: string) {
    const mode = (sort || 'human').trim().toLowerCase();
    if (mode === 'all' || mode === 'last_message' || mode === 'activity') {
      return [desc(conversations.lastMessageAt), desc(conversations.createdAt)];
    }
    return [
      sql`COALESCE(${conversations.lastHumanMessageAt}, ${conversations.lastMessageAt}, ${conversations.createdAt}) DESC NULLS LAST`,
      desc(conversations.createdAt),
    ];
  }

  async listConversations(
    orgId: string,
    query: {
      status?: string;
      search?: string;
      assignedUserId?: string;
      aiStatus?: string;
      whatsappInstanceId?: string;
      providerInstanceId?: string;
      /** Lead origin (first message / IndiaMART) — same semantics as leads instanceId */
      originInstanceId?: string;
      escalationCategory?: string;
      channel?: string;
      messagesAfter?: string;
      messagesBefore?: string;
      /** today | overdue | due | later | none — the lead's next follow-up, org day. */
      followupDue?: string;
      followupCountMin?: number;
      followupCountMax?: number;
      label?: string;
      /** Lead filter spec JSON ({filters, logic}) — same as GET /leads?filters= (city, state, …). */
      filters?: string;
      stageId?: string;
      segmentId?: string;
      hasCallRecording?: string;
      conversationId?: string;
      sort?: string;
      limit?: number;
      offset?: number;
      campaignId?: string;
      followupOutcome?: string;
      phoneCountryCode?: string;
      city?: string;
      callBucket?: string;
      hasVisits?: string;
      /** CSV of form ids: chats whose lead filled one of them (Operations Forms lead link). */
      filledFormId?: string;
    },
    scope?: RequestScope,
  ) {
    // `status=unread` (the desktop Unread chats widget) = chats with unread messages, like the ids list.
    const whereClause = withUnreadOnly(
      await this.buildConversationListWhere(orgId, query, scope),
      query.status,
    );

    const includeLeadState = Boolean(query.conversationId?.trim());

    const countQuery = this.db
      .select({
        total: sql<number>`count(${conversations.id})::int`,
      })
      .from(conversations)
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(whereClause);

    // Fetch conversations and left join associated lead (and join user details for the assignee)
    // List clients only read a handful of jsonb keys (name/phone/timeline/source).
    // Full blobs stay on GET :id so web + mobile detail screens are unchanged.
    const listAiMemorySelect = includeLeadState
      ? leads.aiMemory
      : sql`jsonb_strip_nulls(jsonb_build_object(
            'summary', ${leads.aiMemory}->>'summary',
            'suggestedReplies', ${leads.aiMemory}->'suggestedReplies',
            'confidence', ${leads.aiMemory}->'confidence',
            'origin_channel', ${leads.aiMemory}->>'origin_channel',
            'buying_signals', ${leads.aiMemory}->'buying_signals',
            'timeline', ${leads.aiMemory}->>'timeline',
            'materialNeededBy', ${leads.aiMemory}->>'materialNeededBy',
            'material_needed_by', ${leads.aiMemory}->>'material_needed_by',
            'requirementSqft', ${leads.aiMemory}->>'requirementSqft',
            'requirement_sqft', ${leads.aiMemory}->>'requirement_sqft',
            'sqft', ${leads.aiMemory}->>'sqft'
          ))`.as('aiMemory');
    const slimExtractedData = sql`jsonb_strip_nulls(jsonb_build_object(
            'phone', ${leadStates.extractedData}->>'phone',
            'mobileNumber', ${leadStates.extractedData}->>'mobileNumber',
            'phoneNumber', ${leadStates.extractedData}->>'phoneNumber',
            'timeline', ${leadStates.extractedData}->>'timeline',
            'materialNeededBy', ${leadStates.extractedData}->>'materialNeededBy',
            'material_needed_by', ${leadStates.extractedData}->>'material_needed_by',
            'requirementSqft', ${leadStates.extractedData}->>'requirementSqft',
            'requirement_sqft', ${leadStates.extractedData}->>'requirement_sqft',
            'sqft', ${leadStates.extractedData}->>'sqft',
            'location', ${leadStates.extractedData}->>'location'
          ))`;
    const leadStateSelect = includeLeadState
      ? sql`jsonb_build_object(
            'extractedData', ${leadStates.extractedData},
            'facts', ${leadStates.facts},
            'objections', ${leadStates.objections},
            'commitments', ${leadStates.commitments},
            'runtimeContext', ${leadStates.runtimeContext}
          )`.as('leadState')
      : sql`jsonb_build_object('extractedData', ${slimExtractedData})`.as(
          'leadState',
        );

    let dbQuery = this.db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
        customerId: conversations.customerId,
        activeLeadId: conversations.activeLeadId,
        assignedUserId: conversations.assignedUserId,
        assigneeName: users.name,
        assigneeEmail: users.email,
        status: conversations.status,
        unreadCount: conversations.unreadCount,
        labels: conversations.labels,
        lastMessageAt: conversations.lastMessageAt,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
        aiStatus: conversations.aiStatus,
        aiPauseReason: conversations.aiPauseReason,
        aiAutoResumeAt: conversations.aiAutoResumeAt,
        escalationCategory: conversations.escalationCategory,
        customer: {
          id: customers.id,
          name: customers.name,
          phone: customers.phone,
        },
        lead: {
          id: leads.id,
          name: leads.name,
          email: leads.email,
          phone: leads.phone,
          company: leads.company,
          stageId: leads.stageId,
          stage: leadStages.name,
          stageKind: leadStages.kind,
          dealSequence: leads.dealSequence,
          customerId: leads.customerId,
          priority: leads.priority,
          tags: leads.tags,
          segmentId: leads.segmentId,
          segmentLabel: nurtureSegments.label,
          segmentSlug: nurtureSegments.slug,
          aiMemory: listAiMemorySelect,
          leadState: leadStateSelect,
        },
      })
      .from(conversations)
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .leftJoin(nurtureSegments, eq(leads.segmentId, nurtureSegments.id))
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(users, eq(users.id, conversations.assignedUserId))
      .where(whereClause)
      .orderBy(...this.conversationListOrderBy(query.sort));

    if (query.limit !== undefined) {
      dbQuery = dbQuery.limit(query.limit) as any;
    }
    if (query.offset !== undefined) {
      dbQuery = dbQuery.offset(query.offset) as any;
    }

    // A single-id fetch (GET :id) filters on the primary key, so the total is
    // just whether the row came back — no second scan needed.
    const singleConversation =
      Boolean(query.conversationId?.trim()) && !query.offset;
    const [total, results] = await Promise.all([
      singleConversation
        ? Promise.resolve(null)
        : countQuery.then(([row]) => row.total),
      dbQuery,
    ]).then(([t, rows]) => [t ?? rows.length, rows] as const);

    // Won / closed deals clear activeLeadId. Still attach the latest lead on
    // the conversation so inbox can show the contact name and profile.
    const missingLeadConvIds = [
      ...new Set(results.filter((r) => !r.lead?.id).map((r) => r.id)),
    ];
    if (missingLeadConvIds.length > 0) {
      const fallbackLeads = await this.db
        .select({
          conversationId: leads.conversationId,
          id: leads.id,
          name: leads.name,
          email: leads.email,
          phone: leads.phone,
          company: leads.company,
          stageId: leads.stageId,
          stage: leadStages.name,
          stageKind: leadStages.kind,
          dealSequence: leads.dealSequence,
          customerId: leads.customerId,
          priority: leads.priority,
          tags: leads.tags,
          segmentId: leads.segmentId,
          segmentLabel: nurtureSegments.label,
          segmentSlug: nurtureSegments.slug,
          aiMemory: sql`jsonb_strip_nulls(jsonb_build_object(
            'summary', ${leads.aiMemory}->>'summary',
            'suggestedReplies', ${leads.aiMemory}->'suggestedReplies',
            'confidence', ${leads.aiMemory}->'confidence',
            'origin_channel', ${leads.aiMemory}->>'origin_channel',
            'buying_signals', ${leads.aiMemory}->'buying_signals',
            'timeline', ${leads.aiMemory}->>'timeline',
            'materialNeededBy', ${leads.aiMemory}->>'materialNeededBy',
            'material_needed_by', ${leads.aiMemory}->>'material_needed_by',
            'requirementSqft', ${leads.aiMemory}->>'requirementSqft',
            'requirement_sqft', ${leads.aiMemory}->>'requirement_sqft',
            'sqft', ${leads.aiMemory}->>'sqft'
          ))`.as('aiMemory'),
          extractedPhone: sql`${leadStates.extractedData}->>'phone'`.as(
            'extractedPhone',
          ),
          extractedMobile: sql`${leadStates.extractedData}->>'mobileNumber'`.as(
            'extractedMobile',
          ),
          extractedPhoneNumber: sql`${leadStates.extractedData}->>'phoneNumber'`.as(
            'extractedPhoneNumber',
          ),
          isOpen: leads.isOpen,
          updatedAt: leads.updatedAt,
        })
        .from(leads)
        .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
        .leftJoin(nurtureSegments, eq(leads.segmentId, nurtureSegments.id))
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .where(
          and(
            eq(leads.organizationId, orgId),
            inArray(leads.conversationId, missingLeadConvIds),
            isNull(leads.deletedAt),
          ),
        )
        .orderBy(desc(leads.isOpen), desc(leads.updatedAt));

      const fallbackByConv = new Map<
        string,
        (typeof results)[number]['lead']
      >();
      for (const lead of fallbackLeads) {
        if (!lead.conversationId || fallbackByConv.has(lead.conversationId)) {
          continue;
        }
        fallbackByConv.set(lead.conversationId, {
          id: lead.id,
          name: lead.name,
          email: lead.email,
          phone: lead.phone,
          company: lead.company,
          stageId: lead.stageId,
          stage: lead.stage,
          stageKind: lead.stageKind,
          dealSequence: lead.dealSequence,
          customerId: lead.customerId,
          priority: lead.priority,
          tags: lead.tags,
          segmentId: lead.segmentId,
          segmentLabel: lead.segmentLabel,
          segmentSlug: lead.segmentSlug,
          aiMemory: lead.aiMemory,
          leadState: {
            extractedData: {
              phone: lead.extractedPhone || undefined,
              mobileNumber: lead.extractedMobile || undefined,
              phoneNumber: lead.extractedPhoneNumber || undefined,
            },
          },
        });
      }
      for (const row of results) {
        if (!row.lead?.id) {
          const fallback = fallbackByConv.get(row.id);
          if (fallback) row.lead = fallback;
        }
      }
    }

    // Role fields (city, quantity, timeline, …) per lead, through the org's Lead Fields — what list
    // chips show on web + mobile. Started now so it overlaps the enrichment queries below.
    const roleValuesPromise: Promise<Map<string, any>> = this.leadFields
      ? this.leadFields
          .roleValuesForLeads(
            orgId,
            results.map((r) => r.lead?.id).filter((id): id is string => !!id),
          )
          .catch((err: any) => {
            this.logger.warn(`Lead field roles unavailable: ${err?.message || err}`);
            return new Map();
          })
      : Promise.resolve(new Map());

    const conversationIds = results.map((r) => r.id);
    const agentCallerId = scope && isAgent(scope.role) ? scope.userId : null;
    const previewIds = agentCallerId
      ? results
          .filter((r) => r.assignedUserId === agentCallerId)
          .map((r) => r.id)
      : conversationIds;
    const lastMessagesMap: Record<string, any> = {};
    const lastSendInstanceMap: Record<string, any> = {};
    const lastCustomerAtMap: Record<
      string,
      { createdAt: Date | string; channel: string | null }
    > = {};
    const lastCallRecordingMap: Record<
      string,
      {
        mediaUrl: string | null;
        storageKey: string | null;
        createdAt: Date | string;
      }
    > = {};
    const callCountsMap: Record<
      string,
      {
        crmIn: number;
        crmOut: number;
        nonCrmIn: number;
        nonCrmOut: number;
        incoming: number;
        outgoing: number;
      }
    > = {};
    const visitCountMap: Record<string, number> = {};
    let latestTaskMap: Record<string, InboxLatestTask> = {};
    let nextFollowupMap: Record<string, InboxNextFollowup> = {};
    let instanceMap: Record<string, { channel: string; name: string }>;
    let orgForCc: { settings: unknown } | undefined;

    if (previewIds.length > 0) {
      const previewListSql = sql.join(
        previewIds.map((id) => sql`${id}`),
        sql`, `,
      );
      // Latest-row lookups walk (conversation_id, created_at) backwards per
      // chat and stop at the first hit, instead of reading every message of
      // every chat on the page like DISTINCT ON did.
      const previewIdArraySql = sql`ARRAY[${previewListSql}]::uuid[]`;
      const previewIdSet = new Set(previewIds);
      const cardLeadPairs = results
        .filter((r) => previewIdSet.has(r.id))
        .map((r) => ({ conversationId: r.id, leadId: r.lead?.id }));
      const [
        lastMessagesResult,
        lastSendInstancesResult,
        lastCustomersResult,
        lastRecordingsResult,
        callAgg,
        visitRowsOrEmpty,
        latestTasksLoaded,
        nextFollowupsLoaded,
        instanceMapLoaded,
        orgForCcRow,
      ] = await Promise.all([
        this.db
          .execute(sql`
          SELECT m.id, c.conversation_id, m.content, m.sender_type, m.is_internal, m.created_at,
            m.metadata->>'mediaType' AS media_type
          FROM unnest(${previewIdArraySql}) AS c(conversation_id)
          CROSS JOIN LATERAL (
            SELECT id, content, sender_type, is_internal, created_at, metadata
            FROM messages
            WHERE conversation_id = c.conversation_id
              AND deleted_at IS NULL
            ORDER BY created_at DESC
            LIMIT 1
          ) m
        `)
          .catch((err) => {
            this.logger.error(`Error querying last messages: ${err}`);
            return [] as any[];
          }),
        this.db
          .execute(sql`
          SELECT c.conversation_id, m.provider_instance_id
          FROM unnest(${previewIdArraySql}) AS c(conversation_id)
          CROSS JOIN LATERAL (
            SELECT metadata->>'providerInstanceId' AS provider_instance_id
            FROM messages
            WHERE conversation_id = c.conversation_id
              AND deleted_at IS NULL
              AND coalesce(metadata->>'providerInstanceId', '') <> ''
              AND lower(coalesce(metadata->>'deliveryStatus', '')) <> 'failed'
            ORDER BY created_at DESC
            LIMIT 1
          ) m
        `)
          .catch((err) => {
            this.logger.error(`Error querying last send instances: ${err}`);
            return [] as any[];
          }),
        this.db
          .execute(sql`
          SELECT c.conversation_id, m.created_at, m.channel
          FROM unnest(${previewIdArraySql}) AS c(conversation_id)
          CROSS JOIN LATERAL (
            SELECT created_at, metadata->>'channel' AS channel
            FROM messages
            WHERE conversation_id = c.conversation_id
              AND deleted_at IS NULL
              AND sender_type = 'customer'
            ORDER BY created_at DESC
            LIMIT 1
          ) m
        `)
          .catch((err) => {
            this.logger.error(`Error querying last customer messages: ${err}`);
            return [] as any[];
          }),
        this.db
          .execute(sql`
          SELECT DISTINCT ON (conversation_id)
            conversation_id,
            metadata->>'mediaUrl' AS media_url,
            metadata->>'storageKey' AS storage_key,
            created_at
          FROM messages
          WHERE conversation_id IN (${previewListSql})
            AND deleted_at IS NULL
            AND is_internal = true
            AND (
              (metadata->>'isCallRecording') = 'true'
              OR content ILIKE '%Call recording%'
              OR content LIKE '%📞%'
            )
          ORDER BY conversation_id, created_at DESC
        `)
          .catch((err) => {
            this.logger.error(`Error querying call recordings: ${err}`);
            return [] as any[];
          }),
        Promise.resolve(
          this.db
            .select({
              conversationId: agentPhoneCallEvents.conversationId,
              direction: agentPhoneCallEvents.direction,
              isCrm: agentPhoneCallEvents.isCrm,
              n: sql<number>`count(*)::int`,
            })
            .from(agentPhoneCallEvents)
            .where(
              and(
                eq(agentPhoneCallEvents.organizationId, orgId),
                inArray(agentPhoneCallEvents.conversationId, previewIds),
                physicalConnectedCallSql(),
              ),
            )
            .groupBy(
              agentPhoneCallEvents.conversationId,
              agentPhoneCallEvents.direction,
              agentPhoneCallEvents.isCrm,
            ),
        ).catch((err) => {
          this.logger.warn(`callCountsMap query failed: ${err}`);
          return [] as any[];
        }),
        // Visits on this page's chats only: slips of "counts as a visit" forms linked to their leads.
        this.db
          .execute(
            sql`
            SELECT c.id AS conv_id, count(DISTINCT s.id)::int AS n
            FROM conversations c
            JOIN leads sl ON (sl.conversation_id = c.id OR sl.id = c.active_lead_id) AND sl.deleted_at IS NULL
            JOIN ops_form_submissions s ON s.lead_id = sl.id AND s.organization_id = ${orgId} AND s.deleted_at IS NULL
            JOIN ops_forms f ON f.id = s.form_id AND f.deleted_at IS NULL
            WHERE c.id = ANY(${previewIdArraySql})
              AND ${isVisitFormSql}
            GROUP BY c.id
          `,
          )
          .catch((err) => {
            this.logger.warn(`visitCountMap query failed: ${err}`);
            return [] as any[];
          }),
        // Card task status: the lead's open task, else its last closed one.
        loadLatestLeadTasks(this.db, orgId, cardLeadPairs).catch((err) => {
          this.logger.warn(`latestTaskMap query failed: ${err}`);
          return {} as Record<string, InboxLatestTask>;
        }),
        loadNextLeadFollowups(this.db, orgId, cardLeadPairs).catch((err) => {
          this.logger.warn(`nextFollowupMap query failed: ${err}`);
          return {} as Record<string, InboxNextFollowup>;
        }),
        this.loadInstanceMap(orgId),
        this.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, orgId))
          .limit(1),
      ]);

      for (const msg of lastMessagesResult as any[]) {
        lastMessagesMap[msg.conversation_id] = {
          id: msg.id,
          content: msg.content,
          senderType: msg.sender_type,
          isInternal: msg.is_internal,
          createdAt: msg.created_at,
          mediaType: msg.media_type || null,
        };
      }
      for (const msg of lastSendInstancesResult as any[]) {
        lastSendInstanceMap[msg.conversation_id] = {
          providerInstanceId: msg.provider_instance_id || null,
        };
      }
      for (const msg of lastCustomersResult as any[]) {
        lastCustomerAtMap[msg.conversation_id] = {
          createdAt: msg.created_at,
          channel: msg.channel || null,
        };
      }
      for (const row of lastRecordingsResult as any[]) {
        lastCallRecordingMap[row.conversation_id] = {
          mediaUrl: row.media_url || null,
          storageKey: row.storage_key || null,
          createdAt: row.created_at,
        };
      }
      for (const row of callAgg) {
        const cid = row.conversationId;
        if (!cid) continue;
        if (!callCountsMap[cid]) {
          callCountsMap[cid] = {
            crmIn: 0,
            crmOut: 0,
            nonCrmIn: 0,
            nonCrmOut: 0,
            incoming: 0,
            outgoing: 0,
          };
        }
        const n = Number(row.n) || 0;
        const dir = String(row.direction || '').toLowerCase();
        if (dir === 'incoming') callCountsMap[cid].incoming += n;
        if (dir === 'outgoing') callCountsMap[cid].outgoing += n;
        if (row.isCrm && dir === 'incoming') callCountsMap[cid].crmIn += n;
        if (row.isCrm && dir === 'outgoing') callCountsMap[cid].crmOut += n;
        if (!row.isCrm && dir === 'incoming')
          callCountsMap[cid].nonCrmIn += n;
        if (!row.isCrm && dir === 'outgoing')
          callCountsMap[cid].nonCrmOut += n;
      }
      for (const row of ((visitRowsOrEmpty as any)?.rows ||
        visitRowsOrEmpty ||
        []) as any[]) {
        const n = Number(row.n || 0) || 0;
        if (n > 0 && row.conv_id) visitCountMap[String(row.conv_id)] = n;
      }
      latestTaskMap = latestTasksLoaded;
      nextFollowupMap = nextFollowupsLoaded;
      instanceMap = instanceMapLoaded;
      orgForCc = orgForCcRow[0];
    } else {
      [instanceMap, orgForCc] = await Promise.all([
        this.loadInstanceMap(orgId),
        this.db
          .select({ settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, orgId))
          .limit(1)
          .then((rows) => rows[0]),
      ]);
    }

    const defaultCountryCode = normalizeDefaultCountryCode(
      (orgForCc?.settings as { defaultCountryCode?: string } | null)
        ?.defaultCountryCode,
    );

    const roleValuesByLead = await roleValuesPromise;
    const mapRow = async (r: (typeof results)[number]) => {
          const leadState = r.lead?.leadState as any;
          const lastMsg = lastMessagesMap[r.id] || null;
          const sendMeta =
            lastSendInstanceMap[r.id] || lastMsg?.metadata || null;
          const {
            channel,
            channelName,
            lastInstanceId,
          } = resolveChannelFromInstance(
            instanceMap,
            sendMeta?.providerInstanceId,
            sendMeta,
          );

          const lastCust = lastCustomerAtMap[r.id];
          const bridgeFields = buildInboxWhatsAppBridgeFields({
            customerPhone: r.customerPhone,
            leadPhone: r.lead?.phone,
            extractedData: (leadState?.extractedData || null) as
              | Record<string, unknown>
              | null,
            lastCustomerChannel: lastCust?.channel || channel,
            lastCustomerMessageAt: lastCust?.createdAt ?? null,
            defaultCountryCode,
          });

          let humanDiagnosis: HumanDiagnosis | null = null;
          const chatAccessible = !(
            scope &&
            isAgent(scope.role) &&
            r.assignedUserId !== scope.userId
          );
          // Detail fetch (conversationId) still needs diagnosis for the thread
          // pane. Paginated list uses escalationCategory / aiPauseReason.
          if (
            includeLeadState &&
            chatAccessible &&
            r.aiStatus === 'paused_by_system' &&
            r.lead?.id &&
            leadState
          ) {
            humanDiagnosis = this.escalationDiagnosis.buildDiagnosis({
              pauseReason: r.aiPauseReason || undefined,
              category:
                (r.escalationCategory as EscalationCategory) || undefined,
            });
          }

          const recording = lastCallRecordingMap[r.id];
          const callCounts = callCountsMap[r.id] || {
            crmIn: 0,
            crmOut: 0,
            nonCrmIn: 0,
            nonCrmOut: 0,
            incoming: 0,
            outgoing: 0,
          };
          const visitCount = visitCountMap[r.id] || 0;
          const primaryBucket =
            callCounts.crmIn > 0
              ? 'crm_incoming'
              : callCounts.crmOut > 0
                ? 'crm_outgoing'
                : callCounts.nonCrmIn > 0
                  ? 'non_crm_incoming'
                  : callCounts.nonCrmOut > 0
                    ? 'non_crm_outgoing'
                    : callCounts.incoming > 0
                      ? 'incoming'
                      : callCounts.outgoing > 0
                        ? 'outgoing'
                        : null;
          return {
            ...r,
            unreadCount: chatAccessible ? r.unreadCount : 0,
            channel,
            channelName,
            lastInstanceId,
            ...bridgeFields,
            lastMessage: chatAccessible ? lastMsg : null,
            hasCallRecording: chatAccessible ? !!recording : false,
            lastCallRecordingUrl: chatAccessible
              ? recording?.mediaUrl || null
              : null,
            lastCallRecordingStorageKey: chatAccessible
              ? recording?.storageKey || null
              : null,
            lastCallRecordingAt: chatAccessible
              ? recording?.createdAt || null
              : null,
            callCounts,
            callBucket: primaryBucket,
            visitCount,
            latestTask: chatAccessible ? latestTaskMap[r.id] || null : null,
            nextFollowup: chatAccessible
              ? nextFollowupMap[r.id] || null
              : null,
            humanDiagnosis,
            lead: r.lead?.id
              ? {
                  ...r.lead,
                  fieldRoles: roleValuesByLead.get(r.lead.id) || {},
                  ...(includeLeadState && this.leadFields
                    ? {
                        leadFields: await this.leadFields
                          .resolvedFieldsForLead(orgId, r.lead.id)
                          .catch(() => []),
                      }
                    : {}),
                  segment:
                    r.lead.segmentId && r.lead.segmentLabel
                      ? {
                          id: r.lead.segmentId,
                          label: r.lead.segmentLabel,
                          slug: r.lead.segmentSlug || '',
                        }
                      : null,
                  leadState: leadState || null,
                }
              : null,
          };
        };

    return {
      items: await Promise.all(results.map((r) => mapRow(r))),
      total,
    };
  }

  /**
   * Lightweight id list for inbox Select all — same filters as the paginated
   * inbox, without last-message / lead payloads.
   */
  async listConversationIds(
    orgId: string,
    query: {
      status?: string;
      search?: string;
      assignedUserId?: string;
      aiStatus?: string;
      whatsappInstanceId?: string;
      providerInstanceId?: string;
      originInstanceId?: string;
      escalationCategory?: string;
      channel?: string;
      messagesAfter?: string;
      messagesBefore?: string;
      /** today | overdue | due | later | none — the lead's next follow-up, org day. */
      followupDue?: string;
      followupCountMin?: number;
      followupCountMax?: number;
      label?: string;
      /** Lead filter spec JSON ({filters, logic}) — same as GET /leads?filters= (city, state, …). */
      filters?: string;
      stageId?: string;
      segmentId?: string;
      hasCallRecording?: string;
      sort?: string;
      limit?: number;
      campaignId?: string;
      followupOutcome?: string;
      phoneCountryCode?: string;
      city?: string;
      callBucket?: string;
      hasVisits?: string;
      /** CSV of form ids: chats whose lead filled one of them (Operations Forms lead link). */
      filledFormId?: string;
    },
    scope?: RequestScope,
  ) {
    const unreadOnly = isUnreadOnly(query.status);
    const whereQuery = {
      ...query,
      status: unreadOnly ? undefined : query.status,
      forceTeamScope: true as const,
    };
    const baseWhere = await this.buildConversationListWhere(
      orgId,
      whereQuery,
      scope,
    );
    const whereClause = unreadOnly
      ? and(baseWhere, gt(conversations.unreadCount, 0))
      : baseWhere;

    const cap = Math.min(Math.max(Number(query.limit) || 8000, 1), 10000);

    const [{ total }] = await this.db
      .select({
        total: sql<number>`count(distinct ${conversations.id})::int`,
      })
      .from(conversations)
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(whereClause);

    const rows = await this.db
      .selectDistinct({ id: conversations.id })
      .from(conversations)
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(whereClause)
      .limit(cap);

    return {
      ids: rows.map((r) => r.id),
      total,
      truncated: total > rows.length,
    };
  }

  async getConversationFacets(
    orgId: string,
    query: {
      status?: string;
      search?: string;
      assignedUserId?: string;
      aiStatus?: string;
      whatsappInstanceId?: string;
      providerInstanceId?: string;
      /** Lead origin (first message / IndiaMART) — same semantics as leads instanceId */
      originInstanceId?: string;
      escalationCategory?: string;
      channel?: string;
      messagesAfter?: string;
      messagesBefore?: string;
      /** today | overdue | due | later | none — the lead's next follow-up, org day. */
      followupDue?: string;
      followupCountMin?: number;
      followupCountMax?: number;
      label?: string;
      /** Lead filter spec JSON ({filters, logic}) — same as GET /leads?filters= (city, state, …). */
      filters?: string;
      stageId?: string;
      segmentId?: string;
      campaignId?: string;
      followupOutcome?: string;
      phoneCountryCode?: string;
      city?: string;
      callBucket?: string;
      hasVisits?: string;
      /** CSV of form ids: chats whose lead filled one of them (Operations Forms lead link). */
      filledFormId?: string;
    },
    scope?: RequestScope,
  ) {
    // Redis stale-while-revalidate: shared by all replicas and kept 30 min, so a visit after a
    // quiet minute no longer pays the 1.5–3.7s recompute (old in-memory cache went cold at 60s).
    const cacheKey = `inbox_facets:v4:${orgId}:${scope?.userId || ''}:${scope?.role || ''}:${createHash('sha1').update(JSON.stringify(query)).digest('hex')}`;
    return swrCache(
      this.redisService,
      cacheKey,
      // ~2s per recompute; every open inbox triggered one each 20s and kept the DB busy.
      { freshSeconds: 2 * 60, maxAgeSeconds: 30 * 60 },
      () =>
        this.computeConversationFacets(orgId, query, scope).catch((err: any) => {
          // Drizzle's "Failed query: …" hides the Postgres reason; log it so the next failure is clear.
          const cause = err?.cause?.message || err?.cause || '';
          this.logger.error(`Inbox facets failed for org ${orgId}: ${cause || err?.message || err}`);
          throw err;
        }),
    );
  }

  /** `matching` (city_raw, city_key) → [{ value, label, count }] top cities by count. */
  private cityFacetAggSql(): SQL {
    return sql`COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('value', k, 'label', ${tidyCityLabelSql(sql.raw('label'))}, 'count', n)
        ORDER BY n DESC, k
      ) FROM (
        SELECT city_key AS k,
          mode() WITHIN GROUP (ORDER BY btrim(city_raw)) AS label,
          count(*)::int AS n
        FROM matching
        WHERE city_key IS NOT NULL
        GROUP BY city_key
        ORDER BY n DESC, city_key
        LIMIT ${INBOX_CITY_FACET_LIMIT}
      ) s
    ), '[]'::jsonb)`;
  }

  private async computeConversationFacets(
    orgId: string,
    query: {
      status?: string;
      search?: string;
      assignedUserId?: string;
      aiStatus?: string;
      whatsappInstanceId?: string;
      providerInstanceId?: string;
      originInstanceId?: string;
      escalationCategory?: string;
      channel?: string;
      messagesAfter?: string;
      messagesBefore?: string;
      /** today | overdue | due | later | none — the lead's next follow-up, org day. */
      followupDue?: string;
      followupCountMin?: number;
      followupCountMax?: number;
      label?: string;
      /** Lead filter spec JSON ({filters, logic}) — same as GET /leads?filters= (city, state, …). */
      filters?: string;
      stageId?: string;
      segmentId?: string;
      campaignId?: string;
      followupOutcome?: string;
      phoneCountryCode?: string;
      city?: string;
      callBucket?: string;
      hasVisits?: string;
      /** CSV of form ids: chats whose lead filled one of them (Operations Forms lead link). */
      filledFormId?: string;
    },
    scope?: RequestScope,
  ) {
    const facetQuery = { ...query };
    if ((facetQuery.status || '').includes('new_assigned')) {
      facetQuery.status = 'open';
    }
    const whereClause = await this.buildConversationListWhere(
      orgId,
      facetQuery,
      scope,
      { omitPlaygroundScan: true },
    );

    const playgroundExclude = sql`${conversations.id} NOT IN (
      SELECT DISTINCT m.conversation_id
      FROM messages m
      WHERE m.organization_id = ${orgId}
        AND m.deleted_at IS NULL
        AND m.conversation_id IS NOT NULL
        AND COALESCE(m.metadata->>'providerInstanceId', '') LIKE 'playground_instance_%'
    )`;

    const phoneExpr = sql`COALESCE(${leads.phone}, ${conversations.customerPhone})`;
    const codeExpr = phoneCallingCodeSql(phoneExpr);
    const leadJoinOn = and(
      eq(leads.id, conversations.activeLeadId),
      isNull(leads.deletedAt),
    );
    const cityValue = await this.inboxCityValueSql(orgId);
    const cityKey = cityKeySql(sql.raw('cv.raw'));
    // City counts ignore their own selection, so a City pick runs them on the rest of the filters.
    const citySelected = Boolean(
      query.city && csvTokens(query.city).some((t) => t.toLowerCase() !== 'all'),
    );
    const cityFacetsPromise = citySelected
      ? this.buildConversationListWhere(
          orgId,
          { ...facetQuery, city: undefined },
          scope,
          { omitPlaygroundScan: true },
        ).then((cityWhere) =>
          // Same shared-memory retry as the main query below.
          readLeadAggregation(this.db, (q) => q.execute(sql`
            WITH matching AS MATERIALIZED (
              SELECT cv.raw AS city_raw, ${cityKey} AS city_key
              FROM ${conversations}
              LEFT JOIN ${leads} ON ${leadJoinOn}
              LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
              LEFT JOIN LATERAL (SELECT ${cityValue} AS raw) cv ON true
              WHERE ${cityWhere}
                AND ${playgroundExclude}
            )
            SELECT jsonb_build_object(
              'byCity', ${this.cityFacetAggSql()},
              'cityMissing', (SELECT count(*)::int FROM matching WHERE city_key IS NULL)
            ) AS payload
          `)),
        ).catch((err) => {
          this.logger.warn(`Inbox city facets failed: ${err instanceof Error ? err.message : err}`);
          return null;
        })
      : null;

    // The unfiltered scan (every chat of a big org) runs parallel workers; prod's Docker Postgres has
    // only 64 MB of /dev/shm and failed it with 53100 "out of shared memory". Retry without them.
    const dimResult = await readLeadAggregation(this.db, (q) => q.execute(sql`
      WITH matching AS MATERIALIZED (
        SELECT
          ${conversations.id} AS id,
          ${conversations.status} AS status,
          ${conversations.unreadCount} AS unread_count,
          ${conversations.labels} AS labels,
          ${conversations.aiStatus} AS ai_status,
          ${conversations.escalationCategory} AS escalation_category,
          ${conversations.assignedUserId} AS assigned_user_id,
          ${leads.id} AS lead_id,
          ${leads.stageId} AS stage_id,
          ${leadStages.name} AS stage_name,
          ${leads.segmentId} AS segment_id,
          ${phoneExpr} AS phone,
          ${codeExpr} AS phone_country,
          cv.raw AS city_raw,
          ${cityKey} AS city_key
        FROM ${conversations}
        LEFT JOIN ${leads} ON ${leadJoinOn}
        LEFT JOIN ${leadStages} ON ${leads.stageId} = ${leadStages.id}
        LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
        LEFT JOIN LATERAL (SELECT ${cityValue} AS raw) cv ON true
        WHERE ${whereClause}
          AND ${playgroundExclude}
      ),
      -- Operations Forms linked to leads (phone question "Link to lead"): which chats filled which form.
      linked_forms AS (
        SELECT f.id, f.name, ${isVisitFormSql} AS is_visit_form
        FROM ops_forms f
        WHERE f.organization_id = ${orgId}
          AND f.deleted_at IS NULL
          AND f.fields @> '[{"linkToLead": true}]'::jsonb
      ),
      linked_slips AS (
        SELECT DISTINCT s.form_id, sl.id AS lead_id, sl.conversation_id
        FROM ops_form_submissions s
        JOIN linked_forms lf ON lf.id = s.form_id
        JOIN leads sl ON sl.id = s.lead_id AND sl.deleted_at IS NULL
        WHERE s.organization_id = ${orgId}
          AND s.deleted_at IS NULL
      ),
      form_hits AS (
        SELECT ls.form_id, m.id AS conv_id FROM linked_slips ls JOIN matching m ON m.id = ls.conversation_id
        UNION
        SELECT ls.form_id, m.id AS conv_id FROM linked_slips ls JOIN matching m ON m.lead_id = ls.lead_id
      ),
      call_counts AS (
        SELECT
          count(DISTINCT CASE WHEN lower(e.direction::text) = 'incoming' THEN c.id END)::int AS incoming,
          count(DISTINCT CASE WHEN lower(e.direction::text) = 'outgoing' THEN c.id END)::int AS outgoing,
          count(DISTINCT CASE WHEN lower(e.direction::text) = 'incoming' AND e.is_crm THEN c.id END)::int AS crm_incoming,
          count(DISTINCT CASE WHEN lower(e.direction::text) = 'outgoing' AND e.is_crm THEN c.id END)::int AS crm_outgoing,
          count(DISTINCT CASE WHEN lower(e.direction::text) = 'incoming' AND NOT e.is_crm THEN c.id END)::int AS non_crm_incoming,
          count(DISTINCT CASE WHEN lower(e.direction::text) = 'outgoing' AND NOT e.is_crm THEN c.id END)::int AS non_crm_outgoing
        FROM matching c
        INNER JOIN agent_phone_call_events e
          ON e.conversation_id = c.id
         AND e.organization_id = ${orgId}
      ),
      visit_count AS (
        SELECT count(DISTINCT h.conv_id)::int AS n
        FROM form_hits h JOIN linked_forms lf ON lf.id = h.form_id
        WHERE lf.is_visit_form
      ),
      indiamart AS (
        SELECT DISTINCT l.conversation_id AS id
        FROM leads l
        INNER JOIN matching c ON c.id = l.conversation_id
        WHERE l.organization_id = ${orgId}
          AND l.deleted_at IS NULL
          AND (
            (COALESCE(l.tags, '[]'::jsonb) ? 'indiamart')
            OR EXISTS (
              SELECT 1 FROM indiamart_leads il
              WHERE il.lead_id = l.id
                AND il.organization_id = ${orgId}
            )
          )
      ),
      origin_row AS (
        SELECT
          c.id,
          CASE
            WHEN i.id IS NOT NULL THEN 'indiamart'
            ELSE COALESCE(
              NULLIF(oc.origin_instance, ''),
              CASE
                WHEN oc.origin_channel IN ('instagram', 'messenger')
                  THEN oc.origin_channel
                ELSE NULL
              END
            )
          END AS source_key,
          lm.metadata->>'providerInstanceId' AS wa_instance
        FROM matching c
        LEFT JOIN indiamart i ON i.id = c.id
        -- Stored first-message origin (migration 0230).
        LEFT JOIN conversations oc ON oc.id = c.id
        LEFT JOIN LATERAL (
          SELECT m.metadata
          FROM messages m
          WHERE m.conversation_id = c.id
            AND m.organization_id = ${orgId}
            AND m.deleted_at IS NULL
          ORDER BY m.created_at DESC
          LIMIT 1
        ) lm ON true
      )
      SELECT jsonb_build_object(
        'all', (SELECT count(*)::int FROM matching),
        'byStatus', jsonb_build_object(
          'open', (SELECT count(*)::int FROM matching WHERE status = 'open'),
          'snoozed', (SELECT count(*)::int FROM matching WHERE status = 'snoozed'),
          'closed', (SELECT count(*)::int FROM matching WHERE status = 'closed'),
          'unread', (SELECT count(*)::int FROM matching WHERE COALESCE(unread_count, 0) > 0)
        ),
        'newAssigned', (
          SELECT count(*)::int FROM matching c
          WHERE c.status = 'open'
            AND ${this.recentlyAssignedMatchSql(orgId, sql`c.lead_id`, sql`c.id`)}
        ),
        'byAiStatus', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT COALESCE(ai_status::text, 'unknown') AS k, count(*)::int AS n
            FROM matching GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'byEscalation', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT COALESCE(escalation_category::text, 'none') AS k, count(*)::int AS n
            FROM matching GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'byPhoneCountry', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT COALESCE(phone_country::text, ${MISSING_FILTER_VALUE}) AS k, count(*)::int AS n
            FROM matching GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'byAssignee', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT COALESCE(assigned_user_id::text, 'unassigned') AS k, count(*)::int AS n
            FROM matching GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'bySegment', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT segment_id::text AS k, count(*)::int AS n
            FROM matching
            WHERE segment_id IS NOT NULL
            GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'byLabel', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT lbl AS k, count(*)::int AS n
            FROM matching
            CROSS JOIN LATERAL jsonb_array_elements_text(${jsonbArrayOrEmpty(sql.raw('labels'))}) AS lbl
            WHERE COALESCE(lbl, '') <> ''
            GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'byStage', COALESCE((
          SELECT jsonb_object_agg(stage_id::text, jsonb_build_object(
            'id', stage_id,
            'name', COALESCE(stage_name, 'Unknown'),
            'count', n
          )) FROM (
            SELECT stage_id, max(stage_name) AS stage_name, count(*)::int AS n
            FROM matching
            WHERE stage_id IS NOT NULL
            GROUP BY stage_id
          ) s
        ), '{}'::jsonb),
        'bySource', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT source_key AS k, count(*)::int AS n
            FROM origin_row
            WHERE COALESCE(source_key, '') <> ''
            GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'byWhatsappInstance', COALESCE((
          SELECT jsonb_object_agg(k, n) FROM (
            SELECT wa_instance AS k, count(*)::int AS n
            FROM origin_row
            WHERE COALESCE(wa_instance, '') <> ''
            GROUP BY 1
          ) s
        ), '{}'::jsonb),
        'byCallBucket', COALESCE((
          SELECT jsonb_build_object(
            'incoming', incoming,
            'outgoing', outgoing,
            'crm_incoming', crm_incoming,
            'crm_outgoing', crm_outgoing,
            'non_crm_incoming', non_crm_incoming,
            'non_crm_outgoing', non_crm_outgoing
          ) FROM call_counts
        ), '{}'::jsonb),
        'withVisits', COALESCE((SELECT n FROM visit_count), 0),
        'byFilledForm', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'formId', lf.id,
            'name', lf.name,
            'isVisitForm', lf.is_visit_form,
            'count', (SELECT count(DISTINCT h.conv_id) FROM form_hits h WHERE h.form_id = lf.id)
          ) ORDER BY lf.name)
          FROM linked_forms lf
        ), '[]'::jsonb),
        'byCity', ${citySelected ? sql`'[]'::jsonb` : this.cityFacetAggSql()},
        'cityMissing', (SELECT count(*)::int FROM matching WHERE city_key IS NULL)
      ) AS payload
    `));

    const dimRaw = ((dimResult as any)?.rows || dimResult || [])[0] || {};
    const payload = (dimRaw.payload || dimRaw.PAYLOAD || dimRaw) as Record<
      string,
      any
    >;
    const asCountMap = (raw: unknown): Record<string, number> => {
      if (!raw || typeof raw !== 'object') return {};
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        out[String(k)] = Number(v) || 0;
      }
      return out;
    };
    const byStatusRaw = payload.byStatus || {};
    const byStageRaw = payload.byStage || {};
    const byStage: Record<string, { id: string; name: string; count: number }> =
      {};
    if (byStageRaw && typeof byStageRaw === 'object') {
      for (const [id, val] of Object.entries(
        byStageRaw as Record<string, any>,
      )) {
        byStage[id] = {
          id: String(val?.id || id),
          name: String(val?.name || 'Unknown'),
          count: Number(val?.count) || 0,
        };
      }
    }

    const bySource = asCountMap(payload.bySource);
    const byWhatsappInstance = asCountMap(payload.byWhatsappInstance);
    const callBucketRaw = payload.byCallBucket || {};
    const byCallBucket: Record<string, number> = {
      crm_incoming: Number(callBucketRaw.crm_incoming || 0),
      crm_outgoing: Number(callBucketRaw.crm_outgoing || 0),
      non_crm_incoming: Number(callBucketRaw.non_crm_incoming || 0),
      non_crm_outgoing: Number(callBucketRaw.non_crm_outgoing || 0),
      incoming: Number(callBucketRaw.incoming || 0),
      outgoing: Number(callBucketRaw.outgoing || 0),
    };
    const withVisits = Number(payload.withVisits || 0);
    const byFilledForm = (Array.isArray(payload.byFilledForm) ? payload.byFilledForm : []).map(
      (f: any) => ({
        formId: String(f?.formId ?? ''),
        name: String(f?.name ?? ''),
        isVisitForm: f?.isVisitForm === true,
        count: Number(f?.count) || 0,
      }),
    );
    let cityPayload: Record<string, any> = payload;
    if (cityFacetsPromise) {
      const cityResult = await cityFacetsPromise;
      const cityRaw = ((cityResult as any)?.rows || cityResult || [])[0] || {};
      cityPayload = cityRaw.payload || cityRaw.PAYLOAD || cityRaw;
    }
    const byCity = (Array.isArray(cityPayload.byCity) ? cityPayload.byCity : [])
      .map((c: any) => ({
        value: String(c?.value ?? ''),
        label: String(c?.label ?? c?.value ?? ''),
        count: Number(c?.count) || 0,
      }))
      .filter((c: { value: string }) => c.value);
    const cityMissing = Number(cityPayload.cityMissing || 0);

    const facetsValue = {
      all: Number(payload.all || 0),
      byStatus: {
        open: Number(byStatusRaw.open || 0),
        snoozed: Number(byStatusRaw.snoozed || 0),
        closed: Number(byStatusRaw.closed || 0),
        unread: Number(byStatusRaw.unread || 0),
        newAssigned: Number(payload.newAssigned || 0),
      },
      newAssigned: Number(payload.newAssigned || 0),
      byLabel: asCountMap(payload.byLabel),
      byStage,
      byAiStatus: asCountMap(payload.byAiStatus),
      byEscalation: asCountMap(payload.byEscalation),
      byPhoneCountry: asCountMap(payload.byPhoneCountry),
      byAssignee: asCountMap(payload.byAssignee),
      bySegment: asCountMap(payload.bySegment),
      bySource,
      byWhatsappInstance,
      byCallBucket,
      /** Chats that filled a "counts as a visit" form (old apps' Has visits). */
      withVisits,
      /** Forms linked to leads, with how many chats filled each (?filledFormId=). */
      byFilledForm,
      /** Top cities by count: value = filter key (?city=), label = display spelling. */
      byCity,
      /** Chats whose lead has no city (filter value __na__). */
      cityMissing,
    };
    return facetsValue;
  }

  /**
   * Paginated gallery of customer-shared photos across conversations,
   * joined to the related lead for deep-linking from the UI.
   * Sales agents are scoped to photos on their assigned leads/chats.
   */
  async listPhotoGallery(
    orgId: string,
    query: {
      search?: string;
      limit?: number;
      offset?: number;
      startDate?: string;
      endDate?: string;
      stageId?: string;
      assignedUserId?: string;
      priority?: string;
      tag?: string;
      instanceId?: string;
      segmentId?: string;
      engagementStatusId?: string;
      intentId?: string;
      nurtureDeliveryState?: string;
      filters?: string;
    } = {},
    scope?: RequestScope,
  ) {
    const teamScope = await resolveTeamDataScope(this.db, orgId, scope);
    const galleryAssign = sqlAssignedToTeam(
      teamScope,
      sql`COALESCE(${leads.assignedUserId}, ${conversations.assignedUserId})`,
    );

    const limit = Math.min(Math.max(query.limit ?? 48, 1), 100);
    const offset = Math.max(query.offset ?? 0, 0);
    const searchTerm = query.search?.trim() || '';

    const imageFilter = sql`(
      ${messages.metadata}->>'mediaType' = 'image'
      OR COALESCE(${messages.metadata}->>'mimeType', '') LIKE 'image/%'
      OR COALESCE(${messages.metadata}->>'storageKey', '') ~* '\\.(jpe?g|png|webp|gif)$'
      OR lower(trim(${messages.content})) IN ('[image]', '[photo]', '[pic]')
    )`;

    const hasMediaRef = sql`(
      COALESCE(trim(${messages.metadata}->>'storageKey'), '') <> ''
      OR COALESCE(trim(${messages.metadata}->>'mediaUrl'), '') <> ''
    )`;

    // sender_type as a literal (not a bind param) so the planner can match the
    // partial customer-image index under generic prepared plans too.
    const filters = [
      eq(messages.organizationId, orgId),
      sql`${messages.senderType} = 'customer'`,
      isNull(messages.deletedAt),
      isNull(conversations.deletedAt),
      eq(conversations.organizationId, orgId),
      imageFilter,
      hasMediaRef,
    ];
    if (galleryAssign) filters.push(galleryAssign);

    if (searchTerm) {
      const pattern = `%${searchTerm}%`;
      const digitSearch = phoneDigitsForSearch(searchTerm);
      const searchParts = [
        sql`COALESCE(${leads.name}, '') ILIKE ${pattern}`,
        sql`${conversations.customerPhone} ILIKE ${pattern}`,
        sql`COALESCE(${leads.phone}, '') ILIKE ${pattern}`,
        sql`COALESCE(${leads.company}, '') ILIKE ${pattern}`,
      ];
      if (digitSearch) {
        searchParts.push(
          sql`regexp_replace(COALESCE(${conversations.customerPhone}, ''), '[^0-9]', '', 'g') LIKE ${`%${digitSearch}%`}`,
        );
      }
      filters.push(or(...searchParts)!);
    }

    if (query.startDate && !Number.isNaN(Date.parse(query.startDate))) {
      filters.push(gte(messages.createdAt, new Date(query.startDate)));
    }
    if (query.endDate && !Number.isNaN(Date.parse(query.endDate))) {
      filters.push(lte(messages.createdAt, new Date(query.endDate)));
    }

    if (query.stageId?.trim()) {
      const stageIds = query.stageId
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (stageIds.length === 1) {
        filters.push(eq(leads.stageId, stageIds[0]));
      } else if (stageIds.length > 1) {
        filters.push(inArray(leads.stageId, stageIds));
      }
    }

    const assignedScope =
      scope && isAgent(scope.role) ? scope.userId : query.assignedUserId;
    if (assignedScope) {
      if (assignedScope === 'unassigned') {
        filters.push(
          sql`COALESCE(${leads.assignedUserId}, ${conversations.assignedUserId}) IS NULL`,
        );
      } else {
        filters.push(
          sql`COALESCE(${leads.assignedUserId}, ${conversations.assignedUserId}) = ${assignedScope}`,
        );
      }
    }

    if (query.priority) {
      filters.push(
        eq(
          leads.priority,
          query.priority as 'low' | 'medium' | 'high' | 'urgent',
        ),
      );
    }

    if (query.segmentId) {
      filters.push(eq(leads.segmentId, query.segmentId));
    }
    if (query.engagementStatusId) {
      filters.push(eq(leads.engagementStatusId, query.engagementStatusId));
    }
    if (query.intentId) {
      filters.push(
        sql`${leads.intentIds} @> ${JSON.stringify([query.intentId])}::jsonb`,
      );
    }
    if (query.nurtureDeliveryState) {
      filters.push(eq(leads.nurtureDeliveryState, query.nurtureDeliveryState));
    }

    if (query.tag) {
      filters.push(sql`(
        EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(${jsonbArrayOrEmpty(leads.tags)}) AS t
          WHERE lower(t) = lower(${query.tag})
        )
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements_text(${jsonbArrayOrEmpty(conversations.labels)}) AS lb
          WHERE lower(lb) = lower(${query.tag})
        )
      )`);
    }

    if (query.instanceId) {
      if (query.instanceId === 'indiamart') {
        filters.push(leadOriginIndiaMartCond(orgId));
      } else if (isNonChannelLeadSource(query.instanceId)) {
        filters.push(
          sql`${effectiveLeadSourceSql(leads.source)} = ${query.instanceId}`,
        );
      } else if (
        query.instanceId === 'instagram' ||
        query.instanceId === 'messenger'
      ) {
        const channel = query.instanceId;
        const channelInstances =
          channel === 'instagram'
            ? await this.db
                .select({ id: schema.instagramInstances.id })
                .from(schema.instagramInstances)
                .where(eq(schema.instagramInstances.organizationId, orgId))
            : await this.db
                .select({ id: schema.messengerInstances.id })
                .from(schema.messengerInstances)
                .where(eq(schema.messengerInstances.organizationId, orgId));
        const channelIds = channelInstances.map((i) => i.id).filter(Boolean);
        filters.push(leadOriginChannelCond(orgId, channel, channelIds));
      } else {
        filters.push(leadOriginInstanceCond(orgId, query.instanceId));
      }
    }

    if (query.filters) {
      const filterSpec = parseFiltersParam(query.filters);
      if (filterSpec?.filters?.length) {
        const catalog =
          await this.leadInsightCanonicalizer.enrichCatalogWithClusters(
            orgId,
            await this.leadFilterCatalogService.buildCatalog(orgId),
          );
        const aiFilterSql = LeadFilterSqlBuilder.buildConditions(
          filterSpec,
          catalog,
          await loadOrgTimezone(this.db, orgId),
        );
        if (aiFilterSql) {
          filters.push(aiFilterSql);
        }
      }
    }

    const whereClause = and(...filters);

    // The total scans every matching image in the org; the page itself is a
    // short index walk. Serve the total stale-while-revalidate (pagination
    // only) and run it alongside the page instead of before it.
    const { limit: _limit, offset: _offset, ...countKeyQuery } = query;
    const countCacheKey = `inbox_gallery_count:v1:${orgId}:${scope?.userId || ''}:${scope?.role || ''}:${createHash('sha1').update(JSON.stringify(countKeyQuery)).digest('hex')}`;
    const countPromise = swrCache(
      this.redisService,
      countCacheKey,
      { freshSeconds: 30, maxAgeSeconds: 10 * 60 },
      async () => {
        const [row] = await this.db
          .select({ count: sql<number>`count(*)::int` })
          .from(messages)
          .innerJoin(
            conversations,
            eq(conversations.id, messages.conversationId),
          )
          .leftJoin(
            leads,
            and(
              eq(leads.id, conversations.activeLeadId),
              isNull(leads.deletedAt),
            ),
          )
          .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
          .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
          .where(whereClause);
        return row?.count ?? 0;
      },
    );

    const rowsPromise = this.db
      .select({
        messageId: messages.id,
        conversationId: messages.conversationId,
        content: messages.content,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
        customerPhone: conversations.customerPhone,
        leadId: leads.id,
        leadName: leads.name,
        leadPhone: leads.phone,
        leadCompany: leads.company,
        leadStageId: leads.stageId,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(whereClause)
      .orderBy(desc(messages.createdAt))
      .limit(limit)
      .offset(offset);
    const [total, rows] = await Promise.all([countPromise, rowsPromise]);

    // Fallback when active lead is missing or soft-deleted
    const missingLeadConvIds = [
      ...new Set(rows.filter((r) => !r.leadId).map((r) => r.conversationId)),
    ];

    const fallbackLeadByConv = new Map<
      string,
      {
        id: string;
        name: string;
        phone: string | null;
        company: string | null;
        stageId: string | null;
      }
    >();

    if (missingLeadConvIds.length > 0) {
      const fallbackLeads = await this.db
        .select({
          id: leads.id,
          name: leads.name,
          phone: leads.phone,
          company: leads.company,
          stageId: leads.stageId,
          conversationId: leads.conversationId,
          isOpen: leads.isOpen,
          updatedAt: leads.updatedAt,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, orgId),
            inArray(leads.conversationId, missingLeadConvIds),
            isNull(leads.deletedAt),
          ),
        )
        .orderBy(desc(leads.isOpen), desc(leads.updatedAt));

      for (const lead of fallbackLeads) {
        if (!lead.conversationId) continue;
        if (!fallbackLeadByConv.has(lead.conversationId)) {
          fallbackLeadByConv.set(lead.conversationId, {
            id: lead.id,
            name: lead.name,
            phone: lead.phone,
            company: lead.company,
            stageId: lead.stageId,
          });
        }
      }
    }

    const stageIds = [
      ...new Set(
        rows
          .map((r) => r.leadStageId)
          .concat([...fallbackLeadByConv.values()].map((l) => l.stageId))
          .filter((id): id is string => !!id),
      ),
    ];

    const stageNameById = new Map<string, string>();
    if (stageIds.length > 0) {
      const stages = await this.db
        .select({ id: leadStages.id, name: leadStages.name })
        .from(leadStages)
        .where(inArray(leadStages.id, stageIds));
      for (const s of stages) stageNameById.set(s.id, s.name);
    }

    const items = rows.map((row) => {
      const hydrated = this.storage.hydrateMessageForClient({
        content: row.content,
        metadata: row.metadata,
      });
      const meta = (hydrated.metadata || {}) as Record<string, unknown>;
      const storageKey =
        typeof meta.storageKey === 'string' ? meta.storageKey : null;
      const mediaUrl = typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
      const mimeType = typeof meta.mimeType === 'string' ? meta.mimeType : null;

      const fallback = fallbackLeadByConv.get(row.conversationId);
      const leadId = row.leadId || fallback?.id || null;
      const leadName = row.leadName || fallback?.name || null;
      const leadPhone =
        row.leadPhone || fallback?.phone || row.customerPhone || null;
      const leadCompany = row.leadCompany || fallback?.company || null;
      const stageId = row.leadStageId || fallback?.stageId || null;

      return {
        messageId: row.messageId,
        conversationId: row.conversationId,
        storageKey,
        mediaUrl,
        mimeType,
        createdAt: row.createdAt,
        customerPhone: row.customerPhone,
        leadId,
        leadName,
        leadPhone,
        leadCompany,
        stageId,
        stageName: stageId ? stageNameById.get(stageId) || null : null,
      };
    });

    return {
      items,
      total,
      limit,
      offset,
    };
  }

  async getNotes(
    orgId: string,
    conversationId: string,
    scope?: RequestScope,
    pagination?: { limit?: number; before?: string },
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );

    const conv = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (conv.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    const baseFilters = and(
      eq(messages.conversationId, conversationId),
      eq(messages.isInternal, true),
      isNull(messages.deletedAt),
    );

    const mapRows = (rows: (typeof messages.$inferSelect)[]) =>
      rows.map((m) => this.storage.hydrateMessageForClient(m));

    if (!pagination?.limit) {
      const rows = await this.db
        .select()
        .from(messages)
        .where(baseFilters)
        .orderBy(desc(messages.createdAt));
      return mapRows(rows);
    }

    const limit = Math.min(Math.max(pagination.limit, 1), 100);
    const beforeDate = pagination.before ? new Date(pagination.before) : null;
    if (pagination.before && Number.isNaN(beforeDate?.getTime())) {
      throw new BadRequestException('Invalid before cursor');
    }

    const pageFilters = beforeDate
      ? and(baseFilters, lt(messages.createdAt, beforeDate))
      : baseFilters;

    const rows = await this.db
      .select()
      .from(messages)
      .where(pageFilters)
      .orderBy(desc(messages.createdAt))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    return { items: mapRows(page), hasMore };
  }

  async getLabelCatalog(orgId: string) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) {
      throw new NotFoundException('Organization not found');
    }

    const catalog = org.settings?.inboxLabelCatalog;
    return Array.isArray(catalog) ? catalog : [];
  }

  async updateLabelCatalog(orgId: string, labels: string[], scope?: RequestScope) {
    if (scope && !canCreateTags(scope.role)) {
      throw new ForbiddenException('Only the owner or an admin can change the tag list');
    }
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);

    if (!org) {
      throw new NotFoundException('Organization not found');
    }

    const cleaned = (labels || [])
      .map((l) => (typeof l === 'string' ? l.trim() : ''))
      .filter(Boolean);

    const newSettings = {
      ...(org.settings || {}),
      inboxLabelCatalog: cleaned,
    };

    await this.db
      .update(organizations)
      .set({ settings: newSettings, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));

    return cleaned;
  }

  /** Preset texts agents pick from when adding an internal note. */
  async getQuickNotes(orgId: string): Promise<{ notes: string[] }> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    const saved = (org.settings as Record<string, unknown> | null)?.quickNotes;
    return { notes: Array.isArray(saved) ? normalizeQuickNotes(saved) : [...DEFAULT_QUICK_NOTES] };
  }

  async updateQuickNotes(orgId: string, notes: unknown, scope?: RequestScope): Promise<{ notes: string[] }> {
    if (scope && !canCreateTags(scope.role)) {
      throw new ForbiddenException('Only the owner or an admin can change quick notes');
    }
    const cleaned = normalizeQuickNotes(notes);
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    await this.db
      .update(organizations)
      .set({ settings: { ...(org.settings || {}), quickNotes: cleaned }, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return { notes: cleaned };
  }

  async broadcast(
    orgId: string,
    userId: string,
    role: string,
    body: { leadIds: string[]; content: string; templateName?: string; whatsappInstanceId?: string; templateLanguage?: string; templateBodyVars?: string[] },
  ) {
    const allowed = ['owner', 'admin', 'manager', 'agent'];
    if (!allowed.includes(role)) {
      throw new ForbiddenException('Broadcast requires agent role or higher');
    }

    let templateInstance: typeof whatsappInstances.$inferSelect | undefined;
    if (body.templateName && body.whatsappInstanceId) {
      [templateInstance] = await this.db.select().from(whatsappInstances).where(and(eq(whatsappInstances.id, body.whatsappInstanceId), eq(whatsappInstances.organizationId, orgId))).limit(1);
      if (!templateInstance || !['doubletick', 'meta_cloud'].includes(templateInstance.provider) || templateInstance.status !== 'CONNECTED') throw new BadRequestException('Choose a connected DoubleTick or WhatsApp Cloud API number in this organization');
    }
    const content = (body.content || '').trim();
    if (!content) {
      throw new BadRequestException('content is required');
    }
    // Final guard (31 Oct 2026): never send "your requirement" / "[Name]" / "nullxnull" values.
    const unsafeVars = body.templateName
      ? unsafeTemplateValuesReason(body.templateBodyVars || [])
      : null;
    if (unsafeVars) {
      this.logger.warn(`broadcast_template ${body.templateName} skipped: values contain "${unsafeVars}"`);
      throw new BadRequestException(
        `Template values contain "${unsafeVars}" — fix templateBodyVars before sending`,
      );
    }
    const leadIds = Array.isArray(body.leadIds)
      ? [...new Set(body.leadIds.filter(Boolean))]
      : [];
    if (leadIds.length === 0) {
      throw new BadRequestException('leadIds is required');
    }

    const leadRows = await this.db
      .select({
        id: leads.id,
        conversationId: leads.conversationId,
        phone: leads.phone,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, orgId),
          isNull(leads.deletedAt),
          sql`${leads.id} IN (${sql.join(
            leadIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        ),
      );

    const byId = new Map(leadRows.map((l) => [l.id, l]));
    let queued = 0;
    const failed: { leadId: string; reason: string }[] = [];
    const scope: RequestScope = { userId, role };

    for (const leadId of leadIds) {
      const lead = byId.get(leadId);
      if (!lead) {
        failed.push({ leadId, reason: 'Lead not found' });
        continue;
      }
      if (!lead.conversationId) {
        failed.push({ leadId, reason: 'Lead has no conversation' });
        continue;
      }
      if (!lead.phone && !lead.conversationId) {
        failed.push({ leadId, reason: 'Lead has no phone or conversation' });
        continue;
      }

      try {
        const sent = await this.sendMessage(
          orgId,
          userId,
          lead.conversationId,
          content,
          body.templateName
            ? { broadcast: true, templateName: body.templateName, templateLanguage: body.templateLanguage, templateBodyVars: body.templateBodyVars }
            : { broadcast: true },
          templateInstance?.providerInstanceId,
          scope,
        );
        if ((sent?.metadata as any)?.deliveryStatus === 'failed') throw new BadRequestException((sent?.metadata as any)?.deliveryError || 'Failed to queue template');
        queued += 1;
      } catch (err: any) {
        failed.push({
          leadId,
          reason: err?.message || String(err),
        });
      }
    }

    return { queued, failed };
  }

  async getConversationEscalationState(
    orgId: string,
    conversationId: string,
    scope?: RequestScope,
  ) {
    await this.assertConversationAccess(orgId, conversationId, scope);
    const [row] = await this.db
      .select({
        id: conversations.id,
        aiStatus: conversations.aiStatus,
        aiPauseReason: conversations.aiPauseReason,
        escalationCategory: conversations.escalationCategory,
        leadId: leads.id,
      })
      .from(conversations)
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (!row) throw new NotFoundException('Conversation not found');

    if (row.aiStatus === 'active' || !row.aiStatus) {
      return {
        humanDiagnosis: null,
        escalationCategory: null,
      };
    }

    const humanDiagnosis = row.leadId
      ? this.escalationDiagnosis.buildDiagnosis({
          pauseReason: row.aiPauseReason || undefined,
          category: (row.escalationCategory as EscalationCategory) || undefined,
        })
      : null;

    return {
      escalationCategory: row.escalationCategory,
      humanDiagnosis,
    };
  }

  /** A sent message with metadata.vendorSources added, for members with the Vendors page. Never throws. */
  async withVendorSources<T>(orgId: string, scope: RequestScope, message: T): Promise<T> {
    try {
      const m = message as unknown as { senderType?: string; content?: unknown; metadata?: Record<string, any> };
      if (!m || typeof m !== 'object' || !m.metadata) return message;
      if (!(await canAccessVendors(this.dbService, orgId, scope).catch(() => false))) return message;
      const [withSources] = await attachVendorSources(this.dbService, orgId, [
        { ...m, senderType: m.senderType || 'user', metadata: m.metadata },
      ]);
      return withSources as unknown as T;
    } catch {
      return message;
    }
  }

  async getMessages(
    orgId: string,
    conversationId: string,
    scope?: RequestScope,
    pagination?: {
      limit?: number;
      before?: string;
      callRecordingsOnly?: boolean;
    },
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );

    const recordingOnly = pagination?.callRecordingsOnly === true;
    const recordingFilter = recordingOnly
      ? sql`(
          ${messages.isInternal} = true
          AND (
            (${messages.metadata}->>'isCallRecording') = 'true'
            OR ${messages.content} ILIKE '%Call recording%'
            OR ${messages.content} LIKE ${'%📞%'}
            OR ${messages.content} LIKE ${'%🎤%'}
            OR LOWER(COALESCE(${messages.metadata}->>'mediaType', '')) IN ('audio', 'voice', 'ptt')
            OR COALESCE(${messages.metadata}->>'mediaUrl', '') ILIKE '%.m4a%'
            OR COALESCE(${messages.metadata}->>'storageKey', '') ILIKE '%.m4a%'
            OR COALESCE(${messages.metadata}->>'fileName', '') ILIKE '%.m4a%'
            OR COALESCE(${messages.metadata}->>'mediaUrl', '') ILIKE '%.mp3%'
            OR COALESCE(${messages.metadata}->>'storageKey', '') ILIKE '%.mp3%'
            OR COALESCE(${messages.metadata}->>'fileName', '') ILIKE '%.mp3%'
          )
        )`
      : undefined;

    const baseFilters = recordingFilter
      ? and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          recordingFilter,
        )
      : and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
        );

    const mapRows = async (
      rows: {
        id: string;
        senderType: string;
        content: string;
        isInternal: boolean;
        metadata: unknown;
        createdAt: Date;
      }[],
    ) => {
      const instanceMap = await this.loadInstanceMap(orgId);
      // Vendor matches under customer photos: hydrateMessageForClient strips them; members with the
      // Vendors page get them back (never the AI, a public action card or an agent without the page).
      const showVendorMatches = scope
        ? await canAccessVendors(this.dbService, orgId, scope).catch(() => false)
        : false;
      const mapped = rows.map((m) => {
        const hydrated = this.storage.hydrateMessageForClient(m);
        let meta = (hydrated.metadata || {}) as Record<string, any>;
        const rawPhotoMatch = showVendorMatches
          ? ((m.metadata || {}) as Record<string, any>).photoMatch
          : undefined;
        if (rawPhotoMatch && typeof rawPhotoMatch === 'object') {
          meta = { ...meta, photoMatch: rawPhotoMatch };
        }
        const providerInstanceId = meta.providerInstanceId as
          | string
          | undefined;
        const inst = providerInstanceId
          ? instanceMap[providerInstanceId]
          : null;
        return {
          ...hydrated,
          metadata: meta,
          instanceName: inst?.name ?? null,
          instanceChannel: inst?.channel ?? meta.channel ?? null,
        };
      });
      // Vendor trading: under a sent vendor product, who supplies it and how to reach them (same
      // members as the vendor photo matches; never the AI or a public card).
      if (!showVendorMatches) return mapped;
      return attachVendorSources(this.dbService, orgId, mapped).catch((err) => {
        this.logger.warn(`vendor sources skipped: ${String(err)}`);
        return mapped;
      });
    };

    // Backward compatible: no limit → return full chronological history.
    if (!pagination?.limit) {
      const rows = await this.db
        .select({
          id: messages.id,
          senderType: messages.senderType,
          content: messages.content,
          isInternal: messages.isInternal,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(baseFilters)
        .orderBy(messages.createdAt);
      return mapRows(rows);
    }

    const limit = Math.min(Math.max(pagination.limit, 1), 100);
    const beforeDate = pagination.before ? new Date(pagination.before) : null;
    if (pagination.before && Number.isNaN(beforeDate?.getTime())) {
      throw new BadRequestException('Invalid before cursor');
    }

    const pageFilters = beforeDate
      ? and(baseFilters, lt(messages.createdAt, beforeDate))
      : baseFilters;

    const rows = await this.db
      .select({
        id: messages.id,
        senderType: messages.senderType,
        content: messages.content,
        isInternal: messages.isInternal,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(pageFilters)
      .orderBy(desc(messages.createdAt))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const items = await mapRows(page.reverse());

    return { items, hasMore };
  }

  async uploadMessageMedia(
    orgId: string,
    conversationId: string,
    fileName: string,
    mimeType: string,
    fileDataBase64: string,
    scope?: RequestScope,
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );
    const conv = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (conv.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    if (!fileDataBase64) {
      throw new BadRequestException('fileData is required');
    }

    const buffer = Buffer.from(fileDataBase64, 'base64');
    if (buffer.length > InboxService.MAX_UPLOAD_BYTES) {
      throw new BadRequestException('File exceeds 100 MB limit');
    }

    const storageKey = this.storage.buildObjectKey(
      'outbound',
      orgId,
      conversationId,
      this.storage.buildUniqueFileName(fileName, mimeType),
    );
    const upload = await this.storage.uploadBuffer(
      storageKey,
      buffer,
      mimeType,
    );

    return {
      success: true,
      // url kept for providers / older clients; prefer `key` when persisting
      url: upload.publicUrl,
      key: upload.key,
      storageKey: upload.key,
    };
  }

  /**
   * Normalize optional call timing fields from mobile upload payloads.
   * Prefer explicit durationSeconds; else derive from startedAt/endedAt.
   *
   * Naive ISO strings (no Z / offset) are the org's wall clock — older app builds send
   * Dart's DateTime.toIso8601String() on a local DateTime, which omits the offset, and
   * Node on UTC servers would otherwise mis-read them as UTC.
   */
  private parseClientDateTime(value?: string | null): Date | null {
    return parseClientDateTime(value);
  }

  private resolveCallTimingMeta(body: {
    startedAt?: string;
    endedAt?: string;
    durationSeconds?: number;
    calledAt?: string;
  }): {
    startedAt: string | null;
    endedAt: string | null;
    durationSeconds: number | null;
  } {
    const started = this.parseClientDateTime(body.startedAt);
    const ended =
      this.parseClientDateTime(body.endedAt) ||
      this.parseClientDateTime(body.calledAt);

    let durationSeconds: number | null = null;
    if (
      typeof body.durationSeconds === 'number' &&
      Number.isFinite(body.durationSeconds) &&
      body.durationSeconds >= 0
    ) {
      durationSeconds = Math.round(body.durationSeconds);
    } else if (started && ended && ended.getTime() >= started.getTime()) {
      durationSeconds = Math.round(
        (ended.getTime() - started.getTime()) / 1000,
      );
    }

    // Guard against obviously bad telephony timestamps (e.g. > 6h).
    if (durationSeconds != null && durationSeconds > 6 * 60 * 60) {
      durationSeconds = null;
    }

    return {
      startedAt: started ? started.toISOString() : null,
      endedAt: ended ? ended.toISOString() : null,
      durationSeconds,
    };
  }

  /**
   * Re-import of the same OEM file / fingerprint must not create another
   * lead_activity — that is what inflated Agent Reports "calls today".
   */
  private async findExistingImportedCall(
    orgId: string,
    userId: string,
    opts: {
      sourceFingerprint?: string | null;
      originalFileName?: string | null;
      contentHash?: string | null;
      startedAt?: string | null;
      phone?: string | null;
    },
  ) {
    const keys = callImportIdentityKeys(opts);
    if (keys.length === 0) return null;

    const base = and(
      eq(leadActivities.organizationId, orgId),
      eq(leadActivities.type, 'call'),
      eq(leadActivities.performedById, userId),
    );

    for (const key of keys) {
      const [row] = await this.db
        .select()
        .from(leadActivities)
        .where(
          and(
            base,
            sql`${leadActivities.metadata}->>${sql.raw(`'${key.field}'`)} = ${key.value}`,
          ),
        )
        .orderBy(desc(leadActivities.createdAt))
        .limit(1);
      if (row) {
        const meta = (row.metadata || {}) as Record<string, any>;
        if (key.field === 'originalFileName' && !sameRecordingCall(opts, meta)) continue;
        return row;
      }
    }
    return null;
  }

  private async replayExistingCallImport(existing: typeof leadActivities.$inferSelect) {
    const meta =
      existing.metadata && typeof existing.metadata === 'object'
        ? (existing.metadata as Record<string, unknown>)
        : {};
    const mediaUrl = typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
    const storageKey =
      typeof meta.storageKey === 'string' ? meta.storageKey : null;
    const conversationId =
      typeof meta.conversationId === 'string' ? meta.conversationId : null;
    let note: typeof messages.$inferSelect | null = null;
    if (conversationId && (mediaUrl || storageKey)) {
      const [found] = await this.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.isInternal, true),
            storageKey
              ? sql`${messages.metadata}->>'storageKey' = ${storageKey}`
              : sql`${messages.metadata}->>'mediaUrl' = ${mediaUrl}`,
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      note = found || null;
    }
    return {
      note: note ? this.storage.hydrateMessageForClient(note) : null,
      transcript: typeof meta.transcript === 'string' ? meta.transcript : null,
      transcriptionError: null,
      mediaUrl,
      storageKey,
      leadId: existing.leadId,
      activity: existing,
      transcriptionSource: 'skipped' as const,
      conversationId,
      redirectedFrom: null,
      alreadyImported: true,
    };
  }

  private async replaceImportedCallMedia(input: {
    orgId: string;
    userId: string;
    buffer: Buffer;
    mimeType: string;
    resolvedName: string;
    conversationId: string;
    noteId?: string | null;
    activity?: typeof leadActivities.$inferSelect | null;
    body: {
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      calledAt?: string;
      sourceFingerprint?: string;
      phone?: string;
      callDirection?: string;
    };
    isCrm: boolean;
    leadId?: string | null;
  }) {
    if (!input.conversationId) return null;
    const contentHash = callAudioContentHash(input.buffer);
    const storageKey = this.storage.buildObjectKey(
      'outbound',
      input.orgId,
      input.conversationId,
      this.storage.buildUniqueFileName(input.resolvedName, input.mimeType),
    );
    const upload = await this.storage.uploadBuffer(
      storageKey,
      input.buffer,
      input.mimeType,
    );
    const timing = this.resolveCallTimingMeta(input.body);
    let durationSeconds = timing.durationSeconds;
    try {
      const probed = await probeAudioDurationSeconds(input.buffer, {
        mimeType: input.mimeType,
        fileName: input.resolvedName,
      });
      if (probed != null) durationSeconds = probed;
    } catch (err: any) {
      this.logger.warn(
        `replaceImportedCallMedia duration probe failed: ${err?.message || err}`,
      );
    }

    const patch = {
      mediaUrl: upload.publicUrl,
      storageKey: upload.key,
      fileName: input.resolvedName,
      contentHash,
      audioBytes: input.buffer.length,
      durationSeconds,
      durationSource: 'audio_file' as const,
      replacedStubAt: new Date().toISOString(),
    };

    let note: typeof messages.$inferSelect | null = null;
    if (input.noteId) {
      const [found] = await this.db
        .select()
        .from(messages)
        .where(eq(messages.id, input.noteId))
        .limit(1);
      note = found || null;
    }
    if (note) {
      const nm = {
        ...((note.metadata || {}) as Record<string, unknown>),
        ...patch,
      };
      const [updated] = await this.db
        .update(messages)
        .set({ metadata: nm, updatedAt: new Date() })
        .where(eq(messages.id, note.id))
        .returning();
      note = updated || note;
      this.realtimeGateway.emitConversationEvent(
        input.orgId,
        input.conversationId,
        'message_updated',
        {
          conversationId: input.conversationId,
          message: this.storage.hydrateMessageForClient(note),
        },
      );
    }

    if (input.activity) {
      const am = {
        ...((input.activity.metadata || {}) as Record<string, unknown>),
        ...patch,
      };
      await this.db
        .update(leadActivities)
        .set({ metadata: am })
        .where(eq(leadActivities.id, input.activity.id));
    }

    const fingerprint =
      (input.body.sourceFingerprint || '').trim() ||
      `import:${input.conversationId}:${input.resolvedName}:${upload.key}`;
    try {
      this.phoneCallEvents.enqueue({
        organizationId: input.orgId,
        userId: input.userId,
        sourceFingerprint: fingerprint,
        phone: input.body.phone || null,
        direction: input.body.callDirection,
        isCrm: input.isCrm,
        leadId: input.leadId || null,
        conversationId: input.conversationId,
        calledAt: input.body.calledAt || timing.endedAt || timing.startedAt,
        startedAt: timing.startedAt,
        endedAt: timing.endedAt,
        durationSeconds,
        fileName: input.resolvedName,
        hasRecording: true,
        activityId: input.activity?.id || null,
        noteId: note?.id || input.noteId || null,
      });
    } catch (err: any) {
      this.logger.warn(
        `phone-call-event enqueue after recording replace failed: ${err?.message || err}`,
      );
    }

    return {
      note: note ? this.storage.hydrateMessageForClient(note) : null,
      transcript: null,
      transcriptionError: null,
      mediaUrl: upload.publicUrl,
      storageKey: upload.key,
      leadId: input.leadId || null,
      activity: input.activity || null,
      transcriptionSource: 'skipped' as const,
      conversationId: input.conversationId,
      redirectedFrom: null,
      alreadyImported: false,
      replaced: true,
      isCrm: input.isCrm,
    };
  }

  /**
   * Import a call recording for AI context only (never sent to the customer):
   * upload → Whisper transcription → internal note with transcript → lead call-log.
   */
  async importCallRecording(
    orgId: string,
    userId: string,
    conversationId: string,
    body: {
      fileName: string;
      mimeType: string;
      fileData: string;
      summary?: string;
      leadId?: string;
      calledAt?: string;
      guideAi?: boolean;
      /** Precomputed transcript (e.g. on-device Moonshine Tiny). Skips cloud STT. */
      transcript?: string;
      /** If true and no client transcript, skip Whisper; still create internal note with file URL. */
      skipTranscription?: boolean;
      /** Call start / end / duration from the device (seconds). */
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      /** incoming | outgoing | unknown from Android CallLog */
      callDirection?: string;
      sourceFingerprint?: string;
      phone?: string;
      /** OEM / device filename before CRM canonical rename */
      originalFileName?: string;
      /**
       * How the device decided this lead: filename_phone | call_log_* |
       * dial_session_filename | contact_name_alternate | …
       */
      matchMethod?: string;
      /** group_call_recordings row this recording came from (posted in a WhatsApp group). */
      groupRecordingId?: string;
    },
    scope?: RequestScope,
  ) {
    // Team-number calls never attach anywhere. Answer 2xx so the device drops
    // them from its upload queue instead of retrying on 403/404 forever.
    const [convForTeamCheck] = await this.db
      .select({
        customerPhone: conversations.customerPhone,
        deletedAt: conversations.deletedAt,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);
    if (
      await this.isTeamNumberRecording(orgId, userId, body, [
        convForTeamCheck?.customerPhone,
      ])
    ) {
      return { skipped: true as const, reason: 'team_number' as const };
    }

    // An upload aimed at the non-CRM store, or at a deleted chat (e.g. a
    // closed lead's old thread), goes to the number's live CRM chat, or stays
    // non-CRM — never a 404 the phone retries forever.
    if (
      !convForTeamCheck ||
      convForTeamCheck.deletedAt ||
      isUnmatchedCallVaultPhone(convForTeamCheck.customerPhone)
    ) {
      const vaultFilePhone = truthPhoneFromRecordingMeta({
        fileName: body.fileName,
        originalFileName: body.originalFileName,
        phone: body.phone,
      });
      const deadChatPhone = isUnmatchedCallVaultPhone(
        convForTeamCheck?.customerPhone,
      )
        ? null
        : convForTeamCheck?.customerPhone;
      const crm = await this.findCrmConversationByPhoneTail(
        orgId,
        vaultFilePhone || body.phone || deadChatPhone,
      );
      if (!crm) {
        // `this as any`: the two imports call each other; keep inference acyclic.
        return (await (this as any).importNonCrmCallRecording(
          orgId,
          userId,
          body,
          scope,
        )) as never;
      }
      conversationId = crm.id;
      // The phone's lead id belonged to the dead chat; the live chat's lead wins.
      body = { ...body, leadId: undefined };
    }

    try {
      await this.assertCallRecordingAccess(orgId, conversationId, userId, scope);
    } catch (err) {
      if (!(err instanceof ForbiddenException)) throw err;
      // Another agent's lead and no recent call from this phone to hand it
      // over (e.g. recordings from before the agent joined). Keep the audio
      // for owner review instead of a 403 the phone retries all day.
      return (await (this as any).importNonCrmCallRecording(
        orgId,
        userId,
        body,
        scope,
        { keepNonCrm: true },
      )) as never;
    }

    const fileName = (body.fileName || 'call-recording.m4a').trim();
    const mimeType = (body.mimeType || 'audio/mp4').trim() || 'audio/mp4';
    const originalFileName = (body.originalFileName || '').trim() || null;
    // Prefer a stable CRM name — OEM contact names are noisy / non-unique.
    const safeBase = fileName
      .replace(/[^\w.-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^\.+/, '');
    const resolvedName =
      /^call_/i.test(safeBase) || /\d{8,}/.test(safeBase)
        ? safeBase || 'call-recording.m4a'
        : `call_${Date.now()}_${safeBase || 'recording.m4a'}`;
    if (!body.fileData) {
      throw new BadRequestException('fileData is required');
    }

    const buffer = Buffer.from(body.fileData, 'base64');
    if (buffer.length > InboxService.MAX_UPLOAD_BYTES) {
      throw new BadRequestException('File exceeds 100 MB limit');
    }
    const contentHash = callAudioContentHash(buffer);

    // Guard: never attach a recording whose truth phone (OEM original preferred)
    // embeds a different callee phone than this conversation. Auto-redirect when possible.
    let targetConversationId = conversationId;
    let redirectedFrom: string | null = null;
    // Audit trail for the match, so a wrong attachment is explainable later.
    let matchMethod: string | null = body.matchMethod?.trim()?.slice(0, 48) || null;
    let matchAmbiguous = false;
    let matchCandidates: number | null = null;
    const filePhone = truthPhoneFromRecordingMeta({
      fileName: resolvedName,
      originalFileName,
      phone: body.phone,
    });
    if (filePhone) {
      const [targetConv] = await this.db
        .select({
          id: conversations.id,
          customerPhone: conversations.customerPhone,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, orgId),
            isNull(conversations.deletedAt),
          ),
        )
        .limit(1);
      if (targetConv && !phonesMatch(filePhone, targetConv.customerPhone)) {
        // A manual Calls-screen selection must stay on the selected call/chat.
        if (matchMethod === 'manual_call_log') {
          throw new BadRequestException('Recording phone does not match the selected call chat');
        }
        const last10 = phoneTail10(filePhone);
        const candidates = await this.db
          .select({
            id: conversations.id,
            customerPhone: conversations.customerPhone,
          })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, orgId),
              isNull(conversations.deletedAt),
              sql`right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
            ),
          )
          .orderBy(desc(conversations.updatedAt))
          .limit(5);
        const [correct] = candidates;
        // One number on several chats means the redirect below is a guess.
        matchCandidates = candidates.length;
        matchAmbiguous = candidates.length > 1;

        if (correct?.id) {
          try {
            await this.assertCallRecordingAccess(
              orgId,
              correct.id,
              userId,
              scope,
            );
          } catch (err) {
            if (!(err instanceof ForbiddenException)) throw err;
            return (await (this as any).importNonCrmCallRecording(
              orgId,
              userId,
              body,
              scope,
              { keepNonCrm: true },
            )) as never;
          }
          this.logger.warn(
            `Call recording phone mismatch: file=${filePhone} chat=${targetConv.customerPhone} ` +
              `— redirecting ${conversationId} → ${correct.id}` +
              (matchAmbiguous
                ? ` (ambiguous: ${candidates.length} chats share ${last10})`
                : ''),
          );
          redirectedFrom = conversationId;
          targetConversationId = correct.id;
          matchMethod = 'redirect_phone_tail';
        } else {
          throw new BadRequestException(
            `Call recording phone ${filePhone} does not match this chat ` +
              `(${targetConv.customerPhone || 'unknown'}) and no matching chat was found`,
          );
        }
      }
    }

    let existingImport = await this.findExistingImportedCall(orgId, userId, {
      sourceFingerprint: body.sourceFingerprint,
      originalFileName,
      contentHash, startedAt: body.startedAt, phone: body.phone,
    });
    // An audio-less call row from the app's legacy fallback (its upload had
    // failed) is not an import. Pointing at another chat, it must not block
    // the real recording with "belongs to another call".
    if (existingImport) {
      const stubMeta = (existingImport.metadata || {}) as Record<string, any>;
      if (
        !stubMeta.mediaUrl &&
        !stubMeta.storageKey &&
        stubMeta.conversationId &&
        stubMeta.conversationId !== targetConversationId
      ) {
        existingImport = null;
      }
    }
    if (existingImport) {
      const existingMeta = (existingImport.metadata || {}) as Record<string, any>;
      const expectedLead = redirectedFrom ? null : body.leadId?.trim();
      if (
        existingMeta.conversationId &&
        existingMeta.conversationId !== targetConversationId &&
        (await this.isOwnCallVault(orgId, existingMeta.conversationId, userId))
      ) {
        return this.moveVaultCallToCrm(orgId, userId, {
          noteId: existingImport.id,
          conversationId: targetConversationId,
          sourceFingerprint: body.sourceFingerprint,
          scope,
        });
      }
      const comparableCall = (body.startedAt || body.sourceFingerprint?.startsWith('calllog:')) &&
        (existingMeta.startedAt || String(existingMeta.sourceFingerprint || '').startsWith('calllog:'));
      if ((existingMeta.conversationId && existingMeta.conversationId !== targetConversationId) ||
          (expectedLead && existingImport.leadId !== expectedLead) ||
          (comparableCall && !sameRecordingCall(body, existingMeta)) ||
          (body.matchMethod === 'manual_call_log' &&
            (existingMeta.conversationId !== targetConversationId ||
             !sameRecordingCall(body, existingMeta)))) {
        throw new BadRequestException('This recording belongs to another call, lead or chat');
      }
      if (existingMeta.conversationId) {
        await this.assertConversationAccess(orgId, existingMeta.conversationId, scope);
      }
      const storedBytes = storedAudioBytesFromMeta(existingImport.metadata);
      const replace = shouldReplaceImportedAudio({
        storedBytes,
        incomingBytes: buffer.length,
        storedContentHash: storedContentHashFromMeta(existingImport.metadata),
        incomingContentHash: contentHash,
      });
      if (!replace) {
        this.logger.log(
          `Skipping duplicate call recording import user=${userId} ` +
            `file=${originalFileName || resolvedName} fp=${(body.sourceFingerprint || '').slice(0, 48)}`,
        );
        return this.replayExistingCallImport(existingImport);
      }
      this.logger.log(
        `Replacing stub call recording user=${userId} ` +
          `${storedBytes}→${buffer.length} bytes file=${originalFileName || resolvedName}`,
      );
      const meta =
        existingImport.metadata && typeof existingImport.metadata === 'object'
          ? (existingImport.metadata as Record<string, unknown>)
          : {};
      const conversationFromMeta =
        typeof meta.conversationId === 'string' ? meta.conversationId : null;
      const replaced = await this.replaceImportedCallMedia({
        orgId,
        userId,
        buffer,
        mimeType,
        resolvedName,
        conversationId: conversationFromMeta || targetConversationId,
        noteId: typeof meta.noteId === 'string' ? meta.noteId : null,
        activity: existingImport,
        body,
        isCrm: true,
        leadId: existingImport.leadId,
      });
      if (replaced) return replaced;
      return this.replayExistingCallImport(existingImport);
    }

    const timing = this.resolveCallTimingMeta(body);
    const timingMeta = { ...timing };

    const storageKey = this.storage.buildObjectKey(
      'outbound',
      orgId,
      targetConversationId,
      this.storage.buildUniqueFileName(resolvedName, mimeType),
    );
    const upload = await this.storage.uploadBuffer(
      storageKey,
      buffer,
      mimeType,
    );
    const mediaUrl = upload.publicUrl;

    // Return as soon as the file is stored + note exists. Whisper / ffprobe /
    // guideAi continue in the background so mobile can clear the upload queue.
    const clientTranscript = (body.transcript || '').trim();
    const explicitlySkipped = body.skipTranscription === true;
    const shouldTranscribe = !clientTranscript && !explicitlySkipped;
    const transcriptionSource: 'client' | 'pending' | 'skipped' = clientTranscript
      ? 'client'
      : shouldTranscribe
        ? 'pending'
        : 'skipped';
    if (clientTranscript) {
      this.logger.log(
        `Using client-provided transcript for ${conversationId} (${clientTranscript.length} chars)`,
      );
    }

    const agentSummary = body.summary?.trim();
    const noteLines = [
      '📞 Call recording',
      agentSummary ? `Notes: ${agentSummary}` : null,
      clientTranscript ? `Transcript:\n${clientTranscript}` : null,
    ].filter(Boolean) as string[];

    const calledAtIso =
      this.parseClientDateTime(body.calledAt)?.toISOString() ||
      timing.endedAt ||
      timing.startedAt;

    const note = await this.addNote(
      orgId,
      userId,
      targetConversationId,
      noteLines.join('\n\n'),
      scope,
      {
        mediaUrl,
        storageKey: upload.key,
        mediaType: 'audio',
        fileName: resolvedName,
        isCallRecording: true,
        skipAiBridge: true,
        transcript: clientTranscript || null,
        transcriptionSource,
        ...(originalFileName ? { originalFileName } : {}),
        ...(body.phone?.trim() ? { phone: body.phone.trim() } : {}),
        ...(body.callDirection
          ? { callDirection: String(body.callDirection).toLowerCase() }
          : {}),
        ...(body.sourceFingerprint
          ? { sourceFingerprint: body.sourceFingerprint }
          : {}),
        contentHash,
        audioBytes: buffer.length,
        ...timingMeta,
        ...(calledAtIso ? { calledAt: calledAtIso } : {}),
        ...(body.groupRecordingId ? { groupRecordingId: body.groupRecordingId } : {}),
      },
    );

    // If we redirected, ignore client leadId (it belonged to the wrong chat).
    let leadId = redirectedFrom ? null : body.leadId?.trim() || null;
    if (!leadId) {
      const openLeads = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.conversationId, targetConversationId),
            eq(leads.isOpen, true),
            eq(leads.organizationId, orgId),
            isNull(leads.deletedAt),
          ),
        )
        // Newest deal first — an unordered limit(1) picked at random.
        .orderBy(desc(leads.createdAt))
        .limit(5);
      leadId = openLeads[0]?.id || null;
      if (openLeads.length > 1) {
        matchAmbiguous = true;
        matchCandidates = Math.max(matchCandidates ?? 0, openLeads.length);
        this.logger.warn(
          `Call recording matched a chat with ${openLeads.length} open leads ` +
            `(chat ${targetConversationId}) — picked ${leadId}`,
        );
      }
      if (!matchMethod) matchMethod = 'open_lead_on_chat';
    } else if (!matchMethod) {
      matchMethod = 'client_lead_id';
    }

    let activity: any = null;
    if (leadId) {
      const calledAt = this.parseClientDateTime(body.calledAt) || new Date();
      const description = [
        'Phone call',
        `recording: ${resolvedName}`,
        agentSummary ? `— ${agentSummary}` : null,
        clientTranscript ? `(transcribed)` : null,
      ]
        .filter(Boolean)
        .join(' ');

      const [row] = await this.db
        .insert(leadActivities)
        .values({
          organizationId: orgId,
          leadId,
          type: 'call',
          description,
          metadata: {
            fileName: resolvedName,
            mediaUrl,
            storageKey: upload.key,
            mediaType: 'audio',
            conversationId: targetConversationId,
            noteId: note?.id || null,
            calledAt: calledAt.toISOString(),
            summary: agentSummary || null,
            transcript: clientTranscript || null,
            ...(originalFileName ? { originalFileName } : {}),
            ...(body.phone?.trim() ? { phone: body.phone.trim() } : {}),
            ...(body.callDirection
              ? { callDirection: String(body.callDirection).toLowerCase() }
              : {}),
            ...(body.sourceFingerprint
              ? { sourceFingerprint: body.sourceFingerprint }
              : {}),
            contentHash,
            audioBytes: buffer.length,
            ...(redirectedFrom
              ? { redirectedFromConversationId: redirectedFrom }
              : {}),
            ...(matchMethod ? { matchedBy: matchMethod } : {}),
            ...(matchAmbiguous
              ? { matchAmbiguous: true, matchCandidates }
              : {}),
            ...timingMeta,
          },
          performedById: userId,
        })
        .returning();
      activity = row;

      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id: leadId,
      });
    }

    const fingerprint =
      (body.sourceFingerprint || '').trim() ||
      `import:${targetConversationId}:${resolvedName}:${upload.key}`;
    try {
      this.phoneCallEvents.enqueue({
        organizationId: orgId,
        userId,
        sourceFingerprint: fingerprint,
        phone: body.phone || null,
        direction: body.callDirection,
        isCrm: true,
        leadId: leadId || null,
        conversationId: targetConversationId,
        calledAt: body.calledAt || timing.endedAt || timing.startedAt,
        startedAt: timing.startedAt,
        endedAt: timing.endedAt,
        durationSeconds: timing.durationSeconds,
        fileName: resolvedName,
        hasRecording: true,
        activityId: activity?.id || null,
        noteId: note?.id || null,
        matchMethod,
        matchAmbiguous,
        matchCandidates,
      });
    } catch (err: any) {
      this.logger.warn(
        `phone-call-event enqueue after import failed: ${err?.message || err}`,
      );
    }

    void this.finishImportedCallRecording({
      orgId,
      userId,
      conversationId: targetConversationId,
      buffer,
      fileName: resolvedName,
      mimeType,
      noteId: note.id,
      activityId: activity?.id || null,
      agentSummary,
      shouldTranscribe,
      guideAi: Boolean(body.guideAi),
      scope,
    }).catch((err: any) =>
      this.logger.warn(
        `background call-import extras failed for ${targetConversationId}: ${err?.message || err}`,
      ),
    );

    return {
      note,
      transcript: clientTranscript || null,
      transcriptionError: null,
      mediaUrl,
      storageKey: upload.key,
      leadId,
      activity,
      transcriptionSource,
      conversationId: targetConversationId,
      redirectedFrom,
    };
  }

  private async finishImportedCallRecording(input: {
    orgId: string;
    userId: string;
    conversationId: string;
    buffer: Buffer;
    fileName: string;
    mimeType: string;
    noteId: string;
    activityId?: string | null;
    agentSummary?: string;
    shouldTranscribe: boolean;
    guideAi: boolean;
    scope?: RequestScope;
    /** Non-CRM store: no realtime events (see addNote `silent`). */
    silent?: boolean;
  }) {
    let durationSeconds: number | null = null;
    try {
      const probed = await probeAudioDurationSeconds(input.buffer, {
        mimeType: input.mimeType,
        fileName: input.fileName,
      });
      if (probed != null) durationSeconds = probed;
    } catch (err: any) {
      this.logger.warn(
        `Call recording duration probe failed for ${input.fileName}: ${err?.message || err}`,
      );
    }

    let transcript = '';
    let transcriptionError: string | null = null;
    let transcriptionSource: string | null = null;
    if (input.shouldTranscribe) {
      try {
        const enabled = await this.aiCore.isTranscriptionEnabled(input.orgId);
        if (enabled) {
          const result = await this.aiCore.transcribeAudio(
            input.orgId,
            input.buffer,
            input.fileName,
            input.mimeType,
          );
          transcript = result.text || '';
          transcriptionSource = 'server';
        } else {
          transcriptionSource = 'skipped';
        }
      } catch (err: any) {
        transcriptionError = err?.message || String(err);
        transcriptionSource = 'server';
        this.logger.warn(
          `Call recording transcription failed for ${input.conversationId}: ${transcriptionError}`,
        );
      }
    }

    let [note] = await this.db
      .select()
      .from(messages)
      .where(eq(messages.id, input.noteId))
      .limit(1);
    if (!note) return;
    if (note.deletedAt) {
      // Moved while transcribing (non-CRM recording attached to a new lead):
      // finish the note it became instead.
      const [moved] = await this.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, input.orgId),
            sql`${messages.metadata}->>'movedFromNoteId' = ${note.id}`,
            isNull(messages.deletedAt),
          ),
        )
        .limit(1);
      if (!moved) return;
      note = moved;
      const [movedActivity] = await this.db
        .select({ id: leadActivities.id })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, input.orgId),
            sql`${leadActivities.metadata}->>'noteId' = ${moved.id}`,
          ),
        )
        .limit(1);
      input = {
        ...input,
        conversationId: moved.conversationId,
        noteId: moved.id,
        silent: false,
        activityId: movedActivity?.id || null,
      };
    }

    const meta = {
      ...((note.metadata || {}) as Record<string, any>),
    };
    if (durationSeconds != null) {
      meta.durationSeconds = durationSeconds;
      meta.durationSource = 'audio_file';
    }
    if (transcript) {
      meta.transcript = transcript;
      meta.transcriptionSource = transcriptionSource;
      delete meta.transcriptionError;
    } else if (transcriptionError) {
      meta.transcriptionError = transcriptionError;
      meta.transcriptionSource = transcriptionSource || 'server';
    } else if (transcriptionSource) {
      meta.transcriptionSource = transcriptionSource;
    }

    let content = note.content;
    if (transcript) {
      if (/Transcript:\s*\n/i.test(content)) {
        content = content.replace(
          /Transcript:\s*\n[\s\S]*$/i,
          `Transcript:\n${transcript}`,
        );
      } else {
        content = `${content.trim()}\n\nTranscript:\n${transcript}`.trim();
      }
    }

    const [updated] = await this.db
      .update(messages)
      .set({ metadata: meta, content, updatedAt: new Date() })
      .where(eq(messages.id, note.id))
      .returning();
    if (updated && !input.silent) {
      this.realtimeGateway.emitConversationEvent(
        input.orgId,
        input.conversationId,
        'message_updated',
        {
          conversationId: input.conversationId,
          message: this.storage.hydrateMessageForClient(updated),
        },
      );
    }

    if (
      input.activityId &&
      (transcript || durationSeconds != null || transcriptionError)
    ) {
      try {
        const [activity] = await this.db
          .select()
          .from(leadActivities)
          .where(eq(leadActivities.id, input.activityId))
          .limit(1);
        if (activity) {
          const am = {
            ...((activity.metadata || {}) as Record<string, any>),
          };
          if (transcript) am.transcript = transcript;
          if (transcriptionError) am.transcriptionError = transcriptionError;
          if (durationSeconds != null) {
            am.durationSeconds = durationSeconds;
            am.durationSource = 'audio_file';
          }
          const description = [
            'Phone call',
            `recording: ${input.fileName}`,
            input.agentSummary ? `— ${input.agentSummary}` : null,
            transcript ? `(transcribed)` : null,
          ]
            .filter(Boolean)
            .join(' ');
          await this.db
            .update(leadActivities)
            .set({ metadata: am, description })
            .where(eq(leadActivities.id, input.activityId));
        }
      } catch (err: any) {
        this.logger.warn(
          `Failed to update lead activity after import STT: ${err?.message || err}`,
        );
      }
    }

    if (input.guideAi && (input.agentSummary || transcript)) {
      try {
        await this.resumeAi(
          input.orgId,
          input.userId,
          input.conversationId,
          {
            force: true,
            hint: [
              input.agentSummary
                ? `Agent call notes: ${input.agentSummary}`
                : null,
              transcript
                ? `Call transcript:\n${transcript.slice(0, 6000)}`
                : null,
            ]
              .filter(Boolean)
              .join('\n\n'),
          },
          input.scope,
        );
      } catch (err: any) {
        this.logger.warn(
          `guideAi after call import failed: ${err?.message || err}`,
        );
      }
    }

    // Transcript is saved now — refresh the summary so the call is in it.
    this.emitLeadContextChanged({
      organizationId: input.orgId,
      conversationId: input.conversationId,
      reason: 'call_recording',
    });
    // AI Agent call summary (server STT or the phone's own transcript): recent recordings only.
    if (updated && !input.silent && typeof meta.transcript === 'string' && meta.transcript.trim()) {
      void emitCallTranscribed(this.db, this.events, {
        organizationId: input.orgId,
        noteId: updated.id,
        conversationId: updated.conversationId,
        meta,
        fallbackUserId: input.userId,
        createdAt: updated.createdAt,
        recentOnly: true,
      }).catch(() => undefined);
    }
  }

  private async findCrmConversationByPhoneTail(
    orgId: string,
    phone: string | null | undefined,
  ): Promise<{ id: string; customerPhone: string } | null> {
    const last10 = phoneTail10(phone);
    if (!looksLikeMobileTail(last10)) return null;
    const rows = await this.db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
          sql`${conversations.customerPhone} NOT LIKE 'unmatched:%'`,
          sql`right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
    return rows[0] || null;
  }

  private async ensureUnmatchedCallVault(
    orgId: string,
    userId: string,
  ): Promise<string> {
    const vaultPhone = unmatchedCallVaultPhone(userId);
    const [existing] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          eq(conversations.customerPhone, vaultPhone),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (existing?.id) return existing.id;

    try {
      const [created] = await this.db
        .insert(conversations)
        .values({
          organizationId: orgId,
          customerPhone: vaultPhone,
          assignedUserId: userId,
          status: 'closed',
          unreadCount: 0,
          labels: ['unmatched-calls'],
          aiStatus: 'paused_by_human',
        })
        .returning({ id: conversations.id });
      if (created?.id) return created.id;
    } catch (err) {
      if (!isPgUniqueViolation(err)) throw err;
    }

    const [again] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          eq(conversations.customerPhone, vaultPhone),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (!again?.id) {
      throw new BadRequestException('Could not create unmatched-call vault');
    }
    return again.id;
  }

  /** Call recording to/from one of the org's own numbers (instance or teammate). */
  private async isTeamNumberRecording(
    orgId: string,
    userId: string,
    body: { fileName?: string; originalFileName?: string; phone?: string },
    extraPhones: Array<string | null | undefined> = [],
  ): Promise<boolean> {
    const filePhone = truthPhoneFromRecordingMeta({
      fileName: (body.fileName || '').trim(),
      originalFileName: (body.originalFileName || '').trim() || null,
      phone: body.phone,
    });
    const isTeam = await isAnyOrgInternalPhone(this.db, orgId, [
      body.phone,
      filePhone,
      ...extraPhones,
    ]);
    if (isTeam) {
      this.logger.log(
        `Skipping call recording on team number user=${userId} ` +
          `phone=${body.phone || filePhone || extraPhones.find(Boolean) || '?'}`,
      );
    }
    return isTeam;
  }

  /**
   * Store a recording that did not match a CRM lead. No Whisper — audio is
   * kept on a hidden per-agent vault so the agent can promote it later.
   * If the phone actually matches a live chat, this redirects to CRM import.
   */
  async importNonCrmCallRecording(
    orgId: string,
    userId: string,
    body: {
      fileName: string;
      mimeType: string;
      fileData: string;
      calledAt?: string;
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      callDirection?: string;
      sourceFingerprint?: string;
      phone?: string;
      originalFileName?: string;
      matchMethod?: string;
    },
    scope?: RequestScope,
    /** Store in the caller's non-CRM vault even if the number is a CRM chat. */
    opts?: { keepNonCrm?: boolean },
  ) {
    if (await this.isTeamNumberRecording(orgId, userId, body)) {
      return { skipped: true as const, reason: 'team_number' as const };
    }

    const fileName = (body.fileName || 'call-recording.m4a').trim();
    const mimeType = (body.mimeType || 'audio/mp4').trim() || 'audio/mp4';
    const originalFileName = (body.originalFileName || '').trim() || null;
    if (!body.fileData) {
      throw new BadRequestException('fileData is required');
    }

    const filePhone = truthPhoneFromRecordingMeta({
      fileName,
      originalFileName,
      phone: body.phone,
    });
    const matched = opts?.keepNonCrm
      ? null
      : await this.findCrmConversationByPhoneTail(orgId, filePhone || body.phone);
    if (matched) {
      return this.importCallRecording(
        orgId,
        userId,
        matched.id,
        {
          ...body,
          phone: body.phone || filePhone || undefined,
          matchMethod: body.matchMethod || 'non_crm_phone_redirect',
        },
        scope,
      );
    }

    // This user's phone does not sync calls to the CRM (call-sync.policy).
    if (!(await this.phoneCallEvents.isCallSyncEnabled(orgId, userId))) {
      return { skipped: true as const, reason: 'call_sync_off' as const };
    }

    const buffer = Buffer.from(body.fileData, 'base64');
    if (buffer.length > InboxService.MAX_UPLOAD_BYTES) {
      throw new BadRequestException('File exceeds 100 MB limit');
    }
    const contentHash = callAudioContentHash(buffer);
    const safeBase = fileName
      .replace(/[^\w.-]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^\.+/, '');
    const resolvedName = safeBase || `call_${Date.now()}.m4a`;
    const fingerprint =
      (body.sourceFingerprint || '').trim() ||
      `noncrm:${userId}:${contentHash}`;

    const existingEvent = await this.phoneCallEvents.findByFingerprint(
      orgId,
      userId,
      fingerprint,
    );
    if (existingEvent?.hasRecording) {
      if (existingEvent.noteId) {
        const [note] = await this.db
          .select()
          .from(messages)
          .where(
            and(
              eq(messages.id, existingEvent.noteId),
              eq(messages.organizationId, orgId),
              isNull(messages.deletedAt),
            ),
          )
          .limit(1);
        if (note) {
          const replace = shouldReplaceImportedAudio({
            storedBytes: storedAudioBytesFromMeta(note.metadata),
            incomingBytes: buffer.length,
            storedContentHash: storedContentHashFromMeta(note.metadata),
            incomingContentHash: contentHash,
          });
          if (replace) {
            const replaced = await this.replaceImportedCallMedia({
              orgId,
              userId,
              buffer,
              mimeType,
              resolvedName,
              conversationId: existingEvent.conversationId || note.conversationId,
              noteId: note.id,
              activity: null,
              body,
              isCrm: false,
              leadId: existingEvent.leadId,
            });
            if (replaced) return replaced;
          }
          return {
            note: this.storage.hydrateMessageForClient(note),
            transcript: null,
            transcriptionError: null,
            mediaUrl:
              note.metadata && typeof note.metadata === 'object'
                ? ((note.metadata as any).mediaUrl as string | null)
                : null,
            storageKey:
              note.metadata && typeof note.metadata === 'object'
                ? ((note.metadata as any).storageKey as string | null)
                : null,
            leadId: existingEvent.leadId,
            activity: null,
            transcriptionSource: 'skipped' as const,
            conversationId: existingEvent.conversationId || note.conversationId,
            redirectedFrom: null,
            alreadyImported: true,
            isCrm: existingEvent.isCrm,
          };
        }
      }
      const existingImport = await this.findExistingImportedCall(orgId, userId, {
        sourceFingerprint: fingerprint,
        originalFileName,
        contentHash,
      });
      if (existingImport) {
        return this.replayExistingCallImport(existingImport);
      }
      return {
        note: null,
        transcript: null,
        transcriptionError: null,
        mediaUrl: null,
        storageKey: null,
        leadId: existingEvent.leadId,
        activity: null,
        transcriptionSource: 'skipped' as const,
        conversationId: existingEvent.conversationId,
        redirectedFrom: null,
        alreadyImported: true,
        isCrm: existingEvent.isCrm,
      };
    }

    const vaultId = await this.ensureUnmatchedCallVault(orgId, userId);
    const timing = this.resolveCallTimingMeta(body);

    const storageKey = this.storage.buildObjectKey(
      'outbound',
      orgId,
      vaultId,
      this.storage.buildUniqueFileName(resolvedName, mimeType),
    );
    const upload = await this.storage.uploadBuffer(
      storageKey,
      buffer,
      mimeType,
    );

    const calledAtIso =
      this.parseClientDateTime(body.calledAt)?.toISOString() ||
      timing.endedAt ||
      timing.startedAt;

    const note = await this.addNote(
      orgId,
      userId,
      vaultId,
      '📞 Unmatched call recording',
      // System write into the hidden store; agents have no access to it.
      undefined,
      {
        mediaUrl: upload.publicUrl,
        storageKey: upload.key,
        mediaType: 'audio',
        fileName: resolvedName,
        isCallRecording: true,
        skipAiBridge: true,
        silent: true,
        transcriptionSource: 'pending',
        contentHash,
        audioBytes: buffer.length,
        ...(calledAtIso ? { calledAt: calledAtIso } : {}),
        ...timing,
      },
    );

    // The owner reviews non-CRM calls with their transcript (Calls page).
    void this.finishImportedCallRecording({
      orgId,
      userId,
      conversationId: vaultId,
      buffer,
      fileName: resolvedName,
      mimeType,
      noteId: note.id,
      activityId: null,
      shouldTranscribe: true,
      guideAi: false,
      silent: true,
    }).catch((err: any) =>
      this.logger.warn(
        `background non-CRM call extras failed for ${vaultId}: ${err?.message || err}`,
      ),
    );

    try {
      this.phoneCallEvents.enqueue({
        organizationId: orgId,
        userId,
        sourceFingerprint: fingerprint,
        phone: body.phone || filePhone || null,
        direction: body.callDirection,
        isCrm: false,
        conversationId: vaultId,
        calledAt: body.calledAt || timing.endedAt || timing.startedAt,
        startedAt: timing.startedAt,
        endedAt: timing.endedAt,
        durationSeconds: timing.durationSeconds,
        fileName: resolvedName,
        hasRecording: true,
        noteId: note?.id || null,
        fileFingerprint: contentHash,
        matchMethod: body.matchMethod || 'unmatched',
      });
    } catch (err: any) {
      this.logger.warn(
        `phone-call-event enqueue after non-crm import failed: ${err?.message || err}`,
      );
    }

    return {
      note: this.storage.hydrateMessageForClient(note),
      transcript: null,
      transcriptionError: null,
      mediaUrl: upload.publicUrl,
      storageKey: upload.key,
      leadId: null,
      activity: null,
      transcriptionSource: 'skipped' as const,
      conversationId: vaultId,
      redirectedFrom: null,
      alreadyImported: false,
      isCrm: false,
    };
  }

  /**
   * A lead now exists for a number the agents called before it was in the
   * CRM: move the stored non-CRM recordings into the lead's chat as normal
   * call recordings (with their transcript and a lead activity), and mark the
   * number's calls as CRM. Safe to run more than once.
   */
  /** A call the requester may turn into a lead: own calls for agents. */
  async callEventForLeadCreation(
    orgId: string,
    eventId: string,
    scope: { userId: string; role: string },
  ): Promise<{ phoneDigits: string }> {
    const [row] = await this.db
      .select({ userId: agentPhoneCallEvents.userId, phone: agentPhoneCallEvents.phone })
      .from(agentPhoneCallEvents)
      .where(
        and(
          eq(agentPhoneCallEvents.id, eventId),
          eq(agentPhoneCallEvents.organizationId, orgId),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Call not found');
    if (isAgent(scope.role) && row.userId !== scope.userId) {
      throw new ForbiddenException('You can only create leads from your own calls');
    }
    const phoneDigits = digitsOnly(row.phone);
    if (phoneTail10(phoneDigits).length < 8) {
      throw new BadRequestException('This call has no usable phone number');
    }
    return { phoneDigits };
  }

  async attachNonCrmCallsToLead(
    orgId: string,
    leadId: string,
  ): Promise<{ moved: number; linked: number }> {
    const [lead] = await this.db
      .select({
        id: leads.id,
        conversationId: leads.conversationId,
        phone: leads.phone,
      })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, orgId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    const tail = phoneTail10(lead?.phone);
    if (!lead?.conversationId || tail.length < 8) return { moved: 0, linked: 0 };
    const e = agentPhoneCallEvents;
    const phoneMatch = sql`right(regexp_replace(coalesce(${e.phone}, ''), '[^0-9]', '', 'g'), 10) = ${tail}`;

    const stored = await this.db
      .select({ note: messages, userId: e.userId, phone: e.phone })
      .from(e)
      .innerJoin(messages, eq(messages.id, e.noteId))
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(e.organizationId, orgId),
          eq(e.isCrm, false),
          phoneMatch,
          isNull(messages.deletedAt),
          sql`${conversations.customerPhone} LIKE ${UNMATCHED_CALL_VAULT_PREFIX + '%'}`,
        ),
      );
    const seen = new Set<string>();
    let moved = 0;
    for (const { note, userId, phone } of stored) {
      if (seen.has(note.id)) continue;
      seen.add(note.id);
      const meta = { ...((note.metadata || {}) as Record<string, any>) };
      const transcript =
        typeof meta.transcript === 'string' && meta.transcript.trim()
          ? meta.transcript.trim()
          : null;
      const displayPhone = phone ? `+${digitsOnly(phone)}` : lead.phone;
      const content = [
        '📞 Call recording',
        `Notes: Auto-imported call recording for ${displayPhone}`,
        transcript ? `Transcript:\n${transcript}` : null,
      ]
        .filter(Boolean)
        .join('\n\n');
      const fileName =
        typeof meta.fileName === 'string' ? meta.fileName : 'call-recording.m4a';
      const timing = this.resolveCallTimingMeta({
        startedAt: meta.startedAt,
        endedAt: meta.endedAt,
        durationSeconds: meta.durationSeconds,
        calledAt: meta.calledAt,
      });
      // Retire the stored copy first so a concurrent run cannot move it twice.
      const retired = await this.db
        .update(messages)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(and(eq(messages.id, note.id), isNull(messages.deletedAt)))
        .returning({ id: messages.id });
      if (retired.length === 0) continue;
      const newNote = await this.addNote(orgId, userId, lead.conversationId, content, undefined, {
        mediaUrl: meta.mediaUrl ?? null,
        storageKey: meta.storageKey ?? null,
        mediaType: meta.mediaType || 'audio',
        fileName,
        isCallRecording: true,
        skipAiBridge: true,
        transcript,
        transcriptionSource: meta.transcriptionSource ?? null,
        transcriptionError: meta.transcriptionError ?? null,
        durationSource: meta.durationSource ?? null,
        contentHash: meta.contentHash ?? null,
        audioBytes: meta.audioBytes ?? null,
        movedFromNoteId: note.id,
        ...timing,
      });
      const [activity] = await this.db
        .insert(leadActivities)
        .values({
          organizationId: orgId,
          leadId: lead.id,
          type: 'call',
          description: ['Phone call', `recording: ${fileName}`, transcript ? '(transcribed)' : null]
            .filter(Boolean)
            .join(' '),
          metadata: {
            fileName,
            mediaUrl: meta.mediaUrl ?? null,
            storageKey: meta.storageKey ?? null,
            mediaType: meta.mediaType || 'audio',
            conversationId: lead.conversationId,
            noteId: newNote.id,
            ...(transcript ? { transcript } : {}),
            ...timing,
          },
          performedById: userId,
        })
        .returning({ id: leadActivities.id });
      await this.db
        .update(e)
        .set({
          noteId: newNote.id,
          activityId: activity?.id ?? null,
          isCrm: true,
          leadId: lead.id,
          conversationId: lead.conversationId,
          matchMethod: 'lead_created_later',
          updatedAt: new Date(),
        })
        .where(and(eq(e.organizationId, orgId), eq(e.noteId, note.id)));
      moved += 1;
    }

    // Calls of this number without a stored recording become CRM calls too.
    const linked = await this.db
      .update(e)
      .set({
        isCrm: true,
        leadId: lead.id,
        conversationId: lead.conversationId,
        matchMethod: sql`coalesce(${e.matchMethod}, 'lead_created_later')`,
        updatedAt: new Date(),
      })
      .where(and(eq(e.organizationId, orgId), eq(e.isCrm, false), phoneMatch))
      .returning({ id: e.id });
    if (moved > 0 || linked.length > 0) {
      this.logger.log(
        `Lead ${lead.id}: attached ${moved} stored call recording(s), linked ${linked.length} call(s)`,
      );
    }
    return { moved, linked: linked.length };
  }

  async promoteNonCrmCallRecording(
    orgId: string,
    userId: string,
    body: { sourceFingerprint: string; name?: string; phone?: string },
    scope?: RequestScope,
  ) {
    const fingerprint = (body.sourceFingerprint || '').trim();
    if (!fingerprint) {
      throw new BadRequestException('sourceFingerprint is required');
    }

    const event = await this.phoneCallEvents.findByFingerprint(
      orgId,
      userId,
      fingerprint,
    );
    if (!event) {
      throw new NotFoundException('Unmatched call recording not found');
    }

    const phone = (body.phone || event.phone || '').trim();
    const matched = await this.findCrmConversationByPhoneTail(orgId, phone);
    if (!matched) {
      throw new NotFoundException(
        'No matching Leadhood chat for this phone — create the lead first',
      );
    }
    if (!event.noteId) {
      throw new NotFoundException('Recording note not found');
    }

    const moved = await this.reassignCallRecordingNote(
      orgId,
      userId,
      event.noteId,
      { conversationId: matched.id },
      scope,
    );

    try {
      await this.phoneCallEvents.upsert({
        organizationId: orgId,
        userId,
        sourceFingerprint: fingerprint,
        phone,
        direction: event.direction,
        isCrm: true,
        leadId: event.leadId,
        conversationId: matched.id,
        calledAt: event.calledAt,
        startedAt: event.startedAt,
        endedAt: event.endedAt,
        durationSeconds: event.durationSeconds,
        fileName: event.fileName,
        hasRecording: true,
        activityId: event.activityId,
        noteId: (moved as any)?.note?.id || event.noteId,
        matchMethod: 'promote_phone_tail',
      });
    } catch (err: any) {
      this.logger.warn(
        `phone-call-event upsert after promote failed: ${err?.message || err}`,
      );
    }

    return {
      ...moved,
      conversationId: matched.id,
      isCrm: true,
    };
  }

  /** Call recording or personal internal audio note (never sent to the customer). */
  private isInternalRecordingNote(note: {
    isInternal?: boolean | null;
    content?: string | null;
    metadata?: unknown;
  }): boolean {
    if (!note.isInternal) return false;
    const meta =
      note.metadata && typeof note.metadata === 'object'
        ? (note.metadata as Record<string, any>)
        : {};
    if (meta.isCallRecording === true) return true;
    const mediaType = String(meta.mediaType || '').toLowerCase();
    if (mediaType === 'audio' || mediaType === 'voice' || mediaType === 'ptt') {
      return true;
    }
    const content = String(note.content || '').toLowerCase();
    if (
      content.includes('call recording') ||
      content.includes('📞') ||
      content.includes('🎤')
    ) {
      return true;
    }
    const probe =
      `${meta.mediaUrl || ''} ${meta.storageKey || ''} ${meta.fileName || ''}`.toLowerCase();
    return (
      probe.includes('.m4a') ||
      probe.includes('.mp3') ||
      probe.includes('.wav') ||
      probe.includes('.ogg') ||
      probe.includes('.aac') ||
      probe.includes('.amr') ||
      probe.includes('audio/')
    );
  }

  /**
   * Soft-delete a call-recording / personal audio internal note and remove the
   * linked lead activity (so it no longer appears in chat / Calls feed).
   */
  async deleteCallRecordingNote(
    orgId: string,
    userId: string,
    noteId: string,
    scope?: RequestScope,
  ) {
    const [note] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, noteId),
          eq(messages.organizationId, orgId),
          eq(messages.isInternal, true),
          isNull(messages.deletedAt),
        ),
      )
      .limit(1);
    if (!note) {
      throw new NotFoundException('Call recording note not found');
    }

    const meta =
      note.metadata && typeof note.metadata === 'object' ? note.metadata : {};
    if (!this.isInternalRecordingNote(note)) {
      throw new BadRequestException('Message is not a call recording');
    }

    await this.assertConversationAccess(orgId, note.conversationId, scope);
    if (scope && isAgent(scope.role)) {
      throw new ForbiddenException(
        'Sales agents cannot delete call recordings or internal audio notes',
      );
    }

    const [updated] = await this.db
      .update(messages)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(messages.id, noteId))
      .returning();

    const mediaUrl = typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
    const storageKey =
      typeof meta.storageKey === 'string' ? meta.storageKey : null;

    if (mediaUrl || storageKey) {
      const activityConds = [
        eq(leadActivities.organizationId, orgId),
        eq(leadActivities.type, 'call'),
      ];
      if (mediaUrl) {
        activityConds.push(
          sql`${leadActivities.metadata}->>'mediaUrl' = ${mediaUrl}`,
        );
      } else if (storageKey) {
        activityConds.push(
          sql`${leadActivities.metadata}->>'storageKey' = ${storageKey}`,
        );
      }
      await this.db.delete(leadActivities).where(and(...activityConds));
    }

    this.realtimeGateway.emitConversationEvent(
      orgId,
      note.conversationId,
      'message_updated',
      {
        conversationId: note.conversationId,
        message: this.storage.hydrateMessageForClient(updated),
        deleted: true,
      },
    );

    return { ok: true, noteId, conversationId: note.conversationId };
  }

  /**
   * Remove a Calls-feed / lead-timeline recording. Deletes the matching
   * internal chat note when one exists.
   */
  async deleteCallRecordingByActivity(
    orgId: string,
    userId: string,
    activityId: string,
    scope?: RequestScope,
  ) {
    const [activity] = await this.db
      .select()
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.id, activityId),
          eq(leadActivities.organizationId, orgId),
          eq(leadActivities.type, 'call'),
        ),
      )
      .limit(1);
    if (!activity) {
      throw new NotFoundException('Call recording not found');
    }

    if (scope && isAgent(scope.role)) {
      throw new ForbiddenException(
        'Sales agents cannot delete call recordings or internal audio notes',
      );
    }

    const meta =
      activity.metadata && typeof activity.metadata === 'object'
        ? activity.metadata
        : {};
    const mediaUrl = typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
    const storageKey =
      typeof meta.storageKey === 'string' ? meta.storageKey : null;
    const conversationId =
      typeof meta.conversationId === 'string' ? meta.conversationId : null;

    if (conversationId) {
      await this.assertConversationAccess(orgId, conversationId, scope);
    }

    let noteId: string | null = null;
    if (storageKey || mediaUrl) {
      const matchConds = [
        eq(messages.organizationId, orgId),
        eq(messages.isInternal, true),
        isNull(messages.deletedAt),
      ];
      if (storageKey) {
        matchConds.push(
          sql`${messages.metadata}->>'storageKey' = ${storageKey}`,
        );
      } else if (mediaUrl) {
        matchConds.push(sql`${messages.metadata}->>'mediaUrl' = ${mediaUrl}`);
      }
      if (conversationId) {
        matchConds.push(eq(messages.conversationId, conversationId));
      }
      const [note] = await this.db
        .select({ id: messages.id })
        .from(messages)
        .where(and(...matchConds))
        .limit(1);
      noteId = note?.id ?? null;
    }

    if (noteId) {
      return this.deleteCallRecordingNote(orgId, userId, noteId, scope);
    }

    await this.db
      .delete(leadActivities)
      .where(eq(leadActivities.id, activityId));
    return { ok: true, activityId, conversationId };
  }

  /**
   * Move an attached call recording to another conversation/lead without
   * re-uploading the audio bytes.
   */
  private async isOwnCallVault(
    orgId: string,
    conversationId: string,
    userId: string,
  ): Promise<boolean> {
    const [row] = await this.db
      .select({ customerPhone: conversations.customerPhone })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);
    return row?.customerPhone === unmatchedCallVaultPhone(userId);
  }

  /** The number turned out to be a lead: move the stored copy into its chat. */
  private async moveVaultCallToCrm(
    orgId: string,
    userId: string,
    opts: {
      noteId: string;
      conversationId: string;
      sourceFingerprint?: string;
      scope?: RequestScope;
    },
  ) {
    const moved = await this.reassignCallRecordingNote(
      orgId,
      userId,
      opts.noteId,
      { conversationId: opts.conversationId },
      opts.scope,
    );
    const fingerprint = (opts.sourceFingerprint || '').trim();
    const event = fingerprint
      ? await this.phoneCallEvents.findByFingerprint(orgId, userId, fingerprint)
      : null;
    if (event) {
      try {
        await this.phoneCallEvents.upsert({
          organizationId: orgId,
          userId,
          sourceFingerprint: fingerprint,
          phone: event.phone,
          direction: event.direction,
          isCrm: true,
          leadId: event.leadId,
          conversationId: opts.conversationId,
          calledAt: event.calledAt,
          startedAt: event.startedAt,
          endedAt: event.endedAt,
          durationSeconds: event.durationSeconds,
          fileName: event.fileName,
          hasRecording: true,
          activityId: event.activityId,
          noteId: (moved as any)?.note?.id || opts.noteId,
          matchMethod: 'promote_phone_tail',
        });
      } catch (err: any) {
        this.logger.warn(
          `vault→CRM event upsert failed: ${err?.message || err}`,
        );
      }
    }
    return { ...moved, conversationId: opts.conversationId, isCrm: true };
  }

  async reassignCallRecordingNote(
    orgId: string,
    userId: string,
    noteId: string,
    body: { conversationId: string; leadId?: string },
    scope?: RequestScope,
  ) {
    const targetConversationId = (body.conversationId || '').trim();
    if (!targetConversationId) {
      throw new BadRequestException('conversationId is required');
    }

    const [note] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, noteId),
          eq(messages.organizationId, orgId),
          eq(messages.isInternal, true),
          isNull(messages.deletedAt),
        ),
      )
      .limit(1);
    if (!note) {
      throw new NotFoundException('Call recording note not found');
    }

    const meta =
      note.metadata && typeof note.metadata === 'object'
        ? ({ ...note.metadata } as Record<string, any>)
        : ({} as Record<string, any>);
    if (meta.isCallRecording !== true) {
      throw new BadRequestException('Message is not a call recording');
    }

    await this.assertConversationAccess(orgId, note.conversationId, scope, {
      ownVaultOf: userId,
    });
    await this.assertConversationAccess(orgId, targetConversationId, scope);

    if (note.conversationId === targetConversationId && !body.leadId) {
      return {
        note: this.storage.hydrateMessageForClient(note),
        moved: false,
      };
    }

    const mediaUrl = typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
    const storageKey =
      typeof meta.storageKey === 'string' ? meta.storageKey : null;
    const fileName =
      typeof meta.fileName === 'string' ? meta.fileName : 'call-recording.m4a';

    // Soft-delete from the wrong chat first.
    await this.db
      .update(messages)
      .set({ deletedAt: new Date(), updatedAt: new Date() })
      .where(eq(messages.id, noteId));

    if (mediaUrl || storageKey) {
      const activityConds = [
        eq(leadActivities.organizationId, orgId),
        eq(leadActivities.type, 'call'),
      ];
      if (mediaUrl) {
        activityConds.push(
          sql`${leadActivities.metadata}->>'mediaUrl' = ${mediaUrl}`,
        );
      } else if (storageKey) {
        activityConds.push(
          sql`${leadActivities.metadata}->>'storageKey' = ${storageKey}`,
        );
      }
      await this.db.delete(leadActivities).where(and(...activityConds));
    }

    this.realtimeGateway.emitConversationEvent(
      orgId,
      note.conversationId,
      'message_updated',
      {
        conversationId: note.conversationId,
        deleted: true,
        noteId,
      },
    );

    const newNote = await this.addNote(
      orgId,
      userId,
      targetConversationId,
      note.content,
      scope,
      {
        mediaUrl,
        storageKey,
        mediaType: meta.mediaType || 'audio',
        fileName,
        isCallRecording: true,
        ...this.resolveCallTimingMeta({
          startedAt: meta.startedAt,
          endedAt: meta.endedAt,
          durationSeconds: meta.durationSeconds,
          calledAt: meta.calledAt,
        }),
      },
    );

    let leadId = body.leadId?.trim() || null;
    if (!leadId) {
      const [linked] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.conversationId, targetConversationId),
            eq(leads.isOpen, true),
            eq(leads.organizationId, orgId),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      leadId = linked?.id || null;
    }

    let activity: any = null;
    if (leadId) {
      const [row] = await this.db
        .insert(leadActivities)
        .values({
          organizationId: orgId,
          leadId,
          type: 'call',
          description: `Phone call recording: ${fileName} (reassigned)`,
          metadata: {
            fileName,
            mediaUrl,
            storageKey,
            mediaType: meta.mediaType || 'audio',
            conversationId: targetConversationId,
            noteId: newNote.id,
            reassignedFromNoteId: noteId,
            ...this.resolveCallTimingMeta({
              startedAt: meta.startedAt,
              endedAt: meta.endedAt,
              durationSeconds: meta.durationSeconds,
              calledAt: meta.calledAt,
            }),
          },
          performedById: userId,
        })
        .returning();
      activity = row;
      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id: leadId,
      });
    }

    return {
      note: this.storage.hydrateMessageForClient(newNote),
      leadId,
      activity,
      moved: true,
      fromConversationId: note.conversationId,
      toConversationId: targetConversationId,
    };
  }

  /** List call-recording notes (manage UI + MCP). */
  async listMyCallRecordings(
    orgId: string,
    userId: string,
    opts: {
      limit?: number;
      offset?: number;
      search?: string;
      from?: string;
      to?: string;
      /** true = linked CRM lead, false = chat without active lead */
      crmLead?: boolean;
      /** incoming | outgoing | unknown */
      direction?: string;
      /**
       * true = only recordings this user attached.
       * false = org-wide (owner/admin/manager). Agents always mine-only.
       */
      mineOnly?: boolean;
      /** Filter by uploader user id (org-wide views). */
      attachedByUserId?: string;
    } = {},
    scope?: RequestScope,
  ) {
    const limit = Math.max(1, Math.min(opts.limit || 50, 100));
    const offset = Math.max(0, opts.offset || 0);
    const agentScoped = !!(scope && isAgent(scope.role));
    // Agents always see their own attachments. Owners/managers default to org-wide.
    const mineOnly = agentScoped || opts.mineOnly === true;

    // Prefer actual call time over note upload time (mass backlog uploads).
    // Naive ISO (no Z/offset) = the org's wall clock — same as parseClientDateTime.
    // Treating them as UTC made evening calls land on the next calendar day and date
    // filters return 0. Inline literal: the expressions are reused across clauses.
    const orgTz = sqlTzLiteral(await loadOrgTimezone(this.db, orgId));
    const callOccurredAt = sql`COALESCE(
      CASE
        WHEN NULLIF(${messages.metadata}->>'calledAt', '') IS NULL THEN NULL
        WHEN ${messages.metadata}->>'calledAt' ~ '^[0-9]{4}-' THEN CASE
          WHEN ${messages.metadata}->>'calledAt' ~ '([zZ]|[+-][0-9]{2}:?[0-9]{2})$'
            THEN (${messages.metadata}->>'calledAt')::timestamptz
          ELSE (${messages.metadata}->>'calledAt')::timestamp AT TIME ZONE ${orgTz}
        END
        ELSE NULL
      END,
      CASE
        WHEN NULLIF(${messages.metadata}->>'endedAt', '') IS NULL THEN NULL
        WHEN ${messages.metadata}->>'endedAt' ~ '^[0-9]{4}-' THEN CASE
          WHEN ${messages.metadata}->>'endedAt' ~ '([zZ]|[+-][0-9]{2}:?[0-9]{2})$'
            THEN (${messages.metadata}->>'endedAt')::timestamptz
          ELSE (${messages.metadata}->>'endedAt')::timestamp AT TIME ZONE ${orgTz}
        END
        ELSE NULL
      END,
      CASE
        WHEN NULLIF(${messages.metadata}->>'startedAt', '') IS NULL THEN NULL
        WHEN ${messages.metadata}->>'startedAt' ~ '^[0-9]{4}-' THEN CASE
          WHEN ${messages.metadata}->>'startedAt' ~ '([zZ]|[+-][0-9]{2}:?[0-9]{2})$'
            THEN (${messages.metadata}->>'startedAt')::timestamptz
          ELSE (${messages.metadata}->>'startedAt')::timestamp AT TIME ZONE ${orgTz}
        END
        ELSE NULL
      END,
      ${messages.createdAt}
    )`;
    const callOccurredIstDate = sql`(${callOccurredAt} AT TIME ZONE ${orgTz})::date`;

    const conditions = [
      eq(messages.organizationId, orgId),
      eq(messages.isInternal, true),
      isNull(messages.deletedAt),
      isNull(conversations.deletedAt),
      sql`(${messages.metadata}->>'isCallRecording') = 'true'`,
    ];

    if (mineOnly) {
      conditions.push(sql`(${messages.metadata}->>'sentBy') = ${userId}`);
    } else if (opts.attachedByUserId?.trim()) {
      conditions.push(
        sql`(${messages.metadata}->>'sentBy') = ${opts.attachedByUserId.trim()}`,
      );
    }

    if (agentScoped) {
      conditions.push(eq(conversations.assignedUserId, userId));
    }
    if (!canReviewNonCrmRecordings(scope?.role)) {
      conditions.push(
        sql`${conversations.customerPhone} NOT LIKE ${UNMATCHED_CALL_VAULT_PREFIX + '%'}`,
      );
    }

    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    if (opts.from) {
      const fromRaw = opts.from.trim();
      if (dateOnly.test(fromRaw)) {
        conditions.push(sql`${callOccurredIstDate} >= ${fromRaw}::date`);
      } else {
        const fromDate = new Date(fromRaw);
        if (!Number.isNaN(fromDate.getTime())) {
          conditions.push(
            sql`${callOccurredAt} >= ${fromDate.toISOString()}::timestamptz`,
          );
        }
      }
    }
    if (opts.to) {
      const toRaw = opts.to.trim();
      if (dateOnly.test(toRaw)) {
        conditions.push(sql`${callOccurredIstDate} <= ${toRaw}::date`);
      } else {
        const toDate = new Date(toRaw);
        if (!Number.isNaN(toDate.getTime())) {
          conditions.push(
            sql`${callOccurredAt} <= ${toDate.toISOString()}::timestamptz`,
          );
        }
      }
    }

    const direction = String(opts.direction || '')
      .trim()
      .toLowerCase();
    if (
      direction === 'incoming' ||
      direction === 'outgoing' ||
      direction === 'unknown'
    ) {
      conditions.push(
        sql`lower(coalesce(nullif(${messages.metadata}->>'callDirection', ''), 'unknown')) = ${direction}`,
      );
    }

    if (opts.crmLead === true) {
      conditions.push(isNotNull(conversations.activeLeadId));
      conditions.push(isNotNull(leads.id));
    } else if (opts.crmLead === false) {
      conditions.push(sql`${leads.id} IS NULL`);
    }

    if (opts.search?.trim()) {
      const q = `%${opts.search.trim().toLowerCase()}%`;
      const digits = opts.search.replace(/\D/g, '');
      const phoneTail =
        digits.length >= 4 ? `%${digits.slice(-Math.min(10, digits.length))}` : null;
      conditions.push(
        phoneTail
          ? sql`(
              lower(coalesce(${customers.name}, '')) LIKE ${q}
              OR lower(coalesce(${leads.name}, '')) LIKE ${q}
              OR lower(coalesce(${conversations.customerPhone}, '')) LIKE ${q}
              OR lower(coalesce(${leads.phone}, '')) LIKE ${q}
              OR lower(coalesce(${messages.metadata}->>'fileName', '')) LIKE ${q}
              OR right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) LIKE ${phoneTail}
              OR right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) LIKE ${phoneTail}
            )`
          : sql`(
              lower(coalesce(${customers.name}, '')) LIKE ${q}
              OR lower(coalesce(${leads.name}, '')) LIKE ${q}
              OR lower(coalesce(${conversations.customerPhone}, '')) LIKE ${q}
              OR lower(coalesce(${leads.phone}, '')) LIKE ${q}
              OR lower(coalesce(${messages.metadata}->>'fileName', '')) LIKE ${q}
            )`,
      );
    }

    const rows = await this.db
      .select({
        id: messages.id,
        organizationId: messages.organizationId,
        conversationId: messages.conversationId,
        senderType: messages.senderType,
        content: messages.content,
        isInternal: messages.isInternal,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
        updatedAt: messages.updatedAt,
        deletedAt: messages.deletedAt,
        customerPhone: conversations.customerPhone,
        customerName: customers.name,
        leadId: leads.id,
        leadPhone: leads.phone,
        leadName: leads.name,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(and(...conditions))
      .orderBy(sql`${callOccurredAt} DESC`)
      .limit(limit + 1)
      .offset(offset);

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const [countRow] = await this.db
      .select({ total: sql<number>`count(*)::int` })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(and(...conditions));

    return {
      items: page.map((row) => {
        const meta = (row.metadata || {}) as Record<string, unknown>;
        const calledAt =
          (typeof meta.calledAt === 'string' && meta.calledAt) ||
          (typeof meta.endedAt === 'string' && meta.endedAt) ||
          (typeof meta.startedAt === 'string' && meta.startedAt) ||
          row.createdAt?.toISOString?.() ||
          null;
        const callDirection = String(meta.callDirection || 'unknown')
          .trim()
          .toLowerCase();
        const storageKey =
          typeof meta.storageKey === 'string' ? meta.storageKey : null;
        const mediaUrl =
          typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
        return {
          ...this.storage.hydrateMessageForClient(row),
          customerName: row.customerName || row.leadName,
          customerPhone: row.leadPhone || row.customerPhone,
          leadId: row.leadId ?? null,
          leadPhone: row.leadPhone,
          isCrmLead: !!row.leadId,
          calledAt,
          callDirection:
            callDirection === 'incoming' || callDirection === 'outgoing'
              ? callDirection
              : 'unknown',
          storageKey,
          mediaUrl,
          fileName:
            typeof meta.fileName === 'string' ? meta.fileName : null,
          attachedByUserId:
            typeof meta.sentBy === 'string' ? meta.sentBy : null,
          noteId: row.id,
          transcript:
            typeof meta.transcript === 'string' && meta.transcript.trim()
              ? meta.transcript.trim()
              : null,
        };
      }),
      limit,
      offset,
      hasMore,
      total: Number(countRow?.total) || 0,
      scope: mineOnly ? 'mine' : 'org',
    };
  }

  /**
   * Load one call-recording note for MCP / analysis clients.
   * Returns storage refs; caller may attach signed download + audio bytes.
   */
  async getCallRecordingNote(
    orgId: string,
    noteId: string,
    scope?: RequestScope,
  ) {
    const [row] = await this.db
      .select({
        id: messages.id,
        organizationId: messages.organizationId,
        conversationId: messages.conversationId,
        content: messages.content,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
        customerPhone: conversations.customerPhone,
        assignedUserId: conversations.assignedUserId,
        customerName: customers.name,
        leadId: leads.id,
        leadPhone: leads.phone,
        leadName: leads.name,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(
        and(
          eq(messages.id, noteId),
          eq(messages.organizationId, orgId),
          eq(messages.isInternal, true),
          isNull(messages.deletedAt),
          sql`(${messages.metadata}->>'isCallRecording') = 'true'`,
        ),
      )
      .limit(1);

    // A stored non-CRM recording does not exist for anyone but the owner.
    if (
      !row ||
      (isUnmatchedCallVaultPhone(row.customerPhone) &&
        !canReviewNonCrmRecordings(scope?.role))
    ) {
      throw new NotFoundException('Call recording not found');
    }

    if (scope && isAgent(scope.role)) {
      if (row.assignedUserId !== scope.userId) {
        throw new ForbiddenException('You do not have access to this recording');
      }
    }

    const meta = (row.metadata || {}) as Record<string, unknown>;
    const storageKey =
      typeof meta.storageKey === 'string' ? meta.storageKey : null;
    const mediaUrl =
      typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null;
    const fileName =
      typeof meta.fileName === 'string' ? meta.fileName : null;
    const mimeType =
      typeof meta.mimeType === 'string'
        ? meta.mimeType
        : typeof meta.mediaType === 'string'
          ? meta.mediaType
          : null;
    const transcript =
      typeof meta.transcript === 'string' && meta.transcript.trim()
        ? meta.transcript.trim()
        : null;

    return {
      noteId: row.id,
      conversationId: row.conversationId,
      leadId: row.leadId ?? null,
      customerName: row.customerName || row.leadName,
      customerPhone: row.leadPhone || row.customerPhone,
      fileName,
      mimeType,
      storageKey,
      mediaUrl,
      calledAt:
        (typeof meta.calledAt === 'string' && meta.calledAt) ||
        (typeof meta.endedAt === 'string' && meta.endedAt) ||
        (typeof meta.startedAt === 'string' && meta.startedAt) ||
        row.createdAt?.toISOString?.() ||
        null,
      callDirection: String(meta.callDirection || 'unknown')
        .trim()
        .toLowerCase(),
      attachedByUserId:
        typeof meta.sentBy === 'string' ? meta.sentBy : null,
      content: row.content,
      transcript,
    };
  }

  /**
   * Find call-recording notes whose truth phone (OEM originalFileName preferred
   * over forged `call_<chatPhone>_…`) does not match the chat, and reassign
   * them to the correct conversation (or soft-delete if none).
   */
  async repairMismatchedCallRecordings(
    orgId: string,
    userId: string,
    opts: {
      dryRun?: boolean;
      limit?: number;
      /** Limit scan to chats whose customer phone ends with these digits */
      phone?: string;
    } = {},
    scope?: RequestScope,
  ) {
    const limit = Math.max(1, Math.min(opts.limit || 100, 500));
    const dryRun = opts.dryRun !== false; // default dry-run for safety
    const filterTail = opts.phone ? phoneTail10(opts.phone) : '';
    const agentScoped = !!(scope && isAgent(scope.role));

    const rows = await this.db
      .select({
        id: messages.id,
        conversationId: messages.conversationId,
        metadata: messages.metadata,
        customerPhone: conversations.customerPhone,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          ...[
            eq(messages.organizationId, orgId),
            eq(messages.isInternal, true),
            isNull(messages.deletedAt),
            isNull(conversations.deletedAt),
            sql`(${messages.metadata}->>'isCallRecording') = 'true'`,
            agentScoped
              ? sql`(${messages.metadata}->>'sentBy') = ${userId}`
              : null,
            filterTail
              ? sql`right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) = ${filterTail}`
              : null,
          ].filter((c): c is NonNullable<typeof c> => c != null),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(limit * 5); // scan extra; filter in memory

    const results: Array<{
      noteId: string;
      fileName: string | null;
      originalFileName: string | null;
      filePhone: string | null;
      fromConversationId: string;
      fromPhone: string | null;
      toConversationId: string | null;
      action:
        | 'reassigned'
        | 'deleted'
        | 'ok'
        | 'would_reassign'
        | 'would_delete';
    }> = [];

    for (const row of rows) {
      if (results.length >= limit) break;
      const meta =
        row.metadata && typeof row.metadata === 'object'
          ? (row.metadata as Record<string, unknown>)
          : {};
      const fileName =
        typeof meta.fileName === 'string' ? meta.fileName : null;
      const originalFileName =
        typeof meta.originalFileName === 'string'
          ? meta.originalFileName
          : null;
      const metaPhone =
        typeof meta.phone === 'string' ? meta.phone : null;
      const filePhone = truthPhoneFromRecordingMeta({
        fileName,
        originalFileName,
        phone: metaPhone,
      });
      if (!filePhone) continue;
      if (phonesMatch(filePhone, row.customerPhone)) continue;

      const last10 = phoneTail10(filePhone);
      const [correct] = await this.db
        .select({ id: conversations.id })
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, orgId),
            isNull(conversations.deletedAt),
            sql`right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
          ),
        )
        .orderBy(desc(conversations.updatedAt))
        .limit(1);

      if (correct?.id && correct.id !== row.conversationId) {
        if (!dryRun) {
          await this.reassignCallRecordingNote(
            orgId,
            userId,
            row.id,
            { conversationId: correct.id },
            scope,
          );
        }
        results.push({
          noteId: row.id,
          fileName,
          originalFileName,
          filePhone,
          fromConversationId: row.conversationId,
          fromPhone: row.customerPhone,
          toConversationId: correct.id,
          action: dryRun ? 'would_reassign' : 'reassigned',
        });
      } else if (!correct?.id) {
        // Agents can move a mismatch; they cannot delete a recording.
        if (agentScoped) continue;
        if (!dryRun) {
          await this.deleteCallRecordingNote(orgId, userId, row.id, scope);
        }
        results.push({
          noteId: row.id,
          fileName,
          originalFileName,
          filePhone,
          fromConversationId: row.conversationId,
          fromPhone: row.customerPhone,
          toConversationId: null,
          action: dryRun ? 'would_delete' : 'deleted',
        });
      }
    }

    return {
      dryRun,
      scanned: rows.length,
      fixed: results.length,
      items: results,
    };
  }

  private assertNoEmojiInChatPayload(
    content: string,
    extraMetadata?: Record<string, unknown> | null,
  ) {
    const extra =
      extraMetadata && typeof extraMetadata === 'object' ? extraMetadata : {};
    const blobs: unknown[] = [content, extra.caption, extra.fileName];
    const parsed = parseOutboundMessageContent(content);
    if (parsed.parsedPayload?.message) blobs.push(parsed.parsedPayload.message);
    for (const blob of blobs) {
      if (contentContainsChatEmoji(blob)) {
        throw new BadRequestException('Emojis are not supported in chat');
      }
    }
  }

  /**
   * When the agent's WhatsApp instance is missing/disconnected/deleted,
   * prefer the org Evolution bridge from Nurture Channels, then any CONNECTED WA.
   */
  private async resolveFallbackWhatsappInstance(
    orgId: string,
    excludeProviderInstanceId?: string,
  ): Promise<{ providerInstanceId: string; status: string } | undefined> {
    const [settings] = await this.db
      .select({
        evolutionBridgeInstanceId:
          nurtureChannelSettings.evolutionBridgeInstanceId,
      })
      .from(nurtureChannelSettings)
      .where(eq(nurtureChannelSettings.organizationId, orgId))
      .limit(1);

    if (settings?.evolutionBridgeInstanceId) {
      const [bridge] = await this.db
        .select({
          providerInstanceId: whatsappInstances.providerInstanceId,
          status: whatsappInstances.status,
        })
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.id, settings.evolutionBridgeInstanceId),
            eq(whatsappInstances.organizationId, orgId),
          ),
        )
        .limit(1);
      if (
        bridge?.status === 'CONNECTED' &&
        !isPlaygroundProviderInstanceId(bridge.providerInstanceId)
      ) {
        this.logger.log(
          `Org ${orgId}: agent WA unavailable — using Evolution bridge ${bridge.providerInstanceId}`,
        );
        return bridge;
      }
    }

    const connected = await this.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
        isDefault: whatsappInstances.isDefault,
        name: whatsappInstances.name,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, orgId),
          eq(whatsappInstances.status, 'CONNECTED'),
        ),
      );

    const filtered = connected.filter((i) => {
      if (isPlaygroundDummyInstance(i)) return false;
      if (
        excludeProviderInstanceId &&
        i.providerInstanceId === excludeProviderInstanceId
      ) {
        return false;
      }
      return true;
    });
    const preferred = filtered.find((i) => i.isDefault) || filtered[0];
    if (preferred) {
      return {
        providerInstanceId: preferred.providerInstanceId,
        status: preferred.status,
      };
    }

    const remaining = await this.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
        name: whatsappInstances.name,
      })
      .from(whatsappInstances)
      .where(eq(whatsappInstances.organizationId, orgId));
    const live = remaining.find((i) => !isPlaygroundDummyInstance(i));
    return live
      ? { providerInstanceId: live.providerInstanceId, status: live.status }
      : undefined;
  }

  private async lookupWhatsappInstance(
    orgId: string,
    providerInstanceId?: string | null,
  ): Promise<{ providerInstanceId: string; status: string } | undefined> {
    if (!providerInstanceId) return undefined;
    if (providerInstanceId.startsWith('playground_instance_')) {
      return { providerInstanceId, status: 'CONNECTED' };
    }
    const [row] = await this.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        status: whatsappInstances.status,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, orgId),
          eq(whatsappInstances.providerInstanceId, providerInstanceId),
        ),
      )
      .limit(1);
    return row;
  }

  private async markOutboundDeliveryFailed(
    message: typeof messages.$inferSelect,
    error: string,
  ): Promise<typeof messages.$inferSelect> {
    const failMeta = {
      ...((message.metadata as Record<string, unknown>) || {}),
      deliveryStatus: 'failed',
      deliveryStatusAt: new Date().toISOString(),
      deliveryError: error,
    };
    const [failedMsg] = await this.db
      .update(messages)
      .set({ metadata: failMeta, updatedAt: new Date() })
      .where(eq(messages.id, message.id))
      .returning();
    return failedMsg || { ...message, metadata: failMeta };
  }

  /**
   * AI mistake log (self-improving rules, Phase A): an agent answering by hand within 10 min of
   * an AI reply, with no other agent message in between, may mean the AI got it wrong. Logged as
   * needs_review — Claude / the owner confirm or close it. Best-effort; never blocks the send.
   */
  private async logTakeoverIfRightAfterAi(
    orgId: string,
    conversationId: string,
    agentMessage: { id: string; content: string | null; createdAt: Date } | undefined,
  ): Promise<void> {
    if (!agentMessage) return;
    try {
      const [prev] = await this.db
        .select({
          id: messages.id,
          content: messages.content,
          createdAt: messages.createdAt,
          sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'user'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
            ne(messages.id, agentMessage.id),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      if (!prev || prev.sentBy !== 'system_agent') return;
      const input = takeoverMistakeInput({
        organizationId: orgId,
        conversationId,
        aiMessage: prev,
        agentMessage: { content: agentMessage.content ?? '', createdAt: agentMessage.createdAt },
      });
      if (input) await recordAiMistake(this.db, input);
    } catch (err) {
      this.logger.warn(`AI takeover signal skipped for ${conversationId}: ${err}`);
    }
  }

  async sendMessage(
    orgId: string,
    userId: string,
    conversationId: string,
    content: string,
    extraMetadata?: any,
    targetProviderInstanceId?: string,
    scope?: RequestScope,
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );
    let conv = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (conv.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    const isAutomatedOutbound =
      userId === 'system' ||
      userId === 'system_agent' ||
      extraMetadata?.isFollowup === true ||
      extraMetadata?.isEscalationHolding === true;
    // Human location attach uses 📍; strip instead of 400 so the text still sends.
    content = sanitizeOutboundChatContent(content);
    if (extraMetadata && typeof extraMetadata === 'object') {
      if (typeof extraMetadata.caption === 'string') {
        extraMetadata.caption = stripChatEmojis(extraMetadata.caption);
      }
      if (typeof extraMetadata.fileName === 'string') {
        extraMetadata.fileName = stripChatEmojis(extraMetadata.fileName);
      }
    }
    // An approved template's text was reviewed by Meta — it may carry emojis.
    if (!extraMetadata?.templateName) this.assertNoEmojiInChatPayload(content, extraMetadata);
    if (!content.trim()) {
      throw new BadRequestException('Message cannot be empty');
    }

    // Validate explicit send-channel override before inserting the message.
    if (targetProviderInstanceId) {
      const isPlayground = targetProviderInstanceId.startsWith(
        'playground_instance_',
      );

      // Overrides are WhatsApp-only. On IG/Messenger (or PSID) threads, merge
      // onto the lead/form phone then send via Evolution — do not reject.
      const [lastCustomerForOverride] = await this.db
        .select({ metadata: messages.metadata })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'customer'),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);
      const lastChannel =
        ((lastCustomerForOverride?.metadata as any)?.channel as string) ||
        'whatsapp';

      if (!isPlayground) {
        const [overrideWa] = await this.db
          .select({
            providerInstanceId: whatsappInstances.providerInstanceId,
            status: whatsappInstances.status,
          })
          .from(whatsappInstances)
          .where(
            and(
              eq(whatsappInstances.organizationId, orgId),
              eq(
                whatsappInstances.providerInstanceId,
                targetProviderInstanceId,
              ),
            ),
          )
          .limit(1);
        if (!overrideWa) {
          throw new BadRequestException(
            'Selected send channel was not found. Choose another WhatsApp instance.',
          );
        }
        if (overrideWa.status !== 'CONNECTED') {
          throw new BadRequestException(
            `Selected send channel is ${overrideWa.status}. Pick a connected WhatsApp instance.`,
          );
        }

        if (scope?.userId || userId) {
          await this.whatsappInstances.assertAgentCanSendVia(
            orgId,
            scope?.userId || userId,
            scope?.role,
            targetProviderInstanceId,
          );
        }
      }

      const [orgForCc] = await this.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const defaultCountryCode = normalizeDefaultCountryCode(
        (orgForCc?.settings as { defaultCountryCode?: string } | null)
          ?.defaultCountryCode,
      );

      const leadIdForBridge = conv[0].activeLeadId;
      const [leadForBridge] = leadIdForBridge
        ? await this.db
            .select({
              id: leads.id,
              phone: leads.phone,
              extractedData: leadStates.extractedData,
            })
            .from(leads)
            .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
            .where(
              and(
                eq(leads.id, leadIdForBridge),
                eq(leads.organizationId, orgId),
                isNull(leads.deletedAt),
              ),
            )
            .limit(1)
        : await this.db
            .select({
              id: leads.id,
              phone: leads.phone,
              extractedData: leadStates.extractedData,
            })
            .from(leads)
            .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
            .where(
              and(
                eq(leads.conversationId, conversationId),
                eq(leads.organizationId, orgId),
                isNull(leads.deletedAt),
              ),
            )
            .limit(1);

      const evoPhone = resolvePhoneForWhatsAppBridge({
        leadPhone: leadForBridge?.phone,
        extractedData: (leadForBridge?.extractedData || null) as
          | Record<string, unknown>
          | null,
        defaultCountryCode,
      });
      const overridePlan = planInboxWhatsAppOverride({
        hasExplicitWhatsAppTarget: true,
        customerPhone: conv[0].customerPhone,
        lastCustomerChannel: lastChannel,
        reachableEvoPhone: evoPhone,
      });
      if (overridePlan.action === 'reject_no_phone') {
        throw new BadRequestException(
          'Add a phone number to send on WhatsApp.',
        );
      }
      if (overridePlan.action === 'bridge') {
        const bridgeLeadId = leadForBridge?.id;
        if (!bridgeLeadId) {
          throw new BadRequestException(
            'Add a phone number to send on WhatsApp.',
          );
        }
        const mergeResult =
          await this.socialWhatsAppMerge.mergeSocialLeadOntoWhatsAppPhone({
            organizationId: orgId,
            leadId: bridgeLeadId,
            phone: overridePlan.evoPhone,
            forceSocial: true,
            originChannel:
              lastChannel === 'instagram' ? 'instagram' : 'messenger',
            sendingUserId:
              userId && userId !== 'system' && userId !== 'system_agent'
                ? userId
                : undefined,
          });
        if (!mergeResult.ok) {
          throw new BadRequestException(
            mergeResult.reason === 'invalid_phone'
              ? 'Add a phone number to send on WhatsApp.'
              : `Could not switch this chat to WhatsApp (${mergeResult.reason}).`,
          );
        }
        conversationId =
          mergeResult.survivingConversationId || conversationId;
        conversationId = await this.bindLiveConversation(
          orgId,
          conversationId,
          scope,
        );
        conv = await this.db
          .select()
          .from(conversations)
          .where(
            and(
              eq(conversations.id, conversationId),
              eq(conversations.organizationId, orgId),
              isNull(conversations.deletedAt),
            ),
          )
          .limit(1);
        if (conv.length === 0) {
          throw new NotFoundException('Conversation not found');
        }
      }
    }

    const normalized = normalizeMediaContentForPersistence(content);
    content = normalized.content;

    let sendAudit: Record<string, unknown> = {};
    try {
      sendAudit = fillOutboundSendAudit(
        extraMetadata && typeof extraMetadata === 'object'
          ? (extraMetadata as Record<string, unknown>)
          : undefined,
        userId,
      );
      this.logger.log(
        `outbound_send conv=${conversationId} user=${userId} client=${sendAudit.client} ip=${sendAudit.clientIp || '-'} device=${sendAudit.deviceId || '-'} preview=${JSON.stringify(outboundContentPreview(content))}`,
      );
    } catch (err) {
      this.logger.warn(`outbound send audit skipped: ${err}`);
    }

    // Insert message
    const newMessage = await this.db
      .insert(messages)
      .values({
        organizationId: orgId,
        conversationId,
        senderType: 'user',
        content,
        isInternal: false,
        metadata: {
          sentBy: userId,
          deliveryStatus: 'pending',
          ...extraMetadata,
          ...sendAudit,
        },
      })
      .returning();

    if (!isAutomatedOutbound && UUID_RE.test(userId)) {
      void this.logTakeoverIfRightAfterAi(orgId, conversationId, newMessage[0]);
    }

    let queuedOutbound = false;
    try {
    // Escalation holding messages must still reach the customer even though the
    // caller flips aiStatus to paused right after this send. Flag the outbound
    // job so the worker's "AI paused" kill-switch does not drop this message.
    // Team-late backup reply on an Extract Only number (escalation-reminder.processor.ts) goes out
    // although the chat is put back on pause right after the AI turn.
    const allowWhilePaused =
      extraMetadata?.isEscalationHolding === true ||
      extraMetadata?.isFollowup === true ||
      extraMetadata?.isTeamLateBackup === true;
    const isFollowup = extraMetadata?.isFollowup === true;

    // Human/customer activity moves the thread to the top. AI/system/followup
    // outbounds still update the preview (latest message query) but must not
    // reorder the inbox list.
    const updatedConvs = await this.db
      .update(conversations)
      .set({
        ...(isAutomatedOutbound ? {} : withHumanInboxActivity(new Date())),
        unreadCount: 0,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversationId))
      .returning();

    // If a HUMAN agent replied from the inbox while the AI was active, pause the
    // AI for a cooling-off window so it doesn't talk over the agent. It will
    // auto-resume (and answer the customer if they were last) after the window.
    // Excludes AI/system sends, escalation holding messages, and action-card
    // replies (those happen on already-paused threads).
    // If already in a soft auto-pause window, reset the timer so continued
    // agent replies don't get interrupted when the original window expires.
    const isHumanAgentReply =
      userId !== 'system' &&
      userId !== 'system_agent' &&
      extraMetadata?.isEscalationHolding !== true &&
      extraMetadata?.sentVia !== 'action_card';

    if (isHumanAgentReply && conv[0].aiStatus === 'active') {
      try {
        await this.autoPauseForAgentReply(orgId, conversationId, userId);
      } catch (err) {
        this.logger.warn(
          `Auto-pause after agent reply failed for ${conversationId}: ${err}`,
        );
      }
    } else if (
      isHumanAgentReply &&
      conv[0].aiStatus === 'paused_by_human' &&
      conv[0].aiAutoResumeAt
    ) {
      try {
        await this.extendAutoResumeWindow(orgId, conversationId, userId);
      } catch (err) {
        this.logger.warn(
          `Extend auto-resume after agent reply failed for ${conversationId}: ${err}`,
        );
      }
    }

    try {
    // Align default send instance with inbox `lastInstanceId` (latest message that
    // carries a providerInstanceId — agent or customer). Using only the last
    // *customer* message caused Evolution UI defaults to still send via DoubleTick
    // after an agent had already switched the thread.
    const [lastCustomerMessage] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const [lastThreadedMessage] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          sql`coalesce(${messages.metadata}->>'providerInstanceId', '') <> ''`,
          sql`lower(coalesce(${messages.metadata}->>'deliveryStatus', '')) <> 'failed'`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    // Caller override (inbox "change channel") must win over inference.
    const explicitInstanceOverride = Boolean(targetProviderInstanceId);

    let channel: string = 'whatsapp';
    if (lastCustomerMessage && lastCustomerMessage.metadata) {
      const meta = lastCustomerMessage.metadata as any;
      channel = meta.channel || 'whatsapp';
    }
    if (!targetProviderInstanceId) {
      const threadedMeta = (lastThreadedMessage?.metadata || {}) as any;
      const customerMeta = (lastCustomerMessage?.metadata || {}) as any;
      let candidateInstanceId =
        threadedMeta.providerInstanceId || customerMeta.providerInstanceId;
      if (threadedMeta.channel && channel === 'whatsapp') {
        channel = threadedMeta.channel || channel;
      }

      // If sender is a human agent, check whether they have permission to send
      // through candidateInstanceId. If not, auto-route to agent's own instance.
      const senderUserId = scope?.userId || userId;
      if (
        channel !== 'email' &&
        candidateInstanceId &&
        senderUserId &&
        senderUserId !== 'system' &&
        senderUserId !== 'system_agent' &&
        isAgent(scope?.role)
      ) {
        const canUse = await this.whatsappInstances.canAgentSendVia(
          orgId,
          senderUserId,
          candidateInstanceId,
        );
        if (!canUse) {
          const agentDefault =
            await this.whatsappInstances.getAgentDefaultSendInstance(
              orgId,
              senderUserId,
            );
          if (agentDefault) {
            candidateInstanceId = agentDefault;
            channel = 'whatsapp';
          }
        }
      }

      targetProviderInstanceId = candidateInstanceId;
    }

    // Explicit WA instance pick ⇒ force WhatsApp (e.g. DoubleTick window closed → Evolution).
    if (explicitInstanceOverride && targetProviderInstanceId) {
      const [overrideWa] = await this.db
        .select({
          providerInstanceId: whatsappInstances.providerInstanceId,
        })
        .from(whatsappInstances)
        .where(
          and(
            eq(whatsappInstances.organizationId, orgId),
            eq(whatsappInstances.providerInstanceId, targetProviderInstanceId),
          ),
        )
        .limit(1);
      if (
        overrideWa ||
        targetProviderInstanceId.startsWith('playground_instance_')
      ) {
        channel = 'whatsapp';
      }
    }

    // Email chat (customerPhone = email:<address>) always answers by email.
    if (conv[0].customerPhone?.startsWith('email:')) {
      channel = 'email';
      if (!targetProviderInstanceId) {
        const [box] = await this.db
          .select({ id: schema.emailAddresses.id })
          .from(schema.emailAddresses)
          .where(
            and(
              eq(schema.emailAddresses.organizationId, orgId),
              eq(schema.emailAddresses.active, true),
              eq(schema.emailAddresses.createLeads, true),
            ),
          )
          .limit(1);
        targetProviderInstanceId = box?.id;
      }
    }

    // Social thread relinked to a real phone (nurture Evolution bridge): keep
    // outbound on WhatsApp even when the last customer message was IG/Messenger.
    // Do NOT wipe a resolved Evolution instance — only drop Meta page/IG ids.
    if (
      (channel === 'instagram' || channel === 'messenger') &&
      !isPlatformSenderId(conv[0].customerPhone)
    ) {
      channel = 'whatsapp';
      const waTarget = await this.lookupWhatsappInstance(
        orgId,
        targetProviderInstanceId,
      );
      if (
        shouldClearInstanceOnSocialWhatsAppRelink({
          explicitOverride: explicitInstanceOverride,
          targetIsWhatsAppInstance: Boolean(waTarget),
        })
      ) {
        targetProviderInstanceId = undefined;
      }
    }

    // Query active connected WhatsApp instance for the organization to trigger outbound message delivery
    let whatsappInstance;
    let instagramInstance;
    let messengerInstance;

    if (channel === 'instagram' && targetProviderInstanceId) {
      [instagramInstance] = await this.db
        .select()
        .from(schema.instagramInstances)
        .where(eq(schema.instagramInstances.id, targetProviderInstanceId))
        .limit(1);
    } else if (channel === 'messenger' && targetProviderInstanceId) {
      [messengerInstance] = await this.db
        .select()
        .from(schema.messengerInstances)
        .where(eq(schema.messengerInstances.id, targetProviderInstanceId))
        .limit(1);
    } else if (targetProviderInstanceId) {
      whatsappInstance = await this.lookupWhatsappInstance(
        orgId,
        targetProviderInstanceId,
      );
    }

    const senderUserId = scope?.userId || userId;
    const senderIsHumanAgent =
      Boolean(senderUserId) &&
      senderUserId !== 'system' &&
      senderUserId !== 'system_agent' &&
      isAgent(scope?.role);

    // Prefer a healthy instance: missing/disconnected → agent's own number,
    // then org Evolution bridge, then any CONNECTED WA.
    // Skip auto-fallback when the agent explicitly chose a send channel.
    if (channel === 'whatsapp' && !explicitInstanceOverride) {
      const preferredOk =
        whatsappInstance &&
        (whatsappInstance.status === 'CONNECTED' ||
          String(whatsappInstance.providerInstanceId || '').startsWith(
            'playground_instance_',
          ));
      if (!preferredOk) {
        if (senderIsHumanAgent) {
          const agentDefault =
            await this.whatsappInstances.getAgentDefaultSendInstance(
              orgId,
              senderUserId,
            );
          if (agentDefault) {
            whatsappInstance = await this.lookupWhatsappInstance(
              orgId,
              agentDefault,
            );
          }
        }
        const stillMissing =
          !whatsappInstance ||
          (whatsappInstance.status !== 'CONNECTED' &&
            !String(whatsappInstance.providerInstanceId || '').startsWith(
              'playground_instance_',
            ));
        if (stillMissing) {
          whatsappInstance = await this.resolveFallbackWhatsappInstance(
            orgId,
            targetProviderInstanceId || undefined,
          );
        }
      }
    }

    if (channel === 'whatsapp' && senderIsHumanAgent) {
      const currentId = whatsappInstance?.providerInstanceId;
      const canUse = currentId
        ? await this.whatsappInstances.canAgentSendVia(
            orgId,
            senderUserId,
            currentId,
          )
        : false;
      if (!canUse) {
        const agentDefault =
          await this.whatsappInstances.getAgentDefaultSendInstance(
            orgId,
            senderUserId,
          );
        whatsappInstance = agentDefault
          ? await this.lookupWhatsappInstance(orgId, agentDefault)
          : undefined;
      }
    }

    let emailAddressRow: typeof schema.emailAddresses.$inferSelect | undefined;
    if (channel === 'email' && targetProviderInstanceId) {
      [emailAddressRow] = await this.db
        .select()
        .from(schema.emailAddresses)
        .where(
          and(
            eq(schema.emailAddresses.organizationId, orgId),
            eq(schema.emailAddresses.id, targetProviderInstanceId),
          ),
        )
        .limit(1);
    }

    const finalProviderInstanceId =
      channel === 'instagram'
        ? instagramInstance?.id
        : channel === 'messenger'
          ? messengerInstance?.id
          : channel === 'email'
            ? emailAddressRow?.id
            : whatsappInstance?.providerInstanceId;

    if (finalProviderInstanceId && newMessage[0]) {
      const updatedMetadata = {
        ...(newMessage[0].metadata as any),
        providerInstanceId: finalProviderInstanceId,
        channel,
        deliveryStatus:
          (newMessage[0].metadata as any)?.deliveryStatus || 'pending',
      };
      await this.db
        .update(messages)
        .set({ metadata: updatedMetadata })
        .where(eq(messages.id, newMessage[0].id));
      newMessage[0] = {
        ...newMessage[0],
        metadata: updatedMetadata,
      };
    }

    if (channel === 'email') {
      if (emailAddressRow) {
        queuedOutbound = true;
        // One mail per chat message: text + photos/documents as attachments.
        const parsedOutbound = parseOutboundMessageContent(content);
        const parsedPayload: any = parsedOutbound.parsedPayload;
        const attachments: Array<{ key: string; fileName: string }> = [];
        let text = content;
        if (parsedOutbound.isJsonPayload) {
          text = safeOutboundCustomerText(parsedPayload.message) || '';
          const files = [
            ...(Array.isArray(parsedPayload.images) ? parsedPayload.images.map((img: any) => resolveOutboundImage(img, (key) => this.storage.getPublicUrl(key))) : []),
            ...(Array.isArray(parsedPayload.documents) ? parsedPayload.documents.map((doc: any) => resolveOutboundDocument(doc, (key) => this.storage.getPublicUrl(key))) : []),
          ];
          for (const f of files) {
            if (!f?.key) continue;
            attachments.push({ key: f.key, fileName: (f as any).fileName || f.key.split('/').pop() || 'file' });
            if (f.caption && !text) text = f.caption;
          }
        }
        await this.outboundQueue.add('send-message', {
          providerInstanceId: emailAddressRow.id,
          channel: 'email',
          to: conv[0].customerPhone,
          conversationId,
          organizationId: orgId,
          crmMessageId: newMessage[0].id,
          type: 'email',
          text: text || ' ',
          subject: typeof extraMetadata?.emailSubject === 'string' ? extraMetadata.emailSubject : undefined,
          attachments,
          isAutomated: userId === 'system' || userId === 'system_agent',
          allowWhilePaused,
          isFollowup,
        });
        this.logger.log(`Queued outbound email for conversation ${conversationId}`);
      } else {
        this.logger.warn(`No email address found for email conversation ${conversationId}.`);
      }
    } else if (channel === 'instagram') {
      if (instagramInstance) {
        queuedOutbound = true;
        const parsedOutbound = parseOutboundMessageContent(content);
        const isJsonPayload = parsedOutbound.isJsonPayload;
        const parsedPayload: any = parsedOutbound.parsedPayload;

        if (isJsonPayload) {
          if (safeOutboundCustomerText(parsedPayload.message)) {
            await this.outboundQueue.add('send-message', {
              providerInstanceId: instagramInstance.id,
              channel: 'instagram',
              to: conv[0].customerPhone,
              conversationId,
              organizationId: orgId,
              crmMessageId: newMessage[0].id,
              type: 'text',
              text: safeOutboundCustomerText(parsedPayload.message) || '',
              isAutomated: userId === 'system' || userId === 'system_agent',
              allowWhilePaused,
              isFollowup,
            });
          }

          if (parsedPayload.images && Array.isArray(parsedPayload.images)) {
            for (const img of parsedPayload.images) {
              const resolved = resolveOutboundImage(img, (key) =>
                this.storage.getPublicUrl(key),
              );
              if (!resolved) continue;
              await this.outboundQueue.add('send-message', {
                providerInstanceId: instagramInstance.id,
                channel: 'instagram',
                to: conv[0].customerPhone,
                conversationId,
                organizationId: orgId,
                crmMessageId: newMessage[0].id,
                type: 'media',
                mediaUrl: resolved.url,
                storageKey: resolved.key,
                mediaType: inferOutboundMediaType(resolved.url),
                caption: safeOutboundCustomerText(resolved.caption) || '',
                isAutomated: userId === 'system' || userId === 'system_agent',
                allowWhilePaused,
                isFollowup,
              });
            }
          }

          if (
            parsedPayload.documents &&
            Array.isArray(parsedPayload.documents)
          ) {
            for (const doc of parsedPayload.documents) {
              const resolved = resolveOutboundDocument(doc, (key) =>
                this.storage.getPublicUrl(key),
              );
              if (!resolved) continue;
              await this.outboundQueue.add('send-message', {
                providerInstanceId: instagramInstance.id,
                channel: 'instagram',
                to: conv[0].customerPhone,
                conversationId,
                organizationId: orgId,
                crmMessageId: newMessage[0].id,
                type: 'media',
                mediaUrl: resolved.url,
                storageKey: resolved.key,
                mediaType: inferOutboundDocumentMediaType(resolved.url),
                fileName: resolved.fileName,
                caption: safeOutboundCustomerText(resolved.caption) || '',
                isAutomated: userId === 'system' || userId === 'system_agent',
                allowWhilePaused,
                isFollowup,
              });
            }
          }
          this.logger.log(
            `Queued parsed JSON outbound Instagram messages to ${conv[0].customerPhone}`,
          );
        } else {
          await this.outboundQueue.add('send-message', {
            providerInstanceId: instagramInstance.id,
            channel: 'instagram',
            to: conv[0].customerPhone,
            conversationId,
            organizationId: orgId,
            crmMessageId: newMessage[0].id,
            type: 'text',
            text: content,
            isAutomated: userId === 'system' || userId === 'system_agent',
            allowWhilePaused,
            isFollowup,
          });
          this.logger.log(
            `Queued outbound Instagram message to ${conv[0].customerPhone}`,
          );
        }
      } else {
        this.logger.warn(
          `No Instagram instance configured for organization ${orgId}.`,
        );
      }
    } else if (channel === 'messenger') {
      if (messengerInstance) {
        queuedOutbound = true;
        const parsedOutbound = parseOutboundMessageContent(content);
        const isJsonPayload = parsedOutbound.isJsonPayload;
        const parsedPayload: any = parsedOutbound.parsedPayload;

        if (isJsonPayload) {
          if (safeOutboundCustomerText(parsedPayload.message)) {
            await this.outboundQueue.add('send-message', {
              providerInstanceId: messengerInstance.id,
              channel: 'messenger',
              to: conv[0].customerPhone,
              conversationId,
              organizationId: orgId,
              crmMessageId: newMessage[0].id,
              type: 'text',
              text: safeOutboundCustomerText(parsedPayload.message) || '',
              isAutomated: userId === 'system' || userId === 'system_agent',
              allowWhilePaused,
              isFollowup,
            });
          }

          if (parsedPayload.images && Array.isArray(parsedPayload.images)) {
            for (const img of parsedPayload.images) {
              const resolved = resolveOutboundImage(img, (key) =>
                this.storage.getPublicUrl(key),
              );
              if (!resolved) continue;
              await this.outboundQueue.add('send-message', {
                providerInstanceId: messengerInstance.id,
                channel: 'messenger',
                to: conv[0].customerPhone,
                conversationId,
                organizationId: orgId,
                crmMessageId: newMessage[0].id,
                type: 'media',
                mediaUrl: resolved.url,
                storageKey: resolved.key,
                mediaType: inferOutboundMediaType(resolved.url),
                caption: safeOutboundCustomerText(resolved.caption) || '',
                isAutomated: userId === 'system' || userId === 'system_agent',
                allowWhilePaused,
                isFollowup,
              });
            }
          }

          if (
            parsedPayload.documents &&
            Array.isArray(parsedPayload.documents)
          ) {
            for (const doc of parsedPayload.documents) {
              const resolved = resolveOutboundDocument(doc, (key) =>
                this.storage.getPublicUrl(key),
              );
              if (!resolved) continue;
              await this.outboundQueue.add('send-message', {
                providerInstanceId: messengerInstance.id,
                channel: 'messenger',
                to: conv[0].customerPhone,
                conversationId,
                organizationId: orgId,
                crmMessageId: newMessage[0].id,
                type: 'media',
                mediaUrl: resolved.url,
                storageKey: resolved.key,
                mediaType: inferOutboundDocumentMediaType(resolved.url),
                fileName: resolved.fileName,
                caption: safeOutboundCustomerText(resolved.caption) || '',
                isAutomated: userId === 'system' || userId === 'system_agent',
                allowWhilePaused,
                isFollowup,
              });
            }
          }
          this.logger.log(
            `Queued parsed JSON outbound Messenger messages to ${conv[0].customerPhone}`,
          );
        } else {
          await this.outboundQueue.add('send-message', {
            providerInstanceId: messengerInstance.id,
            channel: 'messenger',
            to: conv[0].customerPhone,
            conversationId,
            organizationId: orgId,
            crmMessageId: newMessage[0].id,
            type: 'text',
            text: content,
            isAutomated: userId === 'system' || userId === 'system_agent',
            allowWhilePaused,
            isFollowup,
          });
          this.logger.log(
            `Queued outbound Messenger message to ${conv[0].customerPhone}`,
          );
        }
      } else {
        this.logger.warn(
          `No Messenger instance configured for organization ${orgId}.`,
        );
      }
    } else if (whatsappInstance) {
      queuedOutbound = true;
      const parsedOutbound = parseOutboundMessageContent(content);
      const isJsonPayload = parsedOutbound.isJsonPayload;
      const parsedPayload: any = parsedOutbound.parsedPayload;

      if (extraMetadata?.templateName) {
        const [templateWa] = await this.db.select({ id: whatsappInstances.id, provider: whatsappInstances.provider }).from(whatsappInstances).where(and(eq(whatsappInstances.organizationId, orgId), eq(whatsappInstances.providerInstanceId, whatsappInstance.providerInstanceId))).limit(1);
        if (!templateWa || !['doubletick', 'meta_cloud'].includes(templateWa.provider)) throw new BadRequestException('Template messages need a DoubleTick or WhatsApp Cloud API number');
        await this.outboundQueue.add('send-message', {
          providerInstanceId: whatsappInstance.providerInstanceId,
          whatsappInstanceId: templateWa.id,
          channel: 'whatsapp', to: conv[0].customerPhone,
          conversationId, organizationId: orgId, crmMessageId: newMessage[0].id,
          type: 'template', templateName: extraMetadata.templateName,
          templateLanguage: extraMetadata.templateLanguage || 'en',
          templateBodyVars: extraMetadata.templateBodyVars || [],
          ...(extraMetadata.templateHeader ? { templateHeader: extraMetadata.templateHeader } : {}),
          isAutomated: false, allowWhilePaused, isFollowup,
        });
      } else if (isJsonPayload) {
        if (safeOutboundCustomerText(parsedPayload.message)) {
          await this.outboundQueue.add('send-message', {
            providerInstanceId: whatsappInstance.providerInstanceId,
            channel: 'whatsapp',
            to: conv[0].customerPhone,
            conversationId,
            organizationId: orgId,
            crmMessageId: newMessage[0].id,
            type: 'text',
            text: safeOutboundCustomerText(parsedPayload.message) || '',
            isAutomated: userId === 'system' || userId === 'system_agent',
            allowWhilePaused,
            isFollowup,
          });
        }

        if (parsedPayload.images && Array.isArray(parsedPayload.images)) {
          for (const img of parsedPayload.images) {
            const resolved = resolveOutboundImage(img, (key) =>
              this.storage.getPublicUrl(key),
            );
            if (!resolved) continue;
            await this.outboundQueue.add('send-message', {
              providerInstanceId: whatsappInstance.providerInstanceId,
              channel: 'whatsapp',
              to: conv[0].customerPhone,
              conversationId,
              organizationId: orgId,
              crmMessageId: newMessage[0].id,
              type: 'media',
              mediaUrl: resolved.url,
              storageKey: resolved.key,
              mediaType: inferOutboundMediaType(resolved.url),
              caption: safeOutboundCustomerText(resolved.caption) || '',
              isAutomated: userId === 'system' || userId === 'system_agent',
              allowWhilePaused,
              isFollowup,
            });
          }
        }

        if (parsedPayload.documents && Array.isArray(parsedPayload.documents)) {
          for (const doc of parsedPayload.documents) {
            const resolved = resolveOutboundDocument(doc, (key) =>
              this.storage.getPublicUrl(key),
            );
            if (!resolved) continue;
            await this.outboundQueue.add('send-message', {
              providerInstanceId: whatsappInstance.providerInstanceId,
              channel: 'whatsapp',
              to: conv[0].customerPhone,
              conversationId,
              organizationId: orgId,
              crmMessageId: newMessage[0].id,
              type: 'media',
              mediaUrl: resolved.url,
              storageKey: resolved.key,
              mediaType: inferOutboundDocumentMediaType(resolved.url),
              fileName: resolved.fileName,
              caption: safeOutboundCustomerText(resolved.caption) || '',
              isAutomated: userId === 'system' || userId === 'system_agent',
              allowWhilePaused,
              isFollowup,
            });
          }
        }
        this.logger.log(
          `Queued parsed JSON outbound messages (text & media) to ${conv[0].customerPhone}`,
        );
      } else {
        await this.outboundQueue.add('send-message', {
          providerInstanceId: whatsappInstance.providerInstanceId,
          channel: 'whatsapp',
          to: conv[0].customerPhone,
          conversationId,
          organizationId: orgId,
          crmMessageId: newMessage[0].id,
          type: 'text',
          text: content,
          isAutomated: userId === 'system' || userId === 'system_agent',
          allowWhilePaused,
          isFollowup,
        });
        this.logger.log(
          `Queued outbound message to ${conv[0].customerPhone} on instance ${whatsappInstance.providerInstanceId}`,
        );
      }
    } else {
      this.logger.warn(
        `No WhatsApp instance configured for organization ${orgId}. Message not sent to WhatsApp.`,
      );
    }

    if (!queuedOutbound && newMessage[0]) {
      const failMeta = {
        ...((newMessage[0].metadata as Record<string, unknown>) || {}),
        deliveryStatus: 'failed',
        deliveryStatusAt: new Date().toISOString(),
        deliveryError:
          channel === 'instagram'
            ? 'No Instagram instance configured'
            : channel === 'messenger'
              ? 'No Messenger instance configured'
              : 'No WhatsApp instance configured',
      };
      const [failedMsg] = await this.db
        .update(messages)
        .set({ metadata: failMeta, updatedAt: new Date() })
        .where(eq(messages.id, newMessage[0].id))
        .returning();
      if (failedMsg) newMessage[0] = failedMsg;
    }

    const resolvedInstanceId =
      whatsappInstance?.providerInstanceId ||
      instagramInstance?.id ||
      messengerInstance?.id;
    if (resolvedInstanceId && newMessage[0]) {
      const patchedMeta = {
        ...((newMessage[0].metadata as Record<string, unknown>) || {}),
        providerInstanceId: resolvedInstanceId,
        channel,
      };
      const [patched] = await this.db
        .update(messages)
        .set({ metadata: patchedMeta })
        .where(eq(messages.id, newMessage[0].id))
        .returning();
      newMessage[0] = patched;
    }
    } catch (err) {
      this.logger.error(
        `outbound_send_failed conv=${conversationId} msg=${newMessage[0]?.id}: ${err}`,
      );
      if (newMessage[0]) {
        const alreadyFailed =
          String(
            ((newMessage[0].metadata as Record<string, unknown>) || {})
              .deliveryStatus || '',
          ) === 'failed';
        if (!alreadyFailed) {
          newMessage[0] = await this.markOutboundDeliveryFailed(
            newMessage[0],
            err instanceof Error ? err.message : 'Failed to send message',
          );
        }
      }
    }

    // Emit socket events
    const clientMessage = this.storage.hydrateMessageForClient(newMessage[0]);
    this.realtimeGateway.emitConversationEvent(
      orgId,
      conversationId,
      'message_created',
      {
        conversationId,
        message: clientMessage,
      },
    );
    this.emitPackInvalidate(orgId, conversationId, conv[0]?.activeLeadId ?? null, 'member_send');

    this.realtimeGateway.emitConversationEvent(
      orgId,
      conversationId,
      'conversation_updated',
      {
        conversation: updatedConvs[0],
      },
    );

    const convAiStatus = updatedConvs[0]?.aiStatus;
    // Only a real human agent reply should complete escalation / workplace
    // tasks. System holding messages, silence followups, and AI system_agent
    // sends must NOT mark the task done — the previous guard only skipped the
    // paused branch, then the else still completed the task (agents saw
    // escalations with no open tasks after AI followups).
    // The message is already saved and queued: finish the reminder/task
    // bookkeeping after the response so the agent's send is not held ~1 s.
    if (!isAutomatedOutbound) {
      void (async () => {
        const leadRow = await this.resolveThreadLead(
          orgId,
          conversationId,
          updatedConvs[0]?.activeLeadId,
        );
        if (!leadRow) return;
        // "Promise detected" task + closing a kept promise (inbox/utils/promise-task.util.ts).
        if (UUID_RE.test(userId) && newMessage[0]) {
          const evt: TeamOutboundMessageEvent = {
            organizationId: orgId,
            conversationId,
            leadId: leadRow.id,
            userId,
            messageId: newMessage[0].id,
            content,
            metadata: (newMessage[0].metadata as Record<string, unknown>) || {},
            at: new Date(newMessage[0].createdAt || Date.now()).toISOString(),
          };
          this.events?.emit(TEAM_OUTBOUND_MESSAGE_EVENT, evt);
        }
        if (
          convAiStatus === 'paused_by_system' ||
          convAiStatus === 'paused_by_human'
        ) {
          const delays = await this.getEscalationReminderDelays(orgId);
          await this.escalationReminders.onAgentCustomerFacingAction(
            this.reminderJobData(orgId, conversationId, leadRow.id),
            delays.staleMs,
          );
        }
        try {
          await this.escalationTasks.onAgentAction(
            orgId,
            leadRow.id,
            'agent_replied',
          );
        } catch (err) {
          this.logger.warn(`Task complete on sendMessage failed: ${err}`);
        }
      })().catch((err) =>
        this.logger.warn(`Reply bookkeeping on sendMessage failed: ${err}`),
      );
    }

    // AI orchestration redesign, Phase 0 (see ai-orchestration-redesign/02-plan.md at repo root):
    // additive-only event log, feeds later simulation/replay. Never let this affect the send path.
    // Chat brain v3 P1: through the experience ledger (outbox, actor, hash). Ledger off = the old payload.
    void appendLedgerEvent(this.db, {
      organizationId: orgId,
      leadId: updatedConvs[0]?.activeLeadId ?? null,
      conversationId,
      type: 'outbound_message',
      // system_agent = the reply AI; 'system' and follow-up / holding sends = automations.
      actorKind: userId === 'system_agent' ? 'ai' : isAutomatedOutbound ? 'system' : 'staff',
      actorId: UUID_RE.test(userId) ? userId : null,
      sourceRef: newMessage[0]?.id ? `messages:${newMessage[0].id}` : null,
      payload: {
        messageId: newMessage[0]?.id ?? null,
        senderUserId: userId,
        isAutomatedOutbound,
        chars: typeof content === 'string' ? content.length : 0,
      },
      legacyPayload: {
        messageId: newMessage[0]?.id ?? null,
        senderUserId: userId,
        isAutomatedOutbound,
        content,
      },
    });

    return clientMessage;
    } catch (sendErr) {
      if (!queuedOutbound && newMessage[0]) {
        const failMeta = {
          ...((newMessage[0].metadata as Record<string, unknown>) || {}),
          deliveryStatus: 'failed',
          deliveryStatusAt: new Date().toISOString(),
          deliveryError: 'Message was not handed to WhatsApp. Send it again.',
        };
        try {
          await this.db
            .update(messages)
            .set({ metadata: failMeta, updatedAt: new Date() })
            .where(eq(messages.id, newMessage[0].id));
        } catch (markErr) {
          this.logger.warn(
            `Could not mark unsent message ${newMessage[0].id} failed: ${markErr}`,
          );
        }
      }
      throw sendErr;
    }
  }

  async retryFailedMessage(
    orgId: string,
    userId: string,
    conversationId: string,
    messageId: string,
    scope?: RequestScope,
    sendAudit?: OutboundSendAudit,
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );

    const [msg] = await this.db
      .select()
      .from(messages)
      .where(
        and(
          eq(messages.id, messageId),
          eq(messages.conversationId, conversationId),
          eq(messages.organizationId, orgId),
          isNull(messages.deletedAt),
        ),
      )
      .limit(1);

    if (!msg) {
      throw new NotFoundException('Message not found');
    }
    if (msg.isInternal) {
      throw new BadRequestException('Internal notes cannot be retried');
    }
    if (msg.senderType !== 'user' && msg.senderType !== 'ai') {
      throw new BadRequestException('Only outbound messages can be retried');
    }

    const meta = {
      ...((msg.metadata as Record<string, unknown>) || {}),
    };
    const retryStatus = String(meta.deliveryStatus || '');
    if (retryStatus !== 'failed' && retryStatus !== 'pending') {
      throw new BadRequestException('Only failed messages can be retried');
    }

    const [conv] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    let channel = (meta.channel as string) || 'whatsapp';
    let providerInstanceId = meta.providerInstanceId as string | undefined;

    if (!providerInstanceId) {
      const senderUserId = scope?.userId || userId;
      if (
        senderUserId &&
        senderUserId !== 'system' &&
        senderUserId !== 'system_agent' &&
        isAgent(scope?.role)
      ) {
        const agentDefault =
          await this.whatsappInstances.getAgentDefaultSendInstance(
            orgId,
            senderUserId,
          );
        if (agentDefault) providerInstanceId = agentDefault;
      }
      if (!providerInstanceId) {
        const fallback = await this.resolveFallbackWhatsappInstance(orgId);
        providerInstanceId = fallback?.providerInstanceId;
      }
      if (providerInstanceId) {
        channel = 'whatsapp';
        meta.channel = 'whatsapp';
        meta.providerInstanceId = providerInstanceId;
      }
    }

    if (!providerInstanceId) {
      throw new BadRequestException(
        'Message is missing channel instance. Send a new message instead.',
      );
    }

    // Validate instance still exists / connected for WhatsApp overrides.
    if (channel === 'whatsapp') {
      if (!providerInstanceId.startsWith('playground_instance_')) {
        const [wa] = await this.db
          .select({
            providerInstanceId: whatsappInstances.providerInstanceId,
            status: whatsappInstances.status,
          })
          .from(whatsappInstances)
          .where(
            and(
              eq(whatsappInstances.organizationId, orgId),
              eq(whatsappInstances.providerInstanceId, providerInstanceId),
            ),
          )
          .limit(1);
        if (!wa) {
          throw new BadRequestException(
            'WhatsApp instance no longer available',
          );
        }
        if (wa.status !== 'CONNECTED') {
          throw new BadRequestException(
            `WhatsApp instance is ${wa.status}. Connect it before retrying.`,
          );
        }
      }
    } else if (channel === 'instagram') {
      const [ig] = await this.db
        .select({ id: schema.instagramInstances.id })
        .from(schema.instagramInstances)
        .where(
          and(
            eq(schema.instagramInstances.id, providerInstanceId),
            eq(schema.instagramInstances.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!ig) {
        throw new BadRequestException('Instagram instance no longer available');
      }
    } else if (channel === 'messenger') {
      const [ms] = await this.db
        .select({ id: schema.messengerInstances.id })
        .from(schema.messengerInstances)
        .where(
          and(
            eq(schema.messengerInstances.id, providerInstanceId),
            eq(schema.messengerInstances.organizationId, orgId),
          ),
        )
        .limit(1);
      if (!ms) {
        throw new BadRequestException('Messenger instance no longer available');
      }
    }

    delete meta.deliveryError;
    meta.deliveryStatus = 'pending';
    meta.deliveryStatusAt = new Date().toISOString();
    meta.retriedAt = new Date().toISOString();
    meta.retriedBy = userId;
    try {
      if (sendAudit) {
        meta.retryClient = sendAudit.client;
        if (sendAudit.clientIp) meta.retryClientIp = sendAudit.clientIp;
        if (sendAudit.userAgent) meta.retryUserAgent = sendAudit.userAgent;
        if (sendAudit.deviceId) meta.retryDeviceId = sendAudit.deviceId;
      }
    } catch (err) {
      this.logger.warn(`outbound retry audit skipped: ${err}`);
    }

    const content = sanitizeOutboundChatContent(msg.content);
    if (!content.trim()) {
      throw new BadRequestException('Message cannot be empty');
    }

    const [updated] = await this.db
      .update(messages)
      .set({
        content,
        metadata: meta,
        updatedAt: new Date(),
      })
      .where(eq(messages.id, msg.id))
      .returning();

    const isAutomated = userId === 'system' || userId === 'system_agent';
    const allowWhilePaused =
      meta.isEscalationHolding === true || meta.isFollowup === true;
    const isFollowup = meta.isFollowup === true;

    const parsedOutbound = parseOutboundMessageContent(content);
    const isJsonPayload = parsedOutbound.isJsonPayload;
    const parsedPayload: any = parsedOutbound.parsedPayload;

    const baseJob = {
      providerInstanceId,
      channel,
      to: conv.customerPhone,
      conversationId,
      organizationId: orgId,
      crmMessageId: msg.id,
      isAutomated,
      allowWhilePaused,
      isFollowup,
    };

    if (isJsonPayload) {
      if (safeOutboundCustomerText(parsedPayload.message)) {
        await this.outboundQueue.add('send-message', {
          ...baseJob,
          type: 'text',
          text: safeOutboundCustomerText(parsedPayload.message) || '',
        });
      }
      if (parsedPayload.images && Array.isArray(parsedPayload.images)) {
        for (const img of parsedPayload.images) {
          const resolved = resolveOutboundImage(img, (key) =>
            this.storage.getPublicUrl(key),
          );
          if (!resolved) continue;
          await this.outboundQueue.add('send-message', {
            ...baseJob,
            type: 'media',
            mediaUrl: resolved.url,
            storageKey: resolved.key,
            mediaType: inferOutboundMediaType(resolved.url),
            caption: safeOutboundCustomerText(resolved.caption) || '',
          });
        }
      }
      if (parsedPayload.documents && Array.isArray(parsedPayload.documents)) {
        for (const doc of parsedPayload.documents) {
          const resolved = resolveOutboundDocument(doc, (key) =>
            this.storage.getPublicUrl(key),
          );
          if (!resolved) continue;
          await this.outboundQueue.add('send-message', {
            ...baseJob,
            type: 'media',
            mediaUrl: resolved.url,
            storageKey: resolved.key,
            mediaType: inferOutboundDocumentMediaType(resolved.url),
            fileName: resolved.fileName,
            caption: safeOutboundCustomerText(resolved.caption) || '',
          });
        }
      }
    } else {
      await this.outboundQueue.add('send-message', {
        ...baseJob,
        type: 'text',
        text: content,
      });
    }

    const clientMessage = this.storage.hydrateMessageForClient(updated);
    this.realtimeGateway.emitConversationEvent(
      orgId,
      conversationId,
      'message_updated',
      {
        conversationId,
        message: clientMessage,
      },
    );

    return clientMessage;
  }

  async addNote(
    orgId: string,
    userId: string,
    conversationId: string,
    content: string,
    scope?: RequestScope,
    media?: {
      mediaUrl?: string | null;
      storageKey?: string | null;
      mediaType?: string | null;
      fileName?: string | null;
      /** Marks note as an imported phone-call recording (Calls tab + play button). */
      isCallRecording?: boolean;
      /** Skip admin-hint / escalation side-effects (auto-import already handles AI later). */
      skipAiBridge?: boolean;
      startedAt?: string | null;
      endedAt?: string | null;
      durationSeconds?: number | null;
      /** audio_file = probed from bytes; omit when falling back to client timing */
      durationSource?: string | null;
      calledAt?: string | null;
      transcript?: string | null;
      transcriptionSource?: string | null;
      transcriptionError?: string | null;
      /** sha256 of the audio, so a re-import of the same file is recognised. */
      contentHash?: string | null;
      /** Stored audio size — a later, larger upload replaces a stub recording. */
      audioBytes?: number | null;
      /** A recording moved here from another note (e.g. the non-CRM store). */
      movedFromNoteId?: string | null;
      /** group_call_recordings row this recording came from (posted in a WhatsApp group). */
      groupRecordingId?: string | null;
      /**
       * No realtime events: the note is in a store agents must not see
       * (non-CRM recordings), and org-room events reach every agent.
       */
      silent?: boolean;
    },
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );
    const conv = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (conv.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    // Insert message as internal note
    const newMessage = await this.db
      .insert(messages)
      .values({
        organizationId: orgId,
        conversationId,
        senderType: 'user',
        content,
        isInternal: true,
        metadata: {
          sentBy: userId,
          ...(media?.mediaUrl ? { mediaUrl: media.mediaUrl } : {}),
          ...(media?.storageKey ? { storageKey: media.storageKey } : {}),
          ...(media?.mediaType ? { mediaType: media.mediaType } : {}),
          ...(media?.fileName ? { fileName: media.fileName } : {}),
          ...(media?.isCallRecording ? { isCallRecording: true } : {}),
          ...(media?.startedAt ? { startedAt: media.startedAt } : {}),
          ...(media?.endedAt ? { endedAt: media.endedAt } : {}),
          ...(media?.durationSeconds != null
            ? { durationSeconds: media.durationSeconds }
            : {}),
          ...(media?.durationSource
            ? { durationSource: media.durationSource }
            : {}),
          ...(media?.calledAt ? { calledAt: media.calledAt } : {}),
          ...(media?.transcript ? { transcript: media.transcript } : {}),
          ...(media?.transcriptionSource
            ? { transcriptionSource: media.transcriptionSource }
            : {}),
          ...(media?.transcriptionError
            ? { transcriptionError: media.transcriptionError }
            : {}),
          ...(media?.contentHash ? { contentHash: media.contentHash } : {}),
          ...(media?.audioBytes ? { audioBytes: media.audioBytes } : {}),
          ...(media?.groupRecordingId
            ? { groupRecordingId: media.groupRecordingId }
            : {}),
          ...(media?.movedFromNoteId
            ? { movedFromNoteId: media.movedFromNoteId }
            : {}),
        },
      })
      .returning();

    if (media?.silent) {
      return this.storage.hydrateMessageForClient(newMessage[0]);
    }

    // Update conversation lastMessageAt and updatedAt
    await this.db
      .update(conversations)
      .set({
        lastMessageAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversationId));

    // Emit to org + conversation rooms so inbox AND open action cards update live.
    const clientMessage = this.storage.hydrateMessageForClient(newMessage[0]);
    this.realtimeGateway.emitConversationEvent(
      orgId,
      conversationId,
      'message_created',
      {
        conversationId,
        message: clientMessage,
      },
    );

    this.emitLeadContextChanged({
      organizationId: orgId,
      conversationId,
      reason: media?.isCallRecording ? 'call_recording' : 'internal_note',
    });

    // Phase 3A — bridge internal note into AI adminHints when a lead is linked
    if (!media?.skipAiBridge) {
      void this.finishNoteAiBridge(
        orgId,
        conversationId,
        conv[0]?.activeLeadId,
        content,
      ).catch((err: any) =>
        this.logger.warn(
          `Failed to bridge inbox note to AI for conversation ${conversationId}: ${err?.message || err}`,
        ),
      );
    }

    return clientMessage;
  }

  private async finishNoteAiBridge(
    orgId: string,
    conversationId: string,
    activeLeadId: string | null | undefined,
    content: string,
  ) {
    const linkedLead = await this.resolveThreadLead(
      orgId,
      conversationId,
      activeLeadId,
    );
    if (!linkedLead) return;
    await bridgeAgentNoteToAdminHints(
      this.runtimeStateService,
      linkedLead.id,
      content,
    );
    try {
      await this.escalationTasks.onAgentAction(
        orgId,
        linkedLead.id,
        'agent_note',
      );
    } catch (taskErr) {
      this.logger.warn(`Task complete on internal note failed: ${taskErr}`);
    }
  }

  async assignConversation(
    orgId: string,
    userId: string,
    conversationId: string,
    assignedUserId: string | null,
    scope?: RequestScope,
  ) {
    // Agents can only self-assign, unless they are the default escalation
    // agent distributing to another agent.
    await assertCanReassign(this.db, orgId, scope, assignedUserId);
    await this.assertConversationAccess(orgId, conversationId, scope);

    const conv = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (conv.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    // Fetch assignee details if not null
    let assigneeName = 'Unassigned';
    if (assignedUserId) {
      const userRecord = await this.db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, assignedUserId))
        .limit(1);
      if (userRecord.length > 0) {
        assigneeName = userRecord[0].name;
      }
    }

    const previousAssigneeId = conv[0].assignedUserId ?? null;

    // Update conversation assignee
    const updatedConvs = await this.db
      .update(conversations)
      .set({
        assignedUserId,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conversationId))
      .returning();

    // Log activity on the lead if one is associated
    let associatedLead = await this.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    // Fallback: conversation.activeLeadId may point at the open deal when
    // leads.conversationId is missing / stale.
    if (associatedLead.length === 0 && conv[0].activeLeadId) {
      associatedLead = await this.db
        .select()
        .from(leads)
        .where(and(eq(leads.id, conv[0].activeLeadId), isNull(leads.deletedAt)))
        .limit(1);
    }

    if (associatedLead.length > 0) {
      // Create lead assignment activity
      await this.db.insert(leadActivities).values({
        organizationId: orgId,
        leadId: associatedLead[0].id,
        type: 'assignment',
        description: `Conversation assigned to ${assigneeName}`,
        metadata: { assignedUserId },
        performedById: userId,
      });

      // Update lead assignment as well
      await this.db
        .update(leads)
        .set({
          assignedUserId,
          ...(associatedLead[0].conversationId ? {} : { conversationId }),
          updatedAt: new Date(),
        })
        .where(eq(leads.id, associatedLead[0].id));

      await writeSyncedAssignees(this.db, {
        leadId: associatedLead[0].id,
        conversationId,
        assignee: assignedUserId,
        syncOpenTasks: false,
      });
    } else {
      await writeSyncedAssignees(this.db, {
        conversationId,
        assignee: assignedUserId,
      });
    }

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updatedConvs[0],
    });

    // AI Agent (spec §3.9): a paused chat moving to a different human is a handoff for them
    // (the listener dedupes per chat + member for 6 h).
    const movedWhilePaused =
      !!assignedUserId &&
      assignedUserId !== previousAssigneeId &&
      (updatedConvs[0]?.aiStatus === 'paused_by_system' || updatedConvs[0]?.aiStatus === 'paused_by_human') &&
      !updatedConvs[0]?.aiAutoResumeAt;
    if (movedWhilePaused && this.events && associatedLead.length > 0) {
      const handoff: AssistantLeadHandoffEvent = {
        organizationId: orgId,
        conversationId,
        leadId: associatedLead[0].id,
        assignedUserId,
        reason: updatedConvs[0].aiPauseReason || 'Chat assigned to you',
        category: (updatedConvs[0].escalationCategory as string | null) || null,
        source: 'manual',
        taskId: await this.latestOpenTaskId(orgId, associatedLead[0].id),
      };
      this.events.emit(ASSISTANT_LEAD_HANDOFF_EVENT, handoff);
    }

    // Task fan-out + WhatsApp ping must not block the assign HTTP response.
    void this.afterConversationAssigned({
      orgId,
      userId,
      conversationId,
      assignedUserId,
      previousAssigneeId,
      assigneeName,
      updated: updatedConvs[0],
      associatedLead,
    }).catch((err) =>
      this.logger.warn(
        `background assign extras failed: ${err?.message || err}`,
      ),
    );

    return updatedConvs[0];
  }

  private async afterConversationAssigned(input: {
    orgId: string;
    userId: string;
    conversationId: string;
    assignedUserId: string | null;
    previousAssigneeId: string | null;
    assigneeName: string;
    updated: typeof conversations.$inferSelect;
    associatedLead: Array<typeof leads.$inferSelect>;
  }) {
    const {
      orgId,
      conversationId,
      assignedUserId,
      previousAssigneeId,
      assigneeName,
      updated,
      associatedLead,
    } = input;

    if (
      associatedLead.length > 0 &&
      assignedUserId !== previousAssigneeId
    ) {
      try {
        await this.escalationTasks.onLeadReassign({
          organizationId: orgId,
          leadId: associatedLead[0].id,
          conversationId,
          newAssigneeId: assignedUserId,
          previousAssigneeId,
          newAssigneeName: assigneeName,
          leadName: associatedLead[0].name,
        });
      } catch (err) {
        this.logger.warn(
          `Failed to sync open tasks after conversation assign: ${err}`,
        );
      }
    }

    if (!assignedUserId) return;

    const [agent] = await this.db
      .select({ profile: users.profile })
      .from(users)
      .where(eq(users.id, assignedUserId))
      .limit(1);

    const agentPhone = agent?.profile?.whatsappNumber;

    const [notifier] = await this.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, orgId),
          eq(whatsappInstances.isDefaultAgentNotifier, true),
        ),
      )
      .limit(1);

    if (!agentPhone || !notifier) return;

    let summaryText = '';
    let phoneInfo = '';
    let leadName = 'Unnamed Customer';
    let magicLink = '';

    const frontendUrl = await orgAppUrl(orgId);

    if (associatedLead.length > 0) {
      const existing = associatedLead[0];
      leadName = existing.name || 'Unnamed';

      summaryText = await this.buildLeadContextSummary(existing.id);

      if (existing.phone) {
        const cleanPhone = existing.phone.replace(/[^0-9]/g, '');
        phoneInfo = `\nPhone: +${cleanPhone} (https://wa.me/${cleanPhone})`;
      }

      magicLink = `${frontendUrl}/f/${existing.id}?agentId=${assignedUserId}`;
    } else {
      if (updated.customerPhone) {
        const cleanPhone = updated.customerPhone.replace(/[^0-9]/g, '');
        phoneInfo = `\nPhone: +${cleanPhone} (https://wa.me/${cleanPhone})`;
      }
      magicLink = `${frontendUrl}/dashboard/inbox?conversation=${updated.id}`;
    }

    const messageText = `🔔 *New Conversation Assigned*\n\nContact: ${leadName}${phoneInfo}${summaryText}\n\nYou have been assigned this conversation. Tap below to manage in Leadhood:\n${magicLink}`;

    await this.outboundQueue.add('send-message', {
      isAgentNotification: true,
      providerInstanceId: notifier.providerInstanceId,
      provider: notifier.provider,
      apiKey: notifier.metadata,
      to: agentPhone,
      type: 'text',
      text: messageText,
      organizationId: orgId,
    });
  }

  async updateLabels(
    orgId: string,
    conversationId: string,
    labelsList: string[],
    scope?: RequestScope,
  ) {
    await this.assertConversationAccess(orgId, conversationId, scope);
    let rejectedLabels: string[] = [];

    const updated = await this.db.transaction(async (tx) => {
      const [prevConv] = await tx
        .select({
          id: conversations.id,
          labels: conversations.labels,
        })
        .from(conversations)
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, orgId),
          ),
        )
        .limit(1);

      if (!prevConv) {
        throw new NotFoundException('Conversation not found');
      }

      // Only owner/admin may coin new tags; others pick from the tag list.
      if (scope && !canCreateTags(scope.role)) {
        const allowed = keepAllowedTags(
          prevConv.labels,
          labelsList,
          await this.getLabelCatalog(orgId),
        );
        labelsList = allowed.tags;
        rejectedLabels = allowed.rejected;
      }

      const updatedConvs = await tx
        .update(conversations)
        .set({
          labels: labelsList,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, orgId),
          ),
        )
        .returning();

      const conv = updatedConvs[0];
      const prevLabels = (prevConv.labels || []).map((t) => String(t));
      const nextLabels = (labelsList || []).map((t) => String(t));
      const prevSet = new Set(prevLabels.map((t) => t.toLowerCase()));
      const nextSet = new Set(nextLabels.map((t) => t.toLowerCase()));
      const added = nextLabels.filter((t) => !prevSet.has(t.toLowerCase()));
      const removed = prevLabels.filter((t) => !nextSet.has(t.toLowerCase()));

      // Mirror labels → linked lead.tags (preserve system source tags).
      const [lead] = await tx
        .select({
          id: leads.id,
          tags: leads.tags,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, orgId),
            eq(leads.conversationId, conversationId),
            eq(leads.isOpen, true),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);

      if (lead) {
        const nextTags = tagsFromLabelsUpdate(lead.tags, labelsList);
        const prevKey = JSON.stringify(
          [...(lead.tags || [])].map((t) => t.toLowerCase()).sort(),
        );
        const nextKey = JSON.stringify(
          nextTags.map((t) => t.toLowerCase()).sort(),
        );
        if (prevKey !== nextKey) {
          await tx
            .update(leads)
            .set({ tags: nextTags, updatedAt: new Date() })
            .where(eq(leads.id, lead.id));

          this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
            id: lead.id,
            tags: nextTags,
          });
        }

        if (added.length > 0 || removed.length > 0) {
          await tx.insert(leadActivities).values({
            organizationId: orgId,
            leadId: lead.id,
            type: 'label_change',
            description:
              added.length > 0
                ? `Tagged: ${added.join(', ')}`
                : `Removed tags: ${removed.join(', ')}`,
            performedById: scope?.userId || null,
            metadata: { added, removed, conversationId },
          });
        }
      }

      return conv;
    });

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updated,
    });
    await this.syncStopLabelPause(orgId, conversationId, labelsList);
    // A label is a staff decision about the customer: a label that names a customer type sets it
    // (locked for the AI) and the classifier re-reads the lead for intents / status.
    await this.applyTypeLabel(orgId, conversationId, labelsList, scope);
    this.emitLeadContextChanged({ organizationId: orgId, conversationId, reason: 'labels' });

    return rejectedLabels.length ? { ...updated, rejectedLabels } : updated;
  }

  /**
   * "Type: Vendor", a customer type's label / slug or one of its labelAliases on a chat sets that
   * type on the open lead, unless staff already set a type by hand (precedence at the source:
   * segment-decision.util.ts humanLabelToSegmentSlug).
   */
  private async applyTypeLabel(
    orgId: string,
    conversationId: string,
    labelsList: string[],
    scope?: RequestScope,
  ): Promise<void> {
    if (!this.leadsService || !labelsList?.length) return;
    try {
      const [segments, playbooks] = await Promise.all([
        this.db
          .select({
            id: nurtureSegments.id,
            slug: nurtureSegments.slug,
            label: nurtureSegments.label,
            classificationCriteria: nurtureSegments.classificationCriteria,
          })
          .from(nurtureSegments)
          .where(and(eq(nurtureSegments.organizationId, orgId), eq(nurtureSegments.isActive, true))),
        this.db
          .select({ segmentId: segmentPlaybooks.segmentId, mode: segmentPlaybooks.mode })
          .from(segmentPlaybooks)
          .where(eq(segmentPlaybooks.organizationId, orgId)),
      ]);
      if (!segments.length) return;
      const modeBySegment = new Map(playbooks.map((p) => [p.segmentId, p.mode as string | null]));
      const match = humanLabelToSegmentSlug(
        labelsList,
        segments.map((s) => ({
          slug: s.slug,
          label: s.label,
          mode: modeBySegment.get(s.id) ?? null,
          labelAliases: s.classificationCriteria?.labelAliases ?? null,
        })),
      );
      if (!match) return;
      const segment = segments.find((s) => s.slug === match.slug);
      if (!segment) return;
      const [lead] = await this.db
        .select({
          id: leads.id,
          segmentId: leads.segmentId,
          segmentSource: leads.segmentSource,
          nurtureMeta: leads.nurtureMeta,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, orgId),
            eq(leads.conversationId, conversationId),
            eq(leads.isOpen, true),
            isNull(leads.deletedAt),
          ),
        )
        .orderBy(desc(leads.updatedAt))
        .limit(1);
      if (!lead || lead.segmentSource === 'human' || lead.segmentId === segment.id) return;
      // "Not this type" (30 days) beats a label that still names it.
      if (isRejected(lead.nurtureMeta?.segment?.rejected, segment.slug.toLowerCase(), new Date())) return;
      await this.leadsService.updateNurtureFields(
        orgId,
        scope?.userId || '',
        lead.id,
        { segmentId: segment.id },
        scope,
      );
    } catch (err: any) {
      // A phone-rule mismatch (BadRequest) or a transient error must not fail the label save.
      this.logger.warn(`Type label not applied for ${conversationId}: ${err?.message || err}`);
    }
  }

  /**
   * Words that, on their own, never open a paused-chat task ("good morning", "jai shri ram").
   * Stored in organizations.settings.pausedReplyIgnoreWords; unset = the built-in default list.
   * ackTaskOnlyAfterQuestion (default on): "ok" / "ji" opens a task only after our question.
   */
  async getPausedReplyIgnoreWords(orgId: string): Promise<PausedReplyIgnoreWordsView> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const settings = (org?.settings as Record<string, unknown> | null) || {};
    const saved = settings.pausedReplyIgnoreWords;
    return {
      words: resolveIgnoreWords(saved),
      isDefault: !Array.isArray(saved),
      defaults: [...DEFAULT_IGNORE_WORDS],
      ackTaskOnlyAfterQuestion: resolveAckTaskOnlyAfterQuestion(settings.ackTaskOnlyAfterQuestion),
    };
  }

  /**
   * Partial update: only the fields sent change. `words` replaces the list, `reset` goes back to
   * the default list (the key is removed), `ackTaskOnlyAfterQuestion` sets the acknowledgement rule.
   */
  async updatePausedReplyIgnoreWords(
    orgId: string,
    input: { words?: unknown; reset?: boolean; ackTaskOnlyAfterQuestion?: boolean },
  ): Promise<PausedReplyIgnoreWordsView> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const settings: Record<string, unknown> = { ...((org?.settings as Record<string, unknown> | null) || {}) };
    if (input.reset) delete settings.pausedReplyIgnoreWords;
    else if (input.words !== undefined) settings.pausedReplyIgnoreWords = cleanIgnoreWords(input.words);
    if (typeof input.ackTaskOnlyAfterQuestion === 'boolean') {
      settings.ackTaskOnlyAfterQuestion = input.ackTaskOnlyAfterQuestion;
    }
    await this.db
      .update(organizations)
      .set({ settings, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    return this.getPausedReplyIgnoreWords(orgId);
  }

  async getAiStopLabels(orgId: string): Promise<{ labels: string[] }> {
    return { labels: (await this.aiStopLabels?.get(orgId)) ?? [] };
  }

  /**
   * Save the AI stop list and apply it now: every chat that already carries one of these labels
   * gets the AI switched off (same as when the label is added).
   */
  async updateAiStopLabels(orgId: string, labels: unknown): Promise<{ labels: string[]; pausedChats: number }> {
    if (!this.aiStopLabels) return { labels: [], pausedChats: 0 };
    const saved = await this.aiStopLabels.save(orgId, labels);
    if (!saved.length) return { labels: saved, pausedChats: 0 };
    const lowered = saved.map((l) => l.toLowerCase());
    const chats = await this.db
      .select({ id: conversations.id, labels: conversations.labels })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
          sql`EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(${jsonbArrayOrEmpty(conversations.labels)}) AS l
            WHERE lower(trim(l)) IN (${sql.join(lowered.map((l) => sql`${l}`), sql`, `)})
          )`,
        ),
      )
      .limit(5000);
    for (const chat of chats) {
      const label = await this.aiStopLabels.stoppedBy(orgId, chat.labels);
      if (label) await this.pauseForStopLabel(orgId, chat.id, label);
    }
    return { labels: saved, pausedChats: chats.length };
  }

  /**
   * Why the customer must NOT get an escalation holding message ("Hi …, I've noted your request …
   * <agent> will connect with you"): the chat has an AI stop label, or one already went out in the
   * last 24 hours. null = send it.
   */
  async holdingMessageBlockedReason(
    orgId: string,
    conversationId: string,
  ): Promise<string | null> {
    const [conv] = await this.db
      .select({ labels: conversations.labels })
      .from(conversations)
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, orgId)))
      .limit(1);
    const stopLabel = conv ? await this.aiStopLabels?.stoppedBy(orgId, conv.labels) : null;
    if (stopLabel) return `stop label "${stopLabel}"`;
    const [recent] = await this.db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          sql`${messages.metadata}->>'isEscalationHolding' = 'true'`,
          gte(messages.createdAt, new Date(Date.now() - 24 * 60 * 60 * 1000)),
        ),
      )
      .limit(1);
    return recent ? 'already sent in the last 24 hours' : null;
  }

  /**
   * After a chat's labels change: a label on the org's AI stop list switches the AI off for the chat
   * (pauseForStopLabel); removing the last one turns it back on only if the label had paused it.
   */
  async syncStopLabelPause(
    orgId: string,
    conversationId: string,
    labels: unknown,
  ): Promise<void> {
    await this.emitVendorDetectedForLabels(orgId, conversationId, labels);
    if (!this.aiStopLabels) return;
    const stopLabel = await this.aiStopLabels.stoppedBy(orgId, labels);
    if (stopLabel) {
      await this.pauseForStopLabel(orgId, conversationId, stopLabel);
      return;
    }
    const [resumed] = await this.db
      .update(conversations)
      .set({
        aiStatus: 'active',
        aiPausedAt: null,
        aiPausedBy: null,
        aiPauseReason: null,
        aiAutoResumeAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          eq(conversations.aiStatus, 'paused_by_human'),
          sql`${conversations.aiPauseReason} LIKE ${STOP_LABEL_PAUSE_PREFIX + '%'}`,
        ),
      )
      .returning();
    if (resumed)
      this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
        conversation: resumed,
      });
  }

  /**
   * A vendor label ("Type: Vendor", "Supplier") on the chat: the lead goes on the vendor list even
   * though the AI is off (VendorsService.onVendorDetected creates the profile).
   */
  private async emitVendorDetectedForLabels(
    orgId: string,
    conversationId: string,
    labels: unknown,
  ): Promise<void> {
    if (!this.events || !firstVendorLabel(labels)) return;
    try {
      const rows = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, orgId),
            eq(leads.conversationId, conversationId),
            isNull(leads.deletedAt),
          ),
        )
        .orderBy(desc(leads.updatedAt))
        .limit(1);
      const leadId = rows[0]?.id;
      if (leadId) {
        const evt: VendorDetectedEvent = { organizationId: orgId, leadId, via: 'label' };
        this.events.emit(VENDOR_DETECTED_EVENT, evt);
      }
    } catch (err: any) {
      this.logger.warn(`Vendor label check failed for ${conversationId}: ${err?.message || err}`);
    }
  }

  /**
   * A stop label is on the chat: AI off (no auto-resume timer), no handoff, scheduled follow-ups
   * cancelled. The AI reply path, follow-up worker and holding message also check the label
   * themselves, so a later resume cannot make the AI talk while the label is there.
   */
  async pauseForStopLabel(
    orgId: string,
    conversationId: string,
    label: string,
  ): Promise<void> {
    const reason = `${STOP_LABEL_PAUSE_PREFIX}${label}" — AI off for this chat`;
    const [updated] = await this.db
      .update(conversations)
      .set({
        aiStatus: 'paused_by_human',
        aiPausedAt: new Date(),
        aiPausedBy: null,
        aiPauseReason: reason,
        aiAutoResumeAt: null,
        escalationCategory: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          sql`(${conversations.aiStatus} <> 'paused_by_human'
            OR ${conversations.aiAutoResumeAt} IS NOT NULL
            OR ${conversations.aiPauseReason} IS DISTINCT FROM ${reason})`,
        ),
      )
      .returning();
    await this.aiAutoResume.cancel(conversationId).catch(() => undefined);
    await this.db
      .update(leadFollowups)
      .set({ status: 'cancelled', outcome: 'ai_stop_label', updatedAt: new Date() })
      .where(
        and(
          eq(leadFollowups.organizationId, orgId),
          eq(leadFollowups.status, 'scheduled'),
          inArray(
            leadFollowups.leadId,
            this.db
              .select({ id: leads.id })
              .from(leads)
              .where(and(eq(leads.conversationId, conversationId), isNull(leads.deletedAt))),
          ),
        ),
      );
    if (updated)
      this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
        conversation: updated,
      });
  }

  async updateStatus(
    orgId: string,
    conversationId: string,
    statusValue: string,
    scope?: RequestScope,
  ) {
    await this.assertConversationAccess(orgId, conversationId, scope);
    const updatedConvs = await this.db
      .update(conversations)
      .set({
        status: statusValue as any,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .returning();

    if (updatedConvs.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updatedConvs[0],
    });

    return updatedConvs[0];
  }

  async markAsRead(
    orgId: string,
    conversationId: string,
    scope?: RequestScope,
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );
    const convWhere = and(
      eq(conversations.id, conversationId),
      eq(conversations.organizationId, orgId),
    );
    const resetUnread = (db: Pick<typeof this.db, 'update'>, onlyUnread: boolean) =>
      db
        .update(conversations)
        .set({
          unreadCount: 0,
          updatedAt: new Date(),
        })
        .where(
          onlyUnread
            ? and(convWhere, sql`${conversations.unreadCount} <> 0`)
            : convWhere,
        )
        .returning({
          id: conversations.id,
          customerPhone: conversations.customerPhone,
        });

    // Already-read chats skip the row lock entirely; a chat with unread messages
    // waits at most 1s for a webhook writer holding the row, then the reset
    // finishes in the background (the client only gets { id, unreadCount: 0 }).
    let conv: { id: string; customerPhone: string } | undefined;
    try {
      conv = await this.db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '1s'`);
        const [row] = await resetUnread(tx, true);
        return row;
      });
    } catch (err) {
      if (pgErrorCode(err) !== PG_LOCK_NOT_AVAILABLE) throw err;
      void resetUnread(this.db, false).catch((e) =>
        this.logger.warn(
          `background unread reset failed for ${conversationId}: ${e?.message || e}`,
        ),
      );
    }
    if (!conv) {
      [conv] = await this.db
        .select({
          id: conversations.id,
          customerPhone: conversations.customerPhone,
        })
        .from(conversations)
        .where(convWhere)
        .limit(1);
    }

    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    const slim = { id: conv.id, unreadCount: 0 };
    void this.finishMarkAsRead(orgId, conv).catch((err) =>
      this.logger.warn(
        `background markAsRead extras failed for ${conversationId}: ${err?.message || err}`,
      ),
    );
    return slim;
  }

  private async finishMarkAsRead(
    orgId: string,
    conv: { id: string; customerPhone: string | null },
  ) {
    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: { id: conv.id, unreadCount: 0 },
    });
    const providerInstanceId =
      await this.resolveConversationProviderInstanceId(conv.id);
    await this.whatsappInstances.markProviderChatRead({
      organizationId: orgId,
      conversationId: conv.id,
      customerPhone: conv.customerPhone,
      providerInstanceId,
    });
  }

  private async resolveConversationProviderInstanceId(
    conversationId: string,
  ): Promise<string | null> {
    const [row] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    const meta = (row?.metadata || {}) as Record<string, unknown>;
    const id =
      typeof meta.providerInstanceId === 'string'
        ? meta.providerInstanceId
        : '';
    return id.trim() || null;
  }

  async ensureEscalationAgentAssigned(
    orgId: string,
    conversationId: string,
    leadId: string | null,
  ): Promise<string | null> {
    // Called just before the customer handoff message, which names the owner. Escalation routing
    // rules must move the lead first, or the message names the old owner (pauseAi re-runs them
    // afterwards; a lead already with the rule's agent stays put, so nothing is applied twice).
    if (leadId) await this.leadRouting.onEscalated(orgId, leadId);

    const [conversation] = await this.db
      .select({ assignedUserId: conversations.assignedUserId })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);

    return this.ensureDefaultEscalationAgentAssigned(
      orgId,
      conversationId,
      leadId,
      conversation?.assignedUserId ?? null,
    );
  }

  async buildCustomerEscalationHandoffMessage(params: {
    orgId: string;
    conversationId: string;
    leadId?: string | null;
    customerName?: string | null;
    escalationReason?: string | null;
    extractedData?: Record<string, unknown>;
  }): Promise<string> {
    await this.ensureEscalationAgentAssigned(
      params.orgId,
      params.conversationId,
      params.leadId ?? null,
    );

    const [conversation] = await this.db
      .select({ assignedUserId: conversations.assignedUserId })
      .from(conversations)
      .where(eq(conversations.id, params.conversationId))
      .limit(1);

    let agentName: string | null = null;
    let agentWhatsapp: string | null = null;

    if (conversation?.assignedUserId) {
      const [agent] = await this.db
        .select({ name: users.name, profile: users.profile })
        .from(users)
        .where(eq(users.id, conversation.assignedUserId))
        .limit(1);
      agentName = agent?.name || null;
      const whatsapp = (agent?.profile as Record<string, unknown> | undefined)
        ?.whatsappNumber;
      agentWhatsapp = typeof whatsapp === 'string' ? whatsapp : null;
    }

    return buildEscalationHoldingMessage({
      customerName: params.customerName,
      agentName,
      agentWhatsapp,
      escalationReason: params.escalationReason,
      extractedData: params.extractedData,
    });
  }

  private async ensureDefaultEscalationAgentAssigned(
    orgId: string,
    conversationId: string,
    leadId: string | null,
    currentAssignedUserId: string | null,
  ): Promise<string | null> {
    // Already assigned → never steal the lead, even if they are outside the
    // escalation pool. Pool round-robin is only for unassigned chats.
    // Assignment changes must be manual.
    if (currentAssignedUserId) {
      await writeSyncedAssignees(this.db, {
        leadId,
        conversationId,
        assignee: currentAssignedUserId,
      });
      return currentAssignedUserId;
    }

    const pickedUserId =
      await this.escalationRouting.pickNextEscalationAgent(orgId);

    if (!pickedUserId) {
      return null;
    }

    let targetLeadId = leadId;
    if (!targetLeadId) {
      const [linkedLead] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.conversationId, conversationId),
            eq(leads.isOpen, true),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      targetLeadId = linkedLead?.id ?? null;
    }

    await writeSyncedAssignees(this.db, {
      leadId: targetLeadId,
      conversationId,
      assignee: pickedUserId,
    });

    if (targetLeadId) {
      await this.db.insert(leadActivities).values({
        organizationId: orgId,
        leadId: targetLeadId,
        type: 'assignment',
        description:
          'Assigned to escalation pool agent (unassigned at escalation)',
        metadata: {
          assignedUserId: pickedUserId,
          source: 'escalation_pool_assign',
        },
      });
    }

    return pickedUserId;
  }

  private async isPlaygroundConversation(
    conversationId: string,
  ): Promise<boolean> {
    const [latestMsg] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(1);

    return Boolean(
      latestMsg &&
      (latestMsg.metadata as any)?.providerInstanceId?.startsWith(
        'playground_instance_',
      ),
    );
  }

  /**
   * "What we know" for agent WhatsApp notifications: the lead's fields resolved through the org's
   * Lead Fields (facts, extracted_data, customer_data, ai_memory, record) + ai_memory.summary.
   */
  private async buildLeadContextSummary(leadId: string): Promise<string> {
    const [row] = await this.db
      .select({
        organizationId: leads.organizationId,
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
        facts: leadStates.facts,
        extractedData: leadStates.extractedData,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .where(eq(leads.id, leadId))
      .limit(1);
    if (!row) return '';
    return agentLeadSummaryText({
      facts: row.facts as Record<string, unknown> | null,
      extractedData: row.extractedData as Record<string, unknown> | null,
      customerData: row.customerData as Record<string, unknown> | null,
      aiMemory: row.aiMemory as Record<string, unknown> | null,
      record: row,
      index: await this.leadFields?.index(row.organizationId),
    });
  }

  private buildActionCardUrl(leadId: string, agentId: string): string {
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    return `${frontendUrl}/f/${leadId}?agentId=${agentId}`;
  }

  /**
   * AI Agent on for this member (rule 12, one owner per event): the assistant listener then owns
   * the in-app toast / push for handoffs and paused-chat replies; the WhatsApp ping stays here.
   */
  private async memberHasAiAgent(orgId: string, userId: string | null | undefined): Promise<boolean> {
    if (!userId) return false;
    try {
      const [m] = await this.db
        .select({ settings: organizationMemberships.settings, blockedAt: organizationMemberships.blockedAt })
        .from(organizationMemberships)
        .where(and(eq(organizationMemberships.organizationId, orgId), eq(organizationMemberships.userId, userId)))
        .limit(1);
      if (!m || m.blockedAt) return false;
      const app = (m.settings as Record<string, unknown> | null)?.app as Record<string, unknown> | undefined;
      return app?.aiAgent !== false;
    } catch {
      return false;
    }
  }

  /** The chat with the AI panel / sheet open (web `&agent=1`; the phone maps the same link). */
  private buildAgentChatDeepLink(conversationId: string): string {
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
    return `${frontendUrl}/dashboard/inbox?conversation=${conversationId}&agent=1`;
  }

  /** Latest open task on the lead (the escalation task `onEscalationPaused` just made, when any). */
  private async latestOpenTaskId(orgId: string, leadId: string): Promise<string | null> {
    try {
      const rows = (await this.db.execute(sql`
        SELECT id FROM tasks WHERE organization_id = ${orgId} AND lead_id = ${leadId} AND deleted_at IS NULL
          AND status IN ('todo','in_progress') ORDER BY created_at DESC LIMIT 1
      `)) as unknown as Array<{ id: string }>;
      return rows[0]?.id ?? null;
    } catch {
      return null;
    }
  }

  /** Lead context pack (spec §3.2): the member's send makes the cached pack stale. */
  private emitPackInvalidate(orgId: string, conversationId: string, leadId: string | null, reason: AssistantPackInvalidateEvent['reason']) {
    const evt: AssistantPackInvalidateEvent = { organizationId: orgId, leadId, conversationId, reason };
    this.events?.emit(ASSISTANT_PACK_INVALIDATE_EVENT, evt);
  }

  private formatRecentChatLine(senderType: string, content: string): string {
    const text = parseOutboundMessageText(content).slice(0, 120);
    const label =
      senderType === 'customer'
        ? 'Customer'
        : senderType === 'ai'
          ? 'AI'
          : senderType === 'user'
            ? 'Agent'
            : 'System';
    return `${label}: ${text}`;
  }

  private buildLabeledSummary(
    extractedData: Record<string, unknown>,
  ): { label: string; value: string }[] {
    return Object.entries(extractedData)
      .filter(
        ([k, v]) =>
          v != null &&
          v !== '' &&
          !k.includes('confidence') &&
          k !== 'last_updated',
      )
      .map(([field, value]) => ({
        label: field.replace(/_/g, ' '),
        value:
          value !== null && typeof value === 'object'
            ? JSON.stringify(value)
            : typeof value === 'string' ||
                typeof value === 'number' ||
                typeof value === 'boolean'
              ? String(value)
              : JSON.stringify(value),
      }));
  }

  /** Name / phone / city / timeline / quantity / budget from the org's Lead Fields (roles). */
  private async leadDetailsForAgentMessage(orgId: string, leadId: string) {
    if (!this.leadFields) return null;
    try {
      const fields = await this.leadFields.resolvedFieldsForLead(orgId, leadId);
      const usable = fields.filter((f) => f.value !== '__DECLINED__' && f.value !== '__NOT_RELEVANT__');
      const byStorage = (st: string) => usable.find((f) => f.storage === st)?.display || null;
      const byRole = (role: string) => usable.find((f) => f.role === role)?.display || null;
      return {
        name: byStorage('name'),
        phone: byStorage('phone'),
        city: byRole('city'),
        timeline: byRole('timeline'),
        quantity: byRole('quantity'),
        budget: byRole('budget'),
      };
    } catch {
      return null;
    }
  }

  private async gatherAgentNotificationContext(params: {
    orgId: string;
    conversationId: string;
    leadId: string;
    assignedUserId: string;
    humanDiagnosis?: HumanDiagnosis | null;
    escalationCategory?: EscalationCategory | null;
    pauseReason?: string | null;
    pausedAt?: Date | null;
  }) {
    const {
      orgId,
      conversationId,
      leadId,
      assignedUserId,
      humanDiagnosis,
      escalationCategory,
      pauseReason,
      pausedAt,
    } = params;

    const [lead] = await this.db
      .select({
        name: leads.name,
        stageId: leads.stageId,
        phone: leads.phone,
      })
      .from(leads)
      .where(eq(leads.id, leadId))
      .limit(1);

    const [conversation] = await this.db
      .select({
        customerPhone: conversations.customerPhone,
        aiPauseReason: conversations.aiPauseReason,
        aiPausedAt: conversations.aiPausedAt,
      })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    const recentMessages = await this.db
      .select({
        senderType: messages.senderType,
        content: messages.content,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          eq(messages.isInternal, false),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(8);

    const chronological = [...recentMessages].reverse();
    const lastCustomer = chronological
      .filter((m) => m.senderType === 'customer')
      .at(-1);

    const { leadState } =
      await this.runtimeStateService.loadRuntimeState(leadId);
    const labeledSummary = this.buildLabeledSummary(
      leadState?.extractedData || {},
    );

    let stageName: string | null = null;
    if (lead?.stageId) {
      const [stage] = await this.db
        .select({ name: leadStages.name })
        .from(leadStages)
        .where(eq(leadStages.id, lead.stageId))
        .limit(1);
      stageName = stage?.name || null;
    }

    const [agentUser] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, assignedUserId))
      .limit(1);

    const { channel, channelName } = await this.resolveConversationChannel(
      orgId,
      conversationId,
    );

    const frontendUrl = await orgAppUrl(orgId);
    const customerPhone = conversation?.customerPhone || null;
    const waMeUrl = resolveCustomerWaMeUrl(
      channel,
      customerPhone,
      lead?.phone || null,
      leadState?.extractedData || {},
    ).url;

    return {
      leadName: lead?.name || 'Lead',
      humanDiagnosis,
      escalationCategory,
      pauseReason: pauseReason || conversation?.aiPauseReason || null,
      pausedAt: pausedAt || conversation?.aiPausedAt || null,
      lastCustomerMessage: lastCustomer
        ? parseOutboundMessageText(lastCustomer.content)
        : null,
      lastCustomerMessageAt: lastCustomer?.createdAt || null,
      recentChatLines: chronological.map((m) =>
        this.formatRecentChatLine(m.senderType, m.content),
      ),
      labeledSummary,
      leadDetails: await this.leadDetailsForAgentMessage(params.orgId, leadId),
      stageName,
      agentName: agentUser?.name || null,
      waMeUrl,
      channel,
      channelName,
      inboxDeepLink: `${frontendUrl}/dashboard/inbox?conversationId=${conversationId}`,
    };
  }

  /**
   * Resolves the active send channel (whatsapp/instagram/messenger) from the
   * latest non-failed instance-bearing message. A WhatsApp send wins over
   * later failed Instagram/Messenger dumps.
   */
  async resolveConversationChannel(
    orgId: string,
    conversationId: string,
  ): Promise<{ channel: string; channelName: string | null }> {
    const instanceMap = await this.loadInstanceMap(orgId);
    const [lastSend] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          sql`coalesce(${messages.metadata}->>'providerInstanceId', '') <> ''`,
          sql`lower(coalesce(${messages.metadata}->>'deliveryStatus', '')) <> 'failed'`,
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    if (lastSend?.metadata) {
      const resolved = resolveChannelFromInstance(
        instanceMap,
        (lastSend.metadata as any)?.providerInstanceId,
        lastSend.metadata as any,
      );
      return { channel: resolved.channel, channelName: resolved.channelName };
    }

    const [lastCustomerMsg] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'customer'),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const resolved = resolveChannelFromInstance(
      instanceMap,
      (lastCustomerMsg?.metadata as any)?.providerInstanceId,
      (lastCustomerMsg?.metadata as any) || {},
    );
    return {
      channel: resolved.lastInstanceId ? resolved.channel : 'whatsapp',
      channelName: resolved.channelName || null,
    };
  }

  private async sendAgentWhatsAppNotification(
    orgId: string,
    agentPhone: string,
    messageText: string,
  ): Promise<void> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (
      !isAgentWhatsAppNotificationsEnabled(
        (org?.settings as Record<string, unknown>) || {},
      )
    ) {
      return;
    }

    const [notifier] = await this.db
      .select({
        providerInstanceId: whatsappInstances.providerInstanceId,
        provider: whatsappInstances.provider,
        metadata: whatsappInstances.metadata,
      })
      .from(whatsappInstances)
      .where(
        and(
          eq(whatsappInstances.organizationId, orgId),
          eq(whatsappInstances.isDefaultAgentNotifier, true),
        ),
      )
      .limit(1);

    if (!notifier) return;

    await this.outboundQueue.add('send-message', {
      isAgentNotification: true,
      providerInstanceId: notifier.providerInstanceId,
      provider: notifier.provider,
      apiKey: notifier.metadata,
      to: agentPhone,
      type: 'text',
      text: messageText,
      organizationId: orgId,
    });
  }

  async sendAgentEscalationReminder(
    orgId: string,
    params: {
      type: 'urgent' | 'stale';
      conversationId: string;
      leadId: string;
      leadName: string;
      oneLineReason?: string;
      pausedAt?: Date;
      silentSince?: Date | null;
      reminderCount?: number;
    },
  ): Promise<void> {
    const [conversation] = await this.db
      .select({
        id: conversations.id,
        assignedUserId: conversations.assignedUserId,
        customerPhone: conversations.customerPhone,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, params.conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);

    if (!conversation) return;

    const assignedUserId = await this.ensureDefaultEscalationAgentAssigned(
      orgId,
      params.conversationId,
      params.leadId,
      conversation.assignedUserId,
    );
    if (!assignedUserId) return;

    const [agent] = await this.db
      .select({ profile: users.profile })
      .from(users)
      .where(eq(users.id, assignedUserId))
      .limit(1);
    const agentPhone = agent?.profile?.whatsappNumber;
    if (!agentPhone) return;

    const actionCardUrl = this.buildActionCardUrl(
      params.leadId,
      assignedUserId,
    );
    const waMeUrl = resolveCustomerWaMeUrl(
      'whatsapp',
      conversation.customerPhone,
      null,
      null,
    ).url;

    const messageText =
      params.type === 'urgent'
        ? buildAgentUrgentReminderPayload({
            leadName: params.leadName,
            oneLineEscalationReason:
              params.oneLineReason || 'Customer needs a reply',
            pausedFor: formatHumanDuration(params.pausedAt),
            actionCardUrl,
            waMeUrl,
            reminderCount: params.reminderCount,
          })
        : buildAgentStaleFollowUpPayload({
            leadName: params.leadName,
            silentFor: formatHumanDuration(params.silentSince),
            actionCardUrl,
            waMeUrl,
          });

    await this.sendAgentWhatsAppNotification(orgId, agentPhone, messageText);

    await this.db.insert(leadActivities).values({
      organizationId: orgId,
      leadId: params.leadId,
      type:
        params.type === 'urgent'
          ? 'escalation_reminder_urgent'
          : 'escalation_reminder_stale',
      description:
        params.type === 'urgent'
          ? 'Proactive agent reminder — no customer-facing reply yet'
          : `Stale follow-up — customer silent since agent reply (${formatHumanDuration(params.silentSince)})`,
    });
  }

  private async getEscalationReminderDelays(orgId: string) {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const sla = resolveEscalationSla(
      (org?.settings as Record<string, unknown>) || {},
    );
    return {
      urgentMs: sla.urgentReminderMinutes * 60 * 1000,
      staleMs: sla.staleReminderHours * 60 * 60 * 1000,
    };
  }

  private reminderJobData(
    orgId: string,
    conversationId: string,
    leadId: string,
    customSnoozeUntil?: string,
  ) {
    return { organizationId: orgId, conversationId, leadId, customSnoozeUntil };
  }

  /** Open deal if present, else conversation.activeLeadId, else latest lead on the thread. */
  private async resolveThreadLead(
    orgId: string,
    conversationId: string,
    activeLeadId?: string | null,
  ): Promise<{ id: string } | null> {
    const [openLead] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          eq(leads.organizationId, orgId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    if (openLead) return openLead;

    if (activeLeadId) {
      const [active] = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.id, activeLeadId),
            eq(leads.organizationId, orgId),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      if (active) return active;
    }

    const [latest] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.organizationId, orgId),
          isNull(leads.deletedAt),
        ),
      )
      .orderBy(desc(leads.dealSequence), desc(leads.updatedAt))
      .limit(1);
    return latest || null;
  }

  private async syncEscalationRemindersOnPause(
    orgId: string,
    conversationId: string,
    leadId: string | null,
    aiStatus: string,
  ): Promise<void> {
    if (
      !leadId ||
      (aiStatus !== 'paused_by_system' && aiStatus !== 'paused_by_human')
    ) {
      return;
    }
    if (await this.isPlaygroundConversation(conversationId)) return;

    const delays = await this.getEscalationReminderDelays(orgId);
    await this.escalationReminders.onEscalationPaused(
      this.reminderJobData(orgId, conversationId, leadId),
      delays.urgentMs,
    );
  }

  async syncAgentCustomerFacingAction(
    orgId: string,
    conversationId: string,
    leadId: string,
    customStaleDelayMs?: number,
    customSnoozeUntil?: string,
  ): Promise<void> {
    const delays = await this.getEscalationReminderDelays(orgId);
    await this.escalationReminders.onAgentCustomerFacingAction(
      this.reminderJobData(orgId, conversationId, leadId, customSnoozeUntil),
      customStaleDelayMs !== undefined ? customStaleDelayMs : delays.staleMs,
    );
  }

  /**
   * When an agent schedules a future NFD, push the stale-reminder job out to
   * that datetime so Tasks stay quiet until the follow-up day.
   */
  async syncStaleReminderToDueAt(
    orgId: string,
    conversationId: string | null | undefined,
    leadId: string,
    dueAt: Date,
  ): Promise<void> {
    if (!conversationId) return;
    const [conv] = await this.db
      .select({ aiStatus: conversations.aiStatus })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);
    if (
      !conv ||
      (conv.aiStatus !== 'paused_by_system' &&
        conv.aiStatus !== 'paused_by_human')
    ) {
      return;
    }
    const delayMs = Math.max(0, dueAt.getTime() - Date.now());
    await this.syncAgentCustomerFacingAction(
      orgId,
      conversationId,
      leadId,
      delayMs,
      dueAt.toISOString(),
    );
  }

  /**
   * Hold the paused-chat ping while the customer's picture downloads; the media-settled event (or a
   * 3-minute in-process fallback) runs it again with the stored photo. False = could not park, so
   * the caller pings as before.
   */
  private async parkReplyNotifyUntilMediaSettles(
    orgId: string,
    conversationId: string,
    message: string,
  ): Promise<boolean> {
    const parked = await this.redisService
      .setIfNotExists(
        `${REPLY_NOTIFY_MEDIA_KEY}:${conversationId}`,
        JSON.stringify({ orgId, message }),
        15 * 60,
      )
      .catch(() => false);
    if (!parked) return false;
    setTimeout(() => {
      void this.releaseParkedReplyNotify(conversationId);
    }, 3 * 60 * 1000).unref?.();
    return true;
  }

  @OnEvent(INBOUND_MEDIA_SETTLED_EVENT, { async: true })
  async onInboundMediaSettledNotify(evt: { conversationId: string }): Promise<void> {
    await this.releaseParkedReplyNotify(evt.conversationId);
  }

  private async releaseParkedReplyNotify(conversationId: string): Promise<void> {
    try {
      const key = `${REPLY_NOTIFY_MEDIA_KEY}:${conversationId}`;
      const raw = await this.redisService.get(key);
      // Whoever deletes the key owns the ping (event, fallback timer or another instance).
      if (!raw || !(await this.redisService.del(key))) return;
      const { orgId, message } = JSON.parse(raw) as { orgId: string; message: string };
      await this.notifyAgentCustomerReplyWhilePaused(orgId, conversationId, message, {
        mediaSettled: true,
      });
    } catch (err) {
      this.logger.warn(`Parked customer-reply ping failed for ${conversationId}: ${err}`);
    }
  }

  /**
   * A customer message arrived on a chat the AI is not answering: schedule the team-late takeover
   * check (escalation-reminder.processor.ts decides — setting off, team replied, stop label…).
   */
  async scheduleTeamLateTakeoverOnInbound(orgId: string, conversationId: string): Promise<void> {
    if (await this.isPlaygroundConversation(conversationId)) return;
    const [lead] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, orgId),
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);
    if (!lead) return;
    await this.escalationReminders.scheduleTeamLateTakeover(
      this.reminderJobData(orgId, conversationId, lead.id),
    );
  }

  async notifyAgentCustomerReplyWhilePaused(
    orgId: string,
    conversationId: string,
    newCustomerMessage: string,
    opts?: { mediaSettled?: boolean },
  ): Promise<void> {
    const [conversation] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (!conversation) return;

    // Inbox-reply auto-pause window: the agent just took over. Send a light
    // "customer replied" ping (decision: notify, but keep paused) — WITHOUT the
    // escalation task/reminder machinery, since this isn't an escalation.
    if (conversation.aiAutoResumeAt) {
      await this.notifyAgentReplyDuringAutoPause(
        orgId,
        conversation,
        newCustomerMessage,
      );
      return;
    }

    if (
      conversation.aiStatus !== 'paused_by_system' &&
      conversation.aiStatus !== 'paused_by_human'
    ) {
      return;
    }

    if (await this.isPlaygroundConversation(conversationId)) {
      return;
    }

    const [lead] = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        phone: leads.phone,
        assignedUserId: leads.assignedUserId,
        deletedAt: leads.deletedAt,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, orgId),
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead) return;

    if (
      isOptOutPause(conversation.aiPauseReason) ||
      isCustomerOptOutMessage(newCustomerMessage)
    ) {
      return;
    }

    // Same gate as the paused-chat task: a stop label (Vendor, Junk…), an ignored customer type,
    // a greeting / forward card or a bare "🙏" gives the agent nothing to do — so no WhatsApp
    // ping, no in-app alert and no 30-min urgent reminders either (the task path only logs the
    // skip). Before this a supplier's daily good-morning card pinged the agent twice an hour
    // although no task was made. A picture still downloading keeps the old behaviour.
    const gate = await this.escalationTasks
      .evaluatePausedReply(orgId, conversationId)
      .catch(() => null);
    // Picture still downloading: decide once it is in (a greeting card then pings nobody).
    if (
      gate?.reason === AWAITING_MEDIA &&
      !opts?.mediaSettled &&
      (await this.parkReplyNotifyUntilMediaSettles(orgId, conversationId, newCustomerMessage))
    ) {
      return;
    }
    if (gate && !gate.create && gate.reason !== AWAITING_MEDIA) {
      await this.escalationTasks
        .onCustomerReplyWhilePaused({
          organizationId: orgId,
          leadId: lead.id,
          conversationId,
          assignedUserId: conversation.assignedUserId ?? lead.assignedUserId,
          leadName: lead.name || 'Lead',
          reason: conversation.aiPauseReason || undefined,
          escalationCategory: conversation.escalationCategory,
        })
        .catch(() => undefined);
      return;
    }

    const assignedUserId = await this.ensureDefaultEscalationAgentAssigned(
      orgId,
      conversationId,
      lead.id,
      conversation.assignedUserId ?? lead.assignedUserId,
    );

    if (!assignedUserId) return;

    // In-app/socket/WA spam guard: one ping per conversation window while paused.
    // Webhook retries + missing message ids used to fire 20+ identical toasts.
    const IN_APP_THROTTLE_MS = 5 * 60 * 1000;
    const throttleKey = `customer_reply_notify:${orgId}:${conversationId}`;
    const claimedNotify = await this.redisService.setIfNotExists(
      throttleKey,
      '1',
      Math.ceil(IN_APP_THROTTLE_MS / 1000),
    );
    if (!claimedNotify) {
      try {
        await this.ensureTaskOnCustomerReplyWhilePaused({
          orgId,
          conversationId,
          leadId: lead.id,
          leadName: lead.name || 'Lead',
          assignedUserId,
          pauseReason: conversation.aiPauseReason,
          escalationCategory: conversation.escalationCategory,
        });
        await this.agentNotifyActivity.logCustomerReplyNotify({
          organizationId: orgId,
          leadId: lead.id,
          agentUserId: assignedUserId,
          actionCardUrl: this.buildActionCardUrl(lead.id, assignedUserId),
          deliveryStatus: 'sent',
        });
      } catch {
        // best-effort ping count bump
      }
      return;
    }

    const humanDiagnosis = this.escalationDiagnosis.buildDiagnosis({
      pauseReason: conversation.aiPauseReason || undefined,
      category: conversation.escalationCategory as EscalationCategory,
    });

    const oneLineReason =
      humanDiagnosis?.detail ||
      conversation.aiPauseReason ||
      'Customer needs a reply';

    const actionCardUrl = this.buildActionCardUrl(lead.id, assignedUserId);
    // The bell row + phone push, the org event, the WhatsApp ping and the reminders always go out;
    // with the agent on, the assistant nudge (`assistant.customer_wrote`) is the assignee's in-app toast.
    const delivery = customerReplyInlineDelivery(await this.memberHasAiAgent(orgId, assignedUserId));

    const [agent] = await this.db
      .select({ profile: users.profile })
      .from(users)
      .where(eq(users.id, assignedUserId))
      .limit(1);
    const agentPhone = agent?.profile?.whatsappNumber;

    if (agentPhone) {
      const { channel, channelName } = await this.resolveConversationChannel(
        orgId,
        conversationId,
      );
      const waMeUrl = resolveCustomerWaMeUrl(
        channel,
        conversation.customerPhone,
        lead.phone || null,
        null,
      ).url;

      const messageText = buildAgentFollowUpWhatsAppPayload({
        leadName: lead.name || 'Lead',
        newCustomerMessage: parseOutboundMessageText(newCustomerMessage).slice(
          0,
          200,
        ),
        oneLineEscalationReason: oneLineReason,
        actionCardUrl,
        waMeUrl,
        channel,
        channelName,
      });

      await this.sendAgentWhatsAppNotification(orgId, agentPhone, messageText);
    }

    if (delivery.inAppNotification) {
      try {
        await this.notificationsService.createNotification(
          orgId,
          assignedUserId,
          `💬 ${lead.name} replied`,
          `"${parseOutboundMessageText(newCustomerMessage).slice(0, 80)}"`,
          'workflow_alert',
          {
            conversationId,
            customerPhone: conversation.customerPhone,
            leadName: lead.name,
            leadId: lead.id,
            reason: oneLineReason,
            title: `${lead.name} replied (AI paused)`,
            humanSummary: oneLineReason,
            cta: 'action_card',
            actionCardUrl,
          },
        );
      } catch (err) {
        this.logger.error(
          `Failed to create follow-up notification for conversation ${conversationId}: ${err}`,
        );
      }
    }
    if (delivery.inAppToast) {
      this.realtimeGateway.emitToOrganization(orgId, 'ai_escalation', {
        conversationId,
        customerPhone: conversation.customerPhone,
        leadName: lead.name,
        leadId: lead.id,
        reason: oneLineReason,
        title: `💬 ${lead.name} replied (AI paused)`,
        humanSummary: oneLineReason,
        cta: 'action_card',
        actionCardUrl,
        // The assistant nudge already toasts this member (clients skip their own toast for them).
        assistantNudgeUserId: delivery.assistantNudgesAssignee ? assignedUserId : null,
        timestamp: new Date().toISOString(),
      });
    }

    const delays = await this.getEscalationReminderDelays(orgId);
    await this.escalationReminders.onCustomerMessageWhilePaused(
      this.reminderJobData(orgId, conversationId, lead.id),
      delays.urgentMs,
    );

    const deliveryStatus = agentPhone ? 'sent' : 'skipped_no_phone';
    try {
      await this.agentNotifyActivity.logCustomerReplyNotify({
        organizationId: orgId,
        leadId: lead.id,
        agentUserId: assignedUserId,
        actionCardUrl,
        deliveryStatus,
      });
      await this.ensureTaskOnCustomerReplyWhilePaused({
        orgId,
        conversationId,
        leadId: lead.id,
        leadName: lead.name || 'Lead',
        assignedUserId,
        pauseReason: conversation.aiPauseReason,
        escalationCategory: conversation.escalationCategory,
      });
    } catch (err) {
      this.logger.warn(`Customer reply notify log failed: ${err}`);
    }
  }

  private async ensureTaskOnCustomerReplyWhilePaused(params: {
    orgId: string;
    conversationId: string;
    leadId: string;
    leadName: string;
    assignedUserId: string;
    pauseReason?: string | null;
    escalationCategory?: string | null;
  }): Promise<void> {
    await this.escalationTasks.onCustomerReplyWhilePaused({
      organizationId: params.orgId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      assignedUserId: params.assignedUserId,
      leadName: params.leadName,
      reason:
        params.pauseReason ||
        'Customer replied while AI paused — agent action needed',
      escalationCategory: params.escalationCategory || null,
    });
  }

  /**
   * Auto-lost / 24h-window pauses must not mute a customer who writes back.
   * Resume AI without replaying here — the inbound aggregation job sends the reply.
   * Returns true if the conversation is now active.
   */
  async liftSilenceMuteOnCustomerReturn(
    orgId: string,
    conversationId: string,
  ): Promise<boolean> {
    const [conversation] = await this.db
      .select({
        aiStatus: conversations.aiStatus,
        aiPauseReason: conversations.aiPauseReason,
        escalationCategory: conversations.escalationCategory,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (!conversation) return false;
    if (conversation.aiStatus === 'active') return true;
    if (
      conversation.aiStatus !== 'paused_by_system' &&
      conversation.aiStatus !== 'paused_by_human'
    ) {
      return false;
    }
    if (
      !isSilenceMutePause({
        escalationCategory: conversation.escalationCategory,
        aiPauseReason: conversation.aiPauseReason,
      })
    ) {
      return false;
    }

    try {
      await this.resumeAi(orgId, 'system', conversationId, {
        force: true,
        triggerAi: false,
        skipMessageReplay: true,
        skipTaskComplete: true,
      });
      this.logger.log(
        `Lifted silence mute on customer return for conversation ${conversationId} (was ${conversation.escalationCategory || conversation.aiPauseReason})`,
      );
      return true;
    } catch (err) {
      this.logger.warn(
        `Could not lift silence mute for ${conversationId}: ${err}`,
      );
      return false;
    }
  }

  private async notifyAgentsForAttention(params: {
    orgId: string;
    conversationId: string;
    customerPhone?: string | null;
    assignedUserId?: string | null;
    leadId: string | null;
    leadName: string;
    reason: string;
    kind: 'escalation' | 'review';
    humanDiagnosis?: HumanDiagnosis | null;
    escalationCategory?: EscalationCategory | null;
    /** Escalation start only (not reminders / renotify): Lead Routing Rules may pick the agent. */
    routeByRules?: boolean;
  }): Promise<string | null> {
    const {
      orgId,
      conversationId,
      customerPhone,
      leadId,
      leadName,
      reason,
      kind,
      humanDiagnosis,
      escalationCategory,
    } = params;

    let currentAssignee = params.assignedUserId ?? null;
    if (params.routeByRules && kind === 'escalation' && leadId) {
      const routed = await this.leadRouting.onEscalated(orgId, leadId);
      if (routed) currentAssignee = routed;
    }

    const finalAssignedUserId = await this.ensureDefaultEscalationAgentAssigned(
      orgId,
      conversationId,
      leadId,
      currentAssignee,
    );

    const socketEvent =
      kind === 'review' ? 'lead_review_required' : 'ai_escalation';

    const humanTitle =
      humanDiagnosis?.title ||
      (escalationCategory === 'stall'
        ? `Process stalled — ${leadName}`
        : `${leadName} needs attention`);
    const humanSummary = humanDiagnosis?.detail || reason;
    const cta =
      kind === 'review'
        ? 'reviews'
        : humanDiagnosis?.cta === 'reviews'
          ? 'inbox'
          : humanDiagnosis?.cta || 'action_card';

    let actionCardUrl: string | null = null;

    if (finalAssignedUserId && leadId) {
      actionCardUrl = this.buildActionCardUrl(leadId, finalAssignedUserId);
    }
    // AI Agent on for the assignee: the brief + "Open with AI" go inside the handoff card as well;
    // the assignee's bell row + phone push stay (a dedupe-skipped handoff, an expired WatchItem or a
    // lead-less escalation must still reach them).
    const assigneeHasAgent = kind === 'escalation' && (await this.memberHasAiAgent(orgId, finalAssignedUserId));

    this.realtimeGateway.emitToOrganization(orgId, socketEvent, {
      conversationId,
      customerPhone,
      leadName,
      reason,
      leadId,
      timestamp: new Date().toISOString(),
      title: humanTitle,
      category: escalationCategory || humanDiagnosis?.category || 'stall',
      humanSummary,
      cta,
      actionCardUrl,
    });

    const isPlayground = await this.isPlaygroundConversation(conversationId);

    if (finalAssignedUserId && leadId && !isPlayground) {
      const [agent] = await this.db
        .select({ profile: users.profile })
        .from(users)
        .where(eq(users.id, finalAssignedUserId))
        .limit(1);
      const agentPhone = agent?.profile?.whatsappNumber;

      if (agentPhone && actionCardUrl) {
        const [conversation] = await this.db
          .select({
            aiPauseReason: conversations.aiPauseReason,
            aiPausedAt: conversations.aiPausedAt,
          })
          .from(conversations)
          .where(eq(conversations.id, conversationId))
          .limit(1);

        const context = await this.gatherAgentNotificationContext({
          orgId,
          conversationId,
          leadId,
          assignedUserId: finalAssignedUserId,
          humanDiagnosis,
          escalationCategory,
          pauseReason: conversation?.aiPauseReason || reason,
          pausedAt: conversation?.aiPausedAt || null,
        });

        const brief =
          kind === 'escalation'
            ? await this.handoffBriefFor(orgId, leadId, context.lastCustomerMessage ?? null, humanDiagnosis?.detail || reason)
            : null;
        const messageText = buildAgentEscalationWhatsAppPayload({
          ...context,
          actionCardUrl,
          brief,
          agentDeepLink: assigneeHasAgent ? this.buildAgentChatDeepLink(conversationId) : null,
        });

        await this.sendAgentWhatsAppNotification(
          orgId,
          agentPhone,
          messageText,
        );
      }

      if (leadId && kind === 'escalation') {
        try {
          await this.agentNotifyActivity.logEscalationNotify({
            organizationId: orgId,
            leadId,
            agentUserId: finalAssignedUserId,
            actionCardUrl,
            deliveryStatus: agentPhone ? 'sent' : 'skipped_no_phone',
          });
        } catch (err) {
          this.logger.warn(`Escalation notify log failed: ${err}`);
        }
      }
    }

    try {
      const notifyUserIds: string[] = [];
      if (finalAssignedUserId) {
        notifyUserIds.push(finalAssignedUserId);
      }

      const admins = await this.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, orgId),
            or(
              eq(organizationMemberships.role, 'owner'),
              eq(organizationMemberships.role, 'admin'),
              eq(organizationMemberships.role, 'manager'),
            ),
          ),
        );

      for (const admin of admins) {
        if (!notifyUserIds.includes(admin.userId)) {
          notifyUserIds.push(admin.userId);
        }
      }

      const notificationTitle =
        kind === 'review' ? '📋 Lead Review Required' : humanTitle;
      const notificationContent =
        kind === 'review'
          ? `${leadName} needs review: ${humanSummary}`
          : `${leadName}: ${humanSummary}`;

      for (const targetUserId of notifyUserIds) {
        await this.notificationsService.createNotification(
          orgId,
          targetUserId,
          notificationTitle,
          notificationContent,
          'workflow_alert',
          {
            conversationId,
            customerPhone,
            leadName,
            leadId,
            reason: humanSummary,
            reviewRequired: kind === 'review',
            title: humanTitle,
            category: escalationCategory || humanDiagnosis?.category,
            humanSummary,
            cta,
            actionCardUrl,
          },
          // In-app bell for owners/admins; device push only for the assignee.
          { push: targetUserId === finalAssignedUserId },
        );
      }
    } catch (err) {
      this.logger.error(
        `Failed to create persistent notifications for ${kind}: ${err}`,
      );
    }

    return finalAssignedUserId ?? null;
  }

  /**
   * The two-line brief for the escalation WhatsApp card: the task's model brief when it is already
   * there (`metadata.agentBrief`), else rule-only from the last customer message. No LLM here.
   */
  private async handoffBriefFor(
    orgId: string,
    leadId: string,
    lastCustomerMessage: string | null,
    reason: string,
  ): Promise<{ customerSaid: string | null; agentShould: string | null; suggestedReply: string | null }> {
    try {
      const rows = (await this.db.execute(sql`
        SELECT metadata->'agentBrief' AS brief FROM tasks
        WHERE organization_id = ${orgId} AND lead_id = ${leadId} AND deleted_at IS NULL AND status IN ('todo','in_progress')
        ORDER BY created_at DESC LIMIT 1
      `)) as unknown as Array<{ brief: Record<string, unknown> | null }>;
      const b = rows[0]?.brief;
      if (b && typeof b === 'object' && b.customerSaid && b.agentShould) {
        return {
          customerSaid: String(b.customerSaid),
          agentShould: String(b.agentShould),
          suggestedReply: b.suggestedReply ? String(b.suggestedReply) : null,
        };
      }
    } catch {
      /* rule-only below */
    }
    const said = (lastCustomerMessage || '').replace(/\s+/g, ' ').trim();
    return {
      customerSaid: said ? said.slice(0, 200) : null,
      agentShould: `Read the last message and reply yourself (${reason.slice(0, 80)})`,
      suggestedReply: null,
    };
  }

  async renotifyEscalationAgent(
    orgId: string,
    performedById: string,
    leadId: string,
  ): Promise<{ success: true; message: string; agentName: string | null }> {
    const [lead] = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, orgId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead?.conversationId) {
      throw new NotFoundException('Lead or conversation not found');
    }

    const [conversation] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, lead.conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    if (
      conversation.aiStatus !== 'paused_by_system' &&
      conversation.aiStatus !== 'paused_by_human'
    ) {
      throw new BadRequestException(
        'This lead is not paused — re-notify is only for active escalations.',
      );
    }

    const assignedUserId = await this.ensureDefaultEscalationAgentAssigned(
      orgId,
      conversation.id,
      lead.id,
      lead.assignedUserId ?? conversation.assignedUserId,
    );

    if (!assignedUserId) {
      throw new BadRequestException(
        'No agent assigned. Select an agent from the dropdown first.',
      );
    }

    const humanDiagnosis = this.escalationDiagnosis.buildDiagnosis({
      pauseReason: conversation.aiPauseReason || undefined,
      category:
        (conversation.escalationCategory as EscalationCategory) || undefined,
    });

    const reason =
      conversation.escalationReason ||
      conversation.aiPauseReason ||
      'Owner requested agent follow-up on this escalation';

    await this.notifyAgentsForAttention({
      orgId,
      conversationId: conversation.id,
      customerPhone: conversation.customerPhone,
      assignedUserId,
      leadId: lead.id,
      leadName: lead.name || 'Lead',
      reason,
      kind: 'escalation',
      humanDiagnosis,
      escalationCategory:
        (conversation.escalationCategory as EscalationCategory) || null,
    });
    // AI Agent: renotify is a reminder on the existing handoff WatchItem, never a second handoff.
    if (await this.memberHasAiAgent(orgId, assignedUserId)) {
      const remind: AssistantHandoffRemindEvent = { organizationId: orgId, conversationId: conversation.id, assignedUserId };
      this.events?.emit(ASSISTANT_HANDOFF_REMIND_EVENT, remind);
    }

    await this.db.insert(leadActivities).values({
      organizationId: orgId,
      leadId: lead.id,
      type: 'escalation_manual_renotify',
      description:
        'Owner manually re-notified assigned agent via WhatsApp (rich escalation message + Action Card)',
      performedById,
      metadata: { agentUserId: assignedUserId, channel: 'whatsapp' },
    });

    const [agent] = await this.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, assignedUserId))
      .limit(1);

    return {
      success: true,
      message: agent?.name
        ? `Rich WhatsApp escalation sent to ${agent.name}`
        : 'Agent notification sent',
      agentName: agent?.name || null,
    };
  }

  /**
   * @deprecated Process Diagnostics removed — stuck leads escalate via pauseAi only.
   * Kept as a no-op so any residual callers do not re-fill the pending_review queue.
   */
  async markLeadPendingReview(
    _orgId: string,
    _params: {
      conversationId: string;
      leadId?: string;
      reason: string;
    },
  ): Promise<void> {
    return;
  }

  /**
   * Reads the org-configurable inbox-reply auto-pause window (minutes) and
   * returns it in ms. Falls back to the 30-minute default.
   */
  private async getAgentReplyPauseMs(orgId: string): Promise<number> {
    try {
      const [org] = await this.db
        .select({ settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, orgId))
        .limit(1);
      const aiSettings = ((org?.settings as any)?.aiSettings || {}) as {
        agentReplyPauseMinutes?: number;
      };
      const mins = Number(aiSettings.agentReplyPauseMinutes);
      if (Number.isFinite(mins) && mins > 0) {
        return Math.round(mins * 60 * 1000);
      }
    } catch {
      /* fall through to default */
    }
    return DEFAULT_AGENT_REPLY_PAUSE_MS;
  }

  /**
   * Resolve channel AI mode from the conversation's latest message metadata.
   * Used to skip soft-pause / auto-resume on passive/disabled instances.
   */
  private async resolveConversationInstanceAiMode(
    conversationId: string,
  ): Promise<'active' | 'passive' | 'disabled'> {
    const [lastMsg] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    const providerInstanceId = (
      lastMsg?.metadata as { providerInstanceId?: string } | null
    )?.providerInstanceId;
    return resolveInstanceAiMode(this.dbService, providerInstanceId);
  }

  /**
   * Clear a soft agent-reply / auto-resume pause without running AI.
   * Used when the channel cannot resume (passive/disabled) so the lead does
   * not linger in Escalations as needs-agent with no task.
   */
  private async clearSoftPauseWithoutAi(
    orgId: string,
    conversationId: string,
    note: string,
  ): Promise<void> {
    const [updated] = await this.db
      .update(conversations)
      .set({
        aiStatus: 'active',
        aiPausedAt: null,
        aiPausedBy: null,
        aiPauseReason: null,
        aiAutoResumeAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          eq(conversations.aiStatus, 'paused_by_human'),
        ),
      )
      .returning();

    if (!updated) return;

    await this.aiAutoResume.cancel(conversationId).catch(() => undefined);

    const [lead] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (lead) {
      await this.db.insert(leadActivities).values({
        organizationId: orgId,
        leadId: lead.id,
        type: 'ai_resumed',
        description: note,
        performedById: null,
      });
      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id: lead.id,
        aiStatus: 'active',
      });
    }

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updated,
    });
  }

  /**
   * Lightweight AI pause triggered when a human agent replies from the inbox
   * while the AI is active. This is NOT an escalation — it creates no escalation
   * task and no agent alert. `aiAutoResumeAt` is the marker a delayed worker uses
   * to re-activate the AI after the window.
   *
   * Skipped on passive/disabled channels — resumeAi cannot succeed there, and a
   * stuck soft pause would appear as a false escalation with no task.
   */
  async autoPauseForAgentReply(
    orgId: string,
    conversationId: string,
    agentUserId: string | null,
  ): Promise<void> {
    if (await this.isPlaygroundConversation(conversationId)) return;

    const instanceAiMode =
      await this.resolveConversationInstanceAiMode(conversationId);
    if (instanceAiMode === 'passive' || instanceAiMode === 'disabled') {
      this.logger.debug(
        `Skipping soft pause after agent reply for ${conversationId}: instance_ai_mode=${instanceAiMode}`,
      );
      return;
    }

    const delayMs = await this.getAgentReplyPauseMs(orgId);
    const minutes = Math.round(delayMs / 60000);
    const resumeAt = new Date(Date.now() + delayMs);

    // Atomic flip: only pause if still active (guards against double-pause).
    const [updated] = await this.db
      .update(conversations)
      .set({
        aiStatus: 'paused_by_human',
        aiPausedAt: new Date(),
        aiPausedBy: asUserUuid(agentUserId),
        aiPauseReason: `Agent replied — AI auto-resumes in ${minutes} min`,
        escalationCategory: null,
        aiAutoResumeAt: resumeAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          eq(conversations.aiStatus, 'active'),
        ),
      )
      .returning();

    if (!updated) return;

    await this.aiAutoResume.schedule(
      { organizationId: orgId, conversationId },
      delayMs,
    );

    const [lead] = await this.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (lead) {
      await this.db.insert(leadActivities).values({
        organizationId: orgId,
        leadId: lead.id,
        type: 'ai_paused',
        description: `AI auto-paused for ${minutes} min after agent replied (inbox or WhatsApp).`,
        performedById: asUserUuid(agentUserId),
      });
      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id: lead.id,
        aiStatus: 'paused_by_human',
      });
    }

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updated,
    });
  }

  /**
   * Reset the soft auto-resume window when an agent keeps messaging during it.
   * Prevents AI from jumping back in while the human is still talking.
   */
  async extendAutoResumeWindow(
    orgId: string,
    conversationId: string,
    agentUserId: string | null,
  ): Promise<void> {
    if (await this.isPlaygroundConversation(conversationId)) return;

    const instanceAiMode =
      await this.resolveConversationInstanceAiMode(conversationId);
    if (instanceAiMode === 'passive' || instanceAiMode === 'disabled') {
      // Channel cannot auto-resume — clear leftover soft pause instead of extending.
      await this.clearSoftPauseWithoutAi(
        orgId,
        conversationId,
        `Cleared soft AI pause — channel is ${instanceAiMode} (no auto-resume).`,
      );
      return;
    }

    const delayMs = await this.getAgentReplyPauseMs(orgId);
    const minutes = Math.round(delayMs / 60000);
    const resumeAt = new Date(Date.now() + delayMs);

    const [updated] = await this.db
      .update(conversations)
      .set({
        aiPausedAt: new Date(),
        aiPausedBy: asUserUuid(agentUserId),
        aiPauseReason: `Agent replied — AI auto-resumes in ${minutes} min`,
        aiAutoResumeAt: resumeAt,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          eq(conversations.aiStatus, 'paused_by_human'),
        ),
      )
      .returning();

    if (!updated?.aiAutoResumeAt) return;

    await this.aiAutoResume.schedule(
      { organizationId: orgId, conversationId },
      delayMs,
    );

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updated,
    });
  }

  /**
   * Delayed-worker callback: re-activates the AI after a soft auto-pause window
   * (agent inbox/WhatsApp reply or manual Pause AI with auto-resume).
   * Only acts if aiAutoResumeAt is still set and status is paused_by_human.
   * Real escalations (paused_by_system) clear the marker and are not resumed.
   * Replays the last customer message so the AI answers — but only if they spoke last.
   *
   * Important: do NOT clear aiAutoResumeAt until resume succeeds. Clearing first
   * left passive/disabled channels stuck as false escalations with no task.
   */
  async autoResumeFromAgentReply(
    orgId: string,
    conversationId: string,
  ): Promise<void> {
    const [conv] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);

    if (!conv) return;

    // A stop label keeps the AI off: no timed resume (the label pause has no timer).
    const stopLabel = await this.aiStopLabels?.stoppedBy(orgId, conv.labels);
    if (stopLabel) {
      await this.pauseForStopLabel(orgId, conversationId, stopLabel);
      return;
    }

    // Marker gone or not a soft human pause — abandon.
    // Soft pauses may keep category "manual"; the marker is the source of truth.
    // Leftover agent-reply soft pauses (marker lost, reason still set) are cleared
    // so they do not linger in Escalations as needs-agent with no task.
    if (!conv.aiAutoResumeAt || conv.aiStatus !== 'paused_by_human') {
      if (conv.aiAutoResumeAt) {
        await this.db
          .update(conversations)
          .set({ aiAutoResumeAt: null, updatedAt: new Date() })
          .where(eq(conversations.id, conversationId));
      } else if (
        conv.aiStatus === 'paused_by_human' &&
        isAgentReplySoftPauseReason(conv.aiPauseReason) &&
        !conv.escalationCategory &&
        !conv.escalatedAt
      ) {
        await this.clearSoftPauseWithoutAi(
          orgId,
          conversationId,
          'Cleared leftover soft AI pause after agent reply (auto-resume marker was missing).',
        );
      }
      return;
    }

    // Hard escalations that stole the thread after soft pause should not auto-resume.
    // Soft "manual" category (and null) are allowed when the marker is present.
    if (conv.escalationCategory && conv.escalationCategory !== 'manual') {
      await this.db
        .update(conversations)
        .set({ aiAutoResumeAt: null, updatedAt: new Date() })
        .where(eq(conversations.id, conversationId));
      return;
    }

    const instanceAiMode =
      await this.resolveConversationInstanceAiMode(conversationId);
    if (instanceAiMode === 'passive' || instanceAiMode === 'disabled') {
      await this.clearSoftPauseWithoutAi(
        orgId,
        conversationId,
        `Cleared soft AI pause — channel is ${instanceAiMode} (cannot resume AI).`,
      );
      return;
    }

    const [lastMsg] = await this.db
      .select({ senderType: messages.senderType })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          isNull(messages.deletedAt),
          eq(messages.isInternal, false),
          ne(messages.senderType, 'system'),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);

    const lastIsCustomer = lastMsg?.senderType === 'customer';

    // resumeAi clears aiAutoResumeAt on success. Keep the marker until then so
    // a failed resume (e.g. transient error) can retry without becoming a false escalation.
    try {
      await this.resumeAi(orgId, 'system', conversationId, {
        force: true,
        triggerAi: lastIsCustomer,
        replayLastMessage: lastIsCustomer,
        skipMessageReplay: !lastIsCustomer,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const resumeBlocked =
        err instanceof BadRequestException &&
        typeof err.getResponse === 'function' &&
        Boolean(
          (err.getResponse() as { resumeBlocked?: boolean })?.resumeBlocked,
        );

      if (resumeBlocked) {
        await this.clearSoftPauseWithoutAi(
          orgId,
          conversationId,
          `Cleared soft AI pause — resume blocked (${msg}).`,
        );
        return;
      }

      this.logger.warn(
        `AI auto-resume failed for conversation ${conversationId} (marker kept for retry): ${err}`,
      );
      throw err;
    }

    this.logger.log(
      `AI auto-resumed for conversation ${conversationId} (replied to customer: ${lastIsCustomer}).`,
    );
  }

  /**
   * Short "customer replied" ping used while a conversation is in the inbox-reply
   * auto-pause window. Unlike the escalation follow-up, it creates no escalation
   * task or reminder — it just tells the agent the customer wrote back.
   */
  private async notifyAgentReplyDuringAutoPause(
    orgId: string,
    conversation: typeof conversations.$inferSelect,
    newCustomerMessage: string,
  ): Promise<void> {
    if (await this.isPlaygroundConversation(conversation.id)) return;

    const [lead] = await this.db
      .select({
        id: leads.id,
        name: leads.name,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversation.id),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    const assignedUserId = conversation.assignedUserId || lead?.assignedUserId;
    if (!assignedUserId) return;

    const resumeAtLabel = conversation.aiAutoResumeAt
      ? new Date(conversation.aiAutoResumeAt).toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        })
      : 'soon';
    const frontendUrl = await orgAppUrl(orgId);
    const inboxDeepLink = `${frontendUrl}/dashboard/inbox?conversationId=${conversation.id}`;
    const preview = parseOutboundMessageText(newCustomerMessage).slice(0, 200);
    const leadName = lead?.name || 'Customer';

    const [agent] = await this.db
      .select({ profile: users.profile })
      .from(users)
      .where(eq(users.id, assignedUserId))
      .limit(1);
    const agentPhone = (agent?.profile as any)?.whatsappNumber;

    if (agentPhone) {
      const messageText = [
        `💬 *${leadName}* replied`,
        '',
        `"${preview}"`,
        '',
        `You replied earlier, so the AI is paused. It will auto-resume around ${resumeAtLabel} and answer if you don't step in.`,
        '',
        'Reply now:',
        inboxDeepLink,
      ].join('\n');
      await this.sendAgentWhatsAppNotification(orgId, agentPhone, messageText);
    }

    try {
      await this.notificationsService.createNotification(
        orgId,
        assignedUserId,
        `💬 ${leadName} replied`,
        `"${preview.slice(0, 80)}" — AI auto-resumes ~${resumeAtLabel}`,
        'workflow_alert',
        {
          conversationId: conversation.id,
          leadId: lead?.id,
          customerPhone: conversation.customerPhone,
          cta: 'inbox',
        },
      );
    } catch (err) {
      this.logger.warn(`Auto-pause reply notification failed: ${err}`);
    }
  }

  async pauseAi(
    orgId: string,
    userId: string | null,
    conversationId: string,
    reason: string = 'Manually paused by user',
    aiStatus: 'paused_by_human' | 'paused_by_system' = 'paused_by_human',
    options?: PauseAiOptions,
    scope?: RequestScope,
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );
    const [existing] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundException('Conversation not found');
    }

    // An explicit pause/escalation supersedes a pending inbox-reply auto-resume:
    // cancel the timer and let the normal pause flow set the real state below.
    const wasAutoPaused = Boolean(existing.aiAutoResumeAt);
    if (wasAutoPaused) {
      await this.aiAutoResume.cancel(conversationId).catch(() => undefined);
    }

    const displayReasonPreview = options?.humanDiagnosis?.detail || reason;

    if (
      !wasAutoPaused &&
      (existing.aiStatus === 'paused_by_human' ||
        existing.aiStatus === 'paused_by_system')
    ) {
      // Allow a follow-up pause call to refresh a stale/wrong label — e.g.
      // STOP_AI left "Manually paused by user" before terminal handoff pauseAi.
      const staleManualOnSystemPause =
        existing.aiStatus === 'paused_by_system' &&
        existing.aiPauseReason === 'Manually paused by user' &&
        aiStatus === 'paused_by_system' &&
        reason !== 'Manually paused by user';
      const reasonUnchanged =
        existing.aiPauseReason === displayReasonPreview &&
        existing.aiStatus === aiStatus;
      if (!staleManualOnSystemPause && reasonUnchanged) {
        return existing;
      }
    }

    if (await this.isPlaygroundConversation(conversationId)) {
      this.logger.log(
        `Skipping AI pause for playground conversation ${conversationId}`,
      );
      return existing;
    }

    let humanDiagnosis = options?.humanDiagnosis ?? null;
    let escalationCategory = options?.escalationCategory;

    if (!humanDiagnosis && options?.leadState) {
      humanDiagnosis = this.escalationDiagnosis.buildDiagnosis({
        pauseReason: reason,
        category: escalationCategory,
        maxRetries: options.maxRetries,
      });
    }

    if (!escalationCategory && humanDiagnosis) {
      escalationCategory = humanDiagnosis.category;
    }
    if (!escalationCategory) {
      escalationCategory = this.escalationDiagnosis.classifyPauseReason(reason, {
        maxRetries: options?.maxRetries,
      });
    }

    const softAutoResume =
      options?.autoResume === true && aiStatus === 'paused_by_human';

    let resumeAt: Date | null = null;
    let delayMs = 0;
    let minutes = 0;
    let displayReason = humanDiagnosis?.detail || reason;

    if (softAutoResume) {
      delayMs = await this.getAgentReplyPauseMs(orgId);
      minutes = Math.round(delayMs / 60000);
      resumeAt = new Date(Date.now() + delayMs);
      // Soft pause: no hard escalation category so auto-resume is allowed.
      escalationCategory = 'manual';
      displayReason = `Manually paused — AI auto-resumes in ${minutes} min`;
    }

    // Provider/quota outages park AI without creating a human escalation.
    const isProviderWait =
      !softAutoResume &&
      (escalationCategory || '').toLowerCase() === 'api_failure';

    const skipTaskForSoftPause =
      softAutoResume && options?.createHumanTask !== true;

    const updatedConvs = await this.db
      .update(conversations)
      .set({
        aiStatus: aiStatus as any,
        aiPausedAt: new Date(),
        aiPausedBy: asUserUuid(userId),
        // Both columns are varchar(255): a long Validate reason made the whole pause fail.
        aiPauseReason: clipForColumn(displayReason),
        escalationCategory: softAutoResume ? 'manual' : escalationCategory,
        aiAutoResumeAt: resumeAt,
        escalatedAt:
          aiStatus === 'paused_by_system' && !isProviderWait
            ? new Date()
            : existing.escalatedAt,
        escalationReason: clipForColumn(
          softAutoResume
            ? displayReason
            : isProviderWait
              ? displayReason
              : humanDiagnosis?.title || reason,
        ),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .returning();

    if (updatedConvs.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    if (softAutoResume && resumeAt) {
      await this.aiAutoResume.schedule(
        { organizationId: orgId, conversationId },
        delayMs,
      );
    }

    const associatedLead = await this.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (associatedLead.length > 0) {
      await this.db.insert(leadActivities).values({
        organizationId: orgId,
        leadId: associatedLead[0].id,
        type: 'ai_paused',
        description: softAutoResume
          ? `AI paused manually — auto-resumes in ${minutes} min. Reason: ${reason}`
          : isProviderWait
            ? `AI paused — provider unavailable; lead waiting for quota/provider recovery. Reason: ${reason}`
            : `AI automation was paused manually. Reason: ${reason}`,
        performedById: asUserUuid(userId),
      });

      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id: associatedLead[0].id,
        aiStatus: aiStatus,
      });
    }

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updatedConvs[0],
    });

    let assignedAfterNotify: string | null =
      updatedConvs[0].assignedUserId ||
      (associatedLead.length > 0 ? associatedLead[0].assignedUserId : null);

    if (
      aiStatus === 'paused_by_system' &&
      !options?.skipAgentNotification &&
      !isProviderWait
    ) {
      const leadName =
        associatedLead.length > 0 ? associatedLead[0].name : 'Unknown Lead';
      const leadId = associatedLead.length > 0 ? associatedLead[0].id : null;

      const notifiedAssignee = await this.notifyAgentsForAttention({
        orgId,
        conversationId: updatedConvs[0].id,
        customerPhone: updatedConvs[0].customerPhone,
        assignedUserId: updatedConvs[0].assignedUserId,
        leadId,
        leadName,
        reason: displayReason,
        kind: 'escalation',
        humanDiagnosis,
        escalationCategory,
        routeByRules: true,
      });
      if (notifiedAssignee) {
        assignedAfterNotify = notifiedAssignee;
      }
    }

    if (!softAutoResume && !isProviderWait) {
      await this.syncEscalationRemindersOnPause(
        orgId,
        updatedConvs[0].id,
        associatedLead.length > 0 ? associatedLead[0].id : null,
        aiStatus,
      );
    }

    if (
      associatedLead.length > 0 &&
      !(await this.isPlaygroundConversation(updatedConvs[0].id)) &&
      shouldCreateHumanCollabTask({
        escalationCategory: escalationCategory || null,
        aiStatus,
        skipTaskCreation: skipTaskForSoftPause || options?.skipTaskCreation,
        createHumanTask: options?.createHumanTask,
      })
    ) {
      try {
        await this.escalationTasks.onEscalationPaused({
          organizationId: orgId,
          leadId: associatedLead[0].id,
          conversationId: updatedConvs[0].id,
          assignedUserId: assignedAfterNotify,
          leadName: associatedLead[0].name || 'Lead',
          reason: displayReason,
          escalationCategory: escalationCategory || null,
        });
      } catch (err) {
        this.logger.warn(`Escalation task create failed: ${err}`);
      }
    } else if (
      associatedLead.length > 0 &&
      options?.skipTaskCreation !== true &&
      !skipTaskForSoftPause &&
      !shouldCreateHumanCollabTask({
        escalationCategory: escalationCategory || null,
        aiStatus,
        skipTaskCreation: options?.skipTaskCreation,
        createHumanTask: options?.createHumanTask,
      })
    ) {
      this.logger.log(
        `Phase 3A: skipped human task for lead ${associatedLead[0].id} (category=${escalationCategory || 'none'}, status=${aiStatus})`,
      );
    }

    // AI Agent (spec §3.9): the handoff is emitted ONCE here, after onEscalationPaused returned
    // (task id known), for escalation pauses only — never from notifyAgentsForAttention / renotify.
    if (
      aiStatus === 'paused_by_system' &&
      !options?.skipAgentNotification &&
      !isProviderWait &&
      !softAutoResume &&
      associatedLead.length > 0 &&
      this.events
    ) {
      try {
        const handoff: AssistantLeadHandoffEvent = {
          organizationId: orgId,
          conversationId: updatedConvs[0].id,
          leadId: associatedLead[0].id,
          assignedUserId: assignedAfterNotify,
          reason: displayReason,
          category: escalationCategory || humanDiagnosis?.category || null,
          diagnosis: humanDiagnosis ? { title: humanDiagnosis.title, detail: humanDiagnosis.detail } : null,
          source: userId ? 'manual' : 'bot',
          taskId: await this.latestOpenTaskId(orgId, associatedLead[0].id),
        };
        this.events.emit(ASSISTANT_LEAD_HANDOFF_EVENT, handoff);
      } catch (err) {
        this.logger.warn(`assistant.lead_handoff emit failed: ${err}`);
      }
    }

    return {
      ...updatedConvs[0],
      humanDiagnosis: softAutoResume
        ? {
            title: 'AI paused temporarily',
            detail: displayReason,
            category: 'manual' as const,
            cta: 'inbox' as const,
          }
        : humanDiagnosis,
    };
  }

  async resumeAi(
    orgId: string,
    userId: string,
    conversationId: string,
    options: ResumeAiOptions = {},
    scope?: RequestScope,
  ) {
    conversationId = await this.bindLiveConversation(
      orgId,
      conversationId,
      scope,
    );
    const [existing] = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);

    if (!existing) {
      throw new NotFoundException('Conversation not found');
    }

    const stopLabel = await this.aiStopLabels?.stoppedBy(orgId, existing.labels);
    if (stopLabel) {
      throw new BadRequestException(
        `AI is off for this chat because of the label "${stopLabel}". Remove the label to turn the AI back on.`,
      );
    }

    const [associatedLead] = await this.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.conversationId, conversationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    // Get providerInstanceId from the most recent inbound message metadata
    const [lastMsg] = await this.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    const providerInstanceId = (lastMsg?.metadata as any)
      ?.providerInstanceId as string | undefined;

    const instanceAiMode = await resolveInstanceAiMode(
      this.dbService,
      providerInstanceId,
    );
    if (instanceAiMode === 'passive' && !options.allowPassive) {
      throw new BadRequestException({
        message: 'Cannot resume: channel is passive (Extract Only).',
        resumeBlocked: true,
        resumeBlockReason: 'passive_instance',
      });
    }
    if (instanceAiMode === 'disabled') {
      throw new BadRequestException({
        message: 'Cannot resume: channel is disabled.',
        resumeBlocked: true,
        resumeBlockReason: 'disabled_instance',
      });
    }

    if (options.hint?.trim() && associatedLead) {
      await this.agentGuidance.applyInstruction({
        organizationId: orgId,
        leadId: associatedLead.id,
        instruction: options.hint.trim(),
        performedById: userId,
      });
    }

    const updatedConvs = await this.db
      .update(conversations)
      .set({
        aiStatus: 'active',
        aiPausedAt: null,
        aiPausedBy: null,
        aiPauseReason: null,
        escalationCategory: null,
        aiAutoResumeAt: null,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .returning();

    if (updatedConvs.length === 0) {
      throw new NotFoundException('Conversation not found');
    }

    // Drop any pending inbox-reply auto-resume timer (manual resume supersedes it;
    // for the worker-triggered resume the job has already completed).
    await this.aiAutoResume.cancel(conversationId).catch(() => undefined);

    if (associatedLead) {
      // Clear any leftover pending_review flag from the retired diagnostics queue.
      if (associatedLead.reviewStatus === 'pending_review') {
        await this.db
          .update(leads)
          .set({ reviewStatus: 'resolved', updatedAt: new Date() })
          .where(eq(leads.id, associatedLead.id));
      }

      try {
        await this.db.insert(leadActivities).values({
          organizationId: orgId,
          leadId: associatedLead.id,
          type: 'ai_resumed',
          description: 'AI automation was resumed manually.',
          performedById: asUserUuid(userId),
        });
      } catch (err) {
        this.logger.warn(
          `Failed to record ai_resumed activity for ${conversationId}: ${err}`,
        );
      }

      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id: associatedLead.id,
        aiStatus: 'active',
      });
    }

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversation: updatedConvs[0],
    });

    if (associatedLead && !options.skipTaskComplete) {
      try {
        await this.escalationTasks.onResume(orgId, associatedLead.id);
      } catch (err) {
        this.logger.warn(`Task complete on resume failed: ${err}`);
      }
    }

    const shouldSkipReplay = options.replayLastMessage
      ? false
      : options.skipMessageReplay ||
        existing.escalationCategory === 'stall' ||
        (options.force && !options.hint);

    const shouldTriggerAi = options.triggerAi !== false;

    if (shouldTriggerAi && !shouldSkipReplay) {
      const [lastCustomerMessage] = await this.db
        .select()
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            eq(messages.senderType, 'customer'),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(1);

      if (lastCustomerMessage) {
        let providerInstanceId: string | undefined;
        let channel: string = 'whatsapp';
        if (lastCustomerMessage.metadata) {
          providerInstanceId = (lastCustomerMessage.metadata as any)
            .providerInstanceId;
          channel = (lastCustomerMessage.metadata as any).channel || 'whatsapp';
        }

        // isSystemResume: guidance/system notes are inserted before this dispatch
        // and would otherwise trip "last sender !== customer" and skip the reply.
        await this.eventBus.dispatch('messages.aggregated', {
          organizationId: orgId,
          timestamp: new Date(),
          conversationId: conversationId,
          contactId: conversationId,
          content: lastCustomerMessage.content,
          channel,
          providerInstanceId,
          isSystemResume: true,
          ...(options.allowPassive ? { allowPassiveSend: true } : {}),
        });
        this.logger.log(
          `Dispatched messages.aggregated for conversation ${conversationId} upon AI resume`,
        );
      }
    } else if (shouldTriggerAi && shouldSkipReplay) {
      await this.eventBus.dispatch('messages.aggregated', {
        organizationId: orgId,
        timestamp: new Date(),
        conversationId,
        contactId: conversationId,
        content: '',
        channel: 'whatsapp',
        isSystemResume: true,
      });
      this.logger.log(
        `Dispatched system resume (no message replay) for conversation ${conversationId}`,
      );
    }

    await this.escalationReminders.onResumeAi(conversationId);

    return updatedConvs[0];
  }

  async cancelReminders(conversationId: string): Promise<void> {
    await this.escalationReminders.cancelReminders(conversationId);
  }

  async simulateIncoming(
    orgId: string,
    customerPhone: string,
    content: string,
    customerName?: string,
    providerInstanceId?: string,
    skipMessage?: boolean,
  ) {
    // 1. Find or create conversation
    let convId: string;
    const existingConv = await this.db
      .select()
      .from(conversations)
      .where(
        and(
          eq(conversations.customerPhone, customerPhone),
          eq(conversations.organizationId, orgId),
        ),
      )
      .limit(1);

    let convRecord: any;

    if (existingConv.length === 0) {
      const newConv = await this.db
        .insert(conversations)
        .values({
          organizationId: orgId,
          customerPhone,
          status: 'open',
          unreadCount: 1,
          labels: ['new'],
          ...withHumanInboxActivity(new Date()),
        })
        .returning();
      convRecord = newConv[0];
      convId = convRecord.id;
    } else {
      convRecord = existingConv[0];
      convId = convRecord.id;
      if (convRecord.blockedAt) {
        throw new ForbiddenException('This contact is blocked');
      }

      // Update conversation lastMessageAt and increment unreadCount (and restore it if it was soft-deleted)
      const updated = await this.db
        .update(conversations)
        .set({
          unreadCount: convRecord.unreadCount + 1,
          ...withHumanInboxActivity(new Date()),
          deletedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, convId))
        .returning();
      convRecord = updated[0];
    }

    // Check if an active lead exists for this conversation (race-safe).
    let existingLead = await this.db
      .select()
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, orgId),
          eq(leads.conversationId, convId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      );

    if (existingLead.length === 0) {
      try {
        await this.db.transaction(async (tx) => {
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(${CONVERSATION_LEAD_LOCK_NS}, hashtext(${convId}::text))`,
          );

          const [already] = await tx
            .select()
            .from(leads)
            .where(
              and(
                eq(leads.organizationId, orgId),
                eq(leads.conversationId, convId),
                eq(leads.isOpen, true),
                isNull(leads.deletedAt),
              ),
            )
            .limit(1);
          if (already) {
            existingLead = [already];
            return;
          }

          const leadName = customerName || '';
          const [firstStage] = await tx
            .select()
            .from(leadStages)
            .where(eq(leadStages.organizationId, orgId))
            .orderBy(leadStages.order)
            .limit(1);

          const newLead = await tx
            .insert(leads)
            .values({
              organizationId: orgId,
              conversationId: convId,
              name: leadName,
              phone: customerPhone,
              priority: 'medium',
              stageId: firstStage?.id || null,
              value: '0.00',
              tags: ['inbox-lead'],
              source: 'sandbox',
              assignedUserId: convRecord.assignedUserId || null,
              aiMemory: {
                summary: 'Lead generated via incoming WhatsApp message.',
                suggestedReplies: [
                  'Hello! How can I help you today?',
                  'Sure, here is our product catalog.',
                ],
                confidence: 90,
              } as any,
            })
            .returning();

          await tx.insert(leadActivities).values({
            organizationId: orgId,
            leadId: newLead[0].id,
            type: 'stage_change',
            description:
              'Lead created automatically via incoming message simulation.',
          });

          existingLead = newLead;

          void this.eventBus
            .dispatch('lead.created', {
              organizationId: orgId,
              timestamp: new Date(),
              leadId: newLead[0].id,
              source: 'inbox_simulate',
              channel: 'whatsapp',
              providerInstanceId,
            })
            .catch((err: Error) => {
              this.logger.error(
                `Failed to dispatch lead.created for ${newLead[0].id}: ${err.message}`,
              );
            });
        });
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          existingLead = await this.db
            .select()
            .from(leads)
            .where(
              and(
                eq(leads.organizationId, orgId),
                eq(leads.conversationId, convId),
                eq(leads.isOpen, true),
                isNull(leads.deletedAt),
              ),
            );
        } else {
          throw err;
        }
      }
    }


    const metadata: any = { customerName };
    if (providerInstanceId) {
      metadata.providerInstanceId = providerInstanceId;
    }

    if (skipMessage) {
      this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
        conversation: convRecord,
      });
      return null;
    }

    // 3. Insert message
    const newMessage = await this.db
      .insert(messages)
      .values({
        organizationId: orgId,
        conversationId: convId,
        senderType: 'customer',
        content,
        isInternal: false,
        metadata,
      })
      .returning();

    // Emit socket events
    this.realtimeGateway.emitConversationEvent(
      orgId,
      convId,
      'message_created',
      {
        conversationId: convId,
        message: newMessage[0],
        assignedUserId: convRecord.assignedUserId ?? null,
      },
    );

    this.realtimeGateway.emitConversationEvent(
      orgId,
      convId,
      'conversation_updated',
      {
        conversation: convRecord,
      },
    );

    return newMessage[0];
  }

  async blockConversation(
    orgId: string,
    conversationId: string,
    performedById: string | null,
    scope?: RequestScope,
  ) {
    await this.assertConversationAccess(orgId, conversationId, scope);

    const [conv] = await this.db
      .select({
        id: conversations.id,
        activeLeadId: conversations.activeLeadId,
        customerPhone: conversations.customerPhone,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNull(conversations.deletedAt),
        ),
      )
      .limit(1);

    if (!conv) {
      throw new NotFoundException('Conversation not found');
    }

    let leadId = conv.activeLeadId;
    if (!leadId) {
      const [linked] = await this.db
        .select({ id: leads.id, phone: leads.phone })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, orgId),
            eq(leads.conversationId, conversationId),
            isNull(leads.deletedAt),
          ),
        )
        .limit(1);
      leadId = linked?.id ?? null;
    }

    let blockedConvIds = [conversationId];
    let blockedLeadIds: string[] = leadId ? [leadId] : [];

    await this.db.transaction(async (tx) => {
      const blocked = await applyContactBlock(tx, {
        organizationId: orgId,
        conversationId,
        customerPhone: conv.customerPhone,
        performedById,
        extraLeadId: leadId,
      });
      blockedConvIds = blocked.conversationIds;
      blockedLeadIds = blocked.leadIds;
      const activityLeadId = leadId || blocked.leadIds[0];

      if (activityLeadId) {
        await tx.insert(leadActivities).values({
          organizationId: orgId,
          leadId: activityLeadId,
          type: 'lead_blocked',
          description: `Contact blocked${conv.customerPhone ? ` (${conv.customerPhone})` : ''}. Future messages will be ignored.`,
          performedById,
        });
      }
    });

    for (const id of blockedConvIds) {
      try {
        await this.cancelReminders(id);
      } catch (err) {
        this.logger.warn(
          `Failed to cancel reminders on conversation block: ${err}`,
        );
      }
      if (id !== conversationId) {
        this.realtimeGateway.emitToOrganization(orgId, 'conversation_deleted', {
          conversationId: id,
        });
      }
    }

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_deleted', {
      conversationId,
    });
    // Blocking soft-deletes the contact's tasks — drop them from Tasks screens live.
    this.escalationTasks.notifyTasksChanged(orgId);
    for (const id of blockedLeadIds) {
      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id,
        deleted: true,
      });
    }
    if (blockedLeadIds.length > 0) {
      this.realtimeGateway.emitToOrganization(orgId, 'task:updated', {
        timestamp: new Date().toISOString(),
      });
    }

    return {
      id: leadId,
      conversationId,
      success: true,
      blocked: true,
      phone: conv.customerPhone ?? null,
    };
  }

  /**
   * List contacts blocked for this org. Agents only see threads they own or
   * blocked themselves; owners/admins/managers see all.
   */
  async listBlockedConversations(orgId: string, scope?: RequestScope) {
    const conditions = [
      eq(conversations.organizationId, orgId),
      isNotNull(conversations.blockedAt),
    ];

    const teamScope = await resolveTeamDataScope(this.db, orgId, scope);
    const teamCond = assignedUserCondition(
      conversations.assignedUserId,
      teamScope,
    );
    if (teamCond) {
      conditions.push(
        or(teamCond, eq(conversations.blockedById, scope?.userId || ''))!,
      );
    }

    const rows = await this.db
      .select({
        id: conversations.id,
        customerPhone: conversations.customerPhone,
        customerId: conversations.customerId,
        activeLeadId: conversations.activeLeadId,
        blockedAt: conversations.blockedAt,
        blockedById: conversations.blockedById,
        lastMessageAt: conversations.lastMessageAt,
        customerName: customers.name,
        leadName: leads.name,
        leadId: leads.id,
        blockedByName: users.name,
      })
      .from(conversations)
      .leftJoin(customers, eq(customers.id, conversations.customerId))
      .leftJoin(leads, eq(leads.id, conversations.activeLeadId))
      .leftJoin(users, eq(users.id, conversations.blockedById))
      .where(and(...conditions))
      .orderBy(desc(conversations.blockedAt));

    return {
      conversations: rows.map((row) => ({
        id: row.id,
        customerPhone: row.customerPhone,
        customerId: row.customerId,
        leadId: row.leadId ?? row.activeLeadId,
        customerName:
          row.customerName?.trim() ||
          row.leadName?.trim() ||
          row.customerPhone ||
          'Unknown',
        blockedAt: row.blockedAt,
        blockedById: row.blockedById,
        blockedByName: row.blockedByName ?? null,
        lastMessageAt: row.lastMessageAt,
      })),
    };
  }

  /**
   * Unblock a contact: clears the block flag, restores the soft-deleted
   * conversation (and linked lead if present) so the thread reappears in inbox
   * and future inbound messages are accepted again.
   */
  async unblockConversation(
    orgId: string,
    conversationId: string,
    performedById: string | null,
    scope?: RequestScope,
  ) {
    const [conv] = await this.db
      .select({
        id: conversations.id,
        activeLeadId: conversations.activeLeadId,
        customerPhone: conversations.customerPhone,
        assignedUserId: conversations.assignedUserId,
        blockedById: conversations.blockedById,
        blockedAt: conversations.blockedAt,
      })
      .from(conversations)
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
          isNotNull(conversations.blockedAt),
        ),
      )
      .limit(1);

    if (!conv) {
      throw new NotFoundException('Blocked conversation not found');
    }

    const teamScope = await resolveTeamDataScope(this.db, orgId, scope);
    const allowed =
      canAccessAssignedUser(teamScope, conv.assignedUserId) ||
      conv.blockedById === scope?.userId;
    if (scope && !allowed) {
      throw new ForbiddenException(
        'You do not have access to unblock this contact',
      );
    }

    let restoredLeadId: string | null = conv.activeLeadId;

    await this.db.transaction(async (tx) => {
      await tx
        .update(conversations)
        .set({
          blockedAt: null,
          blockedById: null,
          deletedAt: null,
          status: 'open',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(conversations.id, conversationId),
            eq(conversations.organizationId, orgId),
          ),
        );

      // Prefer active lead; fall back to any soft-deleted lead linked by conversationId.
      let leadId = conv.activeLeadId;
      if (!leadId) {
        const [linked] = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(
            and(
              eq(leads.organizationId, orgId),
              eq(leads.conversationId, conversationId),
            ),
          )
          .orderBy(desc(leads.updatedAt))
          .limit(1);
        leadId = linked?.id ?? null;
      }

      if (leadId) {
        restoredLeadId = leadId;
        await tx
          .update(leads)
          .set({ deletedAt: null, updatedAt: new Date() })
          .where(and(eq(leads.id, leadId), eq(leads.organizationId, orgId)));

        await tx.insert(leadActivities).values({
          organizationId: orgId,
          leadId,
          type: 'lead_unblocked',
          description: `Contact unblocked${conv.customerPhone ? ` (${conv.customerPhone})` : ''}. Messages will be accepted again.`,
          performedById,
        });
      }
    });

    this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
      conversationId,
      unblocked: true,
    });
    if (restoredLeadId) {
      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id: restoredLeadId,
        deleted: false,
        unblocked: true,
      });
    }

    return {
      id: restoredLeadId,
      conversationId,
      success: true,
      blocked: false,
      phone: conv.customerPhone ?? null,
    };
  }

  async deleteConversation(
    orgId: string,
    conversationId: string,
    scope?: RequestScope,
  ) {
    await this.assertConversationAccess(orgId, conversationId, scope);
    const [updatedConv] = await this.db
      .update(conversations)
      .set({
        deletedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, orgId),
        ),
      )
      .returning();

    if (!updatedConv) {
      throw new NotFoundException('Conversation not found');
    }

    // Emit socket event to notify other clients
    this.realtimeGateway.emitToOrganization(orgId, 'conversation_deleted', {
      conversationId,
    });

    return { success: true };
  }
}
