import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Inject,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { orgAppUrl } from '../../app-domains/app-domain.service.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  LEAD_MARKED_CUSTOMER_EVENT,
  type LeadMarkedCustomerEvent,
} from '../../sales/contracts.js';
import { eq, and, isNull, desc, inArray } from 'drizzle-orm';
import { resolveCustomerWaMeUrl } from '../../leads/utils/phone.util.js';
import { parseClientDateTime } from '../../../shared/utils/client-datetime.util.js';
import { resolveInstanceAiMode } from '../../../shared/utils/instance-ai-mode.util.js';
import type { OutboundSendAudit } from '../utils/outbound-send-audit.util.js';
import { DatabaseService } from '../../../core/database/database.service.js';
import { tasks } from '../../../core/database/schema/tasks.js';
import {
  conversations,
  messages,
} from '../../../core/database/schema/conversations.js';
import {
  leads,
  leadNotes,
  leadStages,
  leadStates,
  leadActivities,
} from '../../../core/database/schema/leads.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { whatsappInstances } from '../../../core/database/schema/whatsapp.js';
import { EscalationDiagnosisService } from '../../ai/services/escalation-diagnosis.service.js';
import { AgentGuidanceService } from '../../ai/services/escalation-arbiter/agent-guidance.service.js';
import { RuntimeStateService } from '../../ai/services/lead-runtime/runtime-state.service.js';
import { EscalationCategory } from '../../ai/constants/escalation-category.js';
import { InboxService } from '../inbox.service.js';
import { EscalationTaskService } from '../../tasks/escalation-task.service.js';
import { FollowupsService } from '../../followups/followups.service.js';
import { FollowupLifecycleService } from '../../followups/followup-lifecycle.service.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { hydrateMessageMediaForClient } from '../../../infrastructure/storage/media-url.util.js';
import { parseOutboundMessageText } from '../utils/agent-escalation-whatsapp.util.js';
import { RealtimeGateway } from '../../../infrastructure/realtime/realtime.gateway.js';
import { AuthService } from '../../../shared/auth/auth.service.js';
import { writeSyncedAssignees } from '../../../shared/utils/assignee-sync.util.js';
import { buildAgentShouldAction } from '../../ai/utils/phase3-collab-task.util.js';
import { CustomersService } from '../../customers/customers.service.js';
import { DomainEventsService } from '../../ai-employees/events/domain-events.service.js';
import { stageChangeActivity } from '../../leads/utils/stage-undo.util.js';
import {
  loadOrgTimezone,
} from '../../../shared/utils/org-timezone.util.js';

export interface MissingInfoForAgent {
  label: string;
  hint: string;
}

export interface ActionCardAccess {
  leadId: string;
  agentId: string;
  orgId: string;
  conversationId: string;
}

@Injectable()
export class ActionCardService {
  constructor(
    private readonly db: DatabaseService,
    private readonly inboxService: InboxService,
    private readonly escalationDiagnosis: EscalationDiagnosisService,
    private readonly runtimeStateService: RuntimeStateService,
    private readonly agentGuidance: AgentGuidanceService,
    private readonly escalationTasks: EscalationTaskService,
    private readonly storage: StorageService,
    private readonly realtimeGateway: RealtimeGateway,
    private readonly authService: AuthService,
    @Inject(forwardRef(() => FollowupLifecycleService))
    private readonly followupLifecycle: FollowupLifecycleService,
    @Inject(forwardRef(() => FollowupsService))
    private readonly followupsService: FollowupsService,
    private readonly customersService: CustomersService,
    @Optional() private readonly domainEvents?: DomainEventsService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  private static readonly MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

  private isValidUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private async resolveAgentAccess(
    leadId: string,
    agentId: string,
  ): Promise<ActionCardAccess> {
    if (!leadId || !agentId) {
      throw new BadRequestException('leadId and agentId are required');
    }
    if (!this.isValidUuid(leadId) || !this.isValidUuid(agentId)) {
      throw new BadRequestException('Invalid leadId or agentId');
    }

    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');
    if (!lead.conversationId) {
      throw new BadRequestException('Lead has no linked conversation');
    }

    // Public magic link: whoever holds the link (leadId + agentId UUIDs) can
    // open and act on the action card. The unguessable UUIDs act as the shared
    // secret, so we intentionally do NOT gate on org membership or on whether
    // the lead is still assigned to this agent (leads get reassigned, links
    // must keep working for anyone who has them).
    return {
      leadId,
      agentId,
      orgId: lead.organizationId,
      conversationId: lead.conversationId,
    };
  }

  async getActionCard(
    leadId: string,
    agentId: string,
    pagination?: { limit?: number; before?: string },
  ) {
    const access = await this.resolveAgentAccess(leadId, agentId);

    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, access.orgId)))
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');

    const [conversation] = lead.conversationId
      ? await this.db.db
          .select()
          .from(conversations)
          .where(eq(conversations.id, lead.conversationId))
          .limit(1)
      : [null];

    const { leadState } =
      await this.runtimeStateService.loadRuntimeState(leadId);

    const stages = await this.db.db
      .select()
      .from(leadStages)
      .where(eq(leadStages.organizationId, access.orgId))
      .orderBy(leadStages.order);

    const agents = await this.db.db
      .select({ id: users.id, name: users.name })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(eq(organizationMemberships.organizationId, access.orgId));

    const chatResult = lead.conversationId
      ? await this.inboxService.getMessages(
          access.orgId,
          lead.conversationId,
          undefined,
          pagination ?? { limit: 50 },
        )
      : { items: [], hasMore: false };

    const chatItems = Array.isArray(chatResult) ? chatResult : chatResult.items;
    const messagesHasMore = Array.isArray(chatResult)
      ? false
      : chatResult.hasMore;

    const mappedMessages = chatItems.map((m) =>
      this.mapMessageMediaForActionCard(m, leadId, agentId),
    );

    const humanDiagnosis = leadState
      ? this.escalationDiagnosis.buildDiagnosis({
          pauseReason: conversation?.aiPauseReason || undefined,
          category:
            (conversation?.escalationCategory as EscalationCategory) ||
            undefined,
        })
      : null;

    const labeledSummary = this.buildLabeledSummary(
      leadState?.extractedData || {},
    );

    const missingInfoForAgent = await this.buildMissingInfoForAgent(
      lead.conversationId,
    );

    const stageName = stages.find((s) => s.id === lead.stageId)?.name || null;

    let agentWhatsapp: string | null = null;
    const [agentUser] = await this.db.db
      .select({ name: users.name, profile: users.profile })
      .from(users)
      .where(eq(users.id, access.agentId))
      .limit(1);
    const profile = agentUser?.profile as Record<string, unknown> | undefined;
    if (typeof profile?.whatsappNumber === 'string') {
      agentWhatsapp = profile.whatsappNumber;
    }

    const { channel, channelName } = lead.conversationId
      ? await this.inboxService.resolveConversationChannel(
          access.orgId,
          lead.conversationId,
        )
      : { channel: 'whatsapp', channelName: null };

    const waMe = resolveCustomerWaMeUrl(
      channel,
      conversation?.customerPhone,
      lead.phone,
      leadState?.extractedData,
    );
    const waMeUrl = waMe.url;
    const waMeSource = waMe.source;

    // If the AI is already active again (e.g. auto-recovered after a provider
    // outage, or a colleague resumed it), the escalation is resolved — the agent
    // should see "no action needed" instead of a stale escalation form.
    const aiActive = conversation?.aiStatus === 'active';

    let resolvedBy = null;
    if (aiActive) {
      const [resumedActivity] = await this.db.db
        .select({
          createdAt: leadActivities.createdAt,
          userName: users.name,
        })
        .from(leadActivities)
        .leftJoin(users, eq(leadActivities.performedById, users.id))
        .where(
          and(
            eq(leadActivities.leadId, leadId),
            eq(leadActivities.type, 'ai_resumed'),
          ),
        )
        .orderBy(desc(leadActivities.createdAt))
        .limit(1);

      if (resumedActivity) {
        resolvedBy = {
          name: resumedActivity.userName || 'System / Auto-recovered',
          at: resumedActivity.createdAt.toISOString(),
        };
      }
    }

    const [lastConvMsg] = await this.db.db
      .select({ metadata: messages.metadata })
      .from(messages)
      .where(eq(messages.conversationId, lead.conversationId!))
      .orderBy(desc(messages.createdAt))
      .limit(1);
    const convProviderInstanceId = (lastConvMsg?.metadata as any)
      ?.providerInstanceId as string | undefined;

    const instanceAiMode = await resolveInstanceAiMode(
      this.db,
      convProviderInstanceId,
    );
    let resumeBlocked = false;
    let resumeBlockReason: string | null = null;
    if (instanceAiMode === 'passive') {
      resumeBlocked = true;
      resumeBlockReason = 'passive_instance';
    } else if (instanceAiMode === 'disabled') {
      resumeBlocked = true;
      resumeBlockReason = 'disabled_instance';
    }

    const frontendUrl = await orgAppUrl(access.orgId);

    const salesMode =
      (leadState?.runtimeContext as { salesMode?: string } | undefined)
        ?.salesMode || null;
    const nurtureSummary = this.formatNurtureSummary(lead.nurtureSummary);
    const whyThisCard = aiActive
      ? 'AI is active again — no action needed.'
      : humanDiagnosis?.detail ||
        conversation?.aiPauseReason ||
        conversation?.escalationReason ||
        'Human assist requested.';

    const whatHappenedParts = [
      nurtureSummary,
      whyThisCard,
      salesMode ? `Mode: ${salesMode}` : null,
    ].filter(Boolean);

    const suggestedDraft = await this.resolveSuggestedDraft(
      lead.conversationId,
      humanDiagnosis?.detail || null,
    );

    const agentShould = aiActive
      ? 'No action needed — AI is handling this conversation.'
      : buildAgentShouldAction({
          category:
            conversation?.escalationCategory || humanDiagnosis?.category,
          diagnosisCta: humanDiagnosis?.cta,
          resumeBlocked,
          salesMode,
        });

    // Phase 3A content contract — same modal chrome; clearer body for agents
    const collab = {
      whatHappened: whatHappenedParts.join(' · ') || whyThisCard,
      aiSuggests: suggestedDraft,
      agentShould,
      salesMode,
      nurtureSummary,
    };

    return {
      success: true,
      lead: {
        id: lead.id,
        name: lead.name,
        phone: lead.phone,
        stageId: lead.stageId,
        conversationId: lead.conversationId,
      },
      conversation,
      leadState: leadState
        ? {
            extractedData: leadState.extractedData,
            salesMode,
          }
        : null,
      messages: mappedMessages,
      messagesHasMore,
      channel,
      channelName,
      resolved: aiActive,
      resolvedBy,
      resumeBlocked,
      resumeBlockReason,
      waMeSource,
      escalation: conversation
        ? aiActive
          ? {
              resolved: true,
              humanTitle: 'AI is active again',
              humanSummary:
                'No action needed — the AI has resumed and is handling this conversation.',
              resumeBlocked: false,
            }
          : {
              category:
                conversation.escalationCategory || humanDiagnosis?.category,
              humanTitle:
                humanDiagnosis?.title || conversation.escalationReason,
              humanSummary:
                humanDiagnosis?.detail || conversation.aiPauseReason,
              pausedAt: conversation.aiPausedAt?.toISOString() || null,
              resumeBlocked,
              resumeBlockReason,
            }
        : null,
      humanDiagnosis: aiActive ? null : humanDiagnosis,
      labeledSummary,
      missingInfoForAgent,
      collab,
      stages,
      agents,
      stageName,
      agent: {
        id: access.agentId,
        name: agentUser?.name || 'Agent',
        whatsapp: agentWhatsapp,
      },
      waMeUrl,
      inboxDeepLink: await this.buildMagicInboxDeepLink(
        frontendUrl,
        access.agentId,
        access.orgId,
        lead.conversationId,
      ),
      snoozeUntil: lead.nfdDueAt?.toISOString() || null,
      nfdDueAt: lead.nfdDueAt?.toISOString() || null,
    };
  }

  private formatNurtureSummary(raw: unknown): string | null {
    if (!raw) return null;
    if (typeof raw === 'string') return raw.trim() || null;
    if (typeof raw !== 'object') return null;
    const ns = raw as {
      who?: string;
      wants?: string;
      stuck?: string;
      last_topic?: string;
    };
    const parts = [ns.who, ns.wants, ns.stuck || ns.last_topic].filter(
      (p) => typeof p === 'string' && p.trim(),
    );
    return parts.length ? parts.join(' · ') : null;
  }

  private async resolveSuggestedDraft(
    conversationId: string | null | undefined,
    fallback: string | null,
  ): Promise<string | null> {
    if (!conversationId) return fallback;
    const [lastAi] = await this.db.db
      .select({ content: messages.content, isInternal: messages.isInternal })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          eq(messages.senderType, 'ai'),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt))
      .limit(1);
    if (lastAi?.content && !lastAi.isInternal) {
      const text = parseOutboundMessageText(lastAi.content);
      if (text?.trim()) return text.trim();
    }
    return fallback;
  }

  private async buildMagicInboxDeepLink(
    frontendUrl: string,
    agentId: string,
    orgId: string,
    conversationId: string | null | undefined,
  ): Promise<string | null> {
    if (!conversationId) return null;

    const redirectPath = `/dashboard/inbox?conversationId=${conversationId}`;
    try {
      const magicToken = await this.authService.issueMagicLoginToken(
        agentId,
        orgId,
      );
      return `${frontendUrl}/auth/magic?token=${encodeURIComponent(magicToken)}&redirect=${encodeURIComponent(redirectPath)}`;
    } catch {
      return `${frontendUrl}${redirectPath}`;
    }
  }

  async getActionCardMessages(
    leadId: string,
    agentId: string,
    pagination: { limit?: number; before?: string },
  ) {
    const access = await this.resolveAgentAccess(leadId, agentId);
    const result = await this.inboxService.getMessages(
      access.orgId,
      access.conversationId,
      undefined,
      pagination,
    );
    const items = Array.isArray(result) ? result : result.items;
    const hasMore = Array.isArray(result) ? false : result.hasMore;
    return {
      items: items.map((m) =>
        this.mapMessageMediaForActionCard(m, leadId, agentId),
      ),
      hasMore,
    };
  }

  async sendReply(
    leadId: string,
    agentId: string,
    text: string,
    mediaUrl?: string,
    storageKey?: string,
    sendAudit?: OutboundSendAudit,
  ) {
    const access = await this.resolveAgentAccess(leadId, agentId);
    if (!text?.trim() && !mediaUrl && !storageKey) {
      throw new BadRequestException('Message text or media is required');
    }

    let content = text?.trim() || '';
    if (storageKey || mediaUrl) {
      content = JSON.stringify({
        message: content,
        images: [storageKey ? { key: storageKey } : { url: mediaUrl }],
        documents: [],
      });
    }

    await this.inboxService.sendMessage(
      access.orgId,
      access.agentId,
      access.conversationId,
      content,
      { sentVia: 'action_card', ...sendAudit },
    );

    return { success: true };
  }

  async addInternalNote(leadId: string, agentId: string, text: string) {
    const access = await this.resolveAgentAccess(leadId, agentId);
    const content = text?.trim();
    if (!content) {
      throw new BadRequestException('Note text is required');
    }

    // Phase 3A note→AI bridge: tagged internal message so next AI turn sees agent context
    const bridgedContent = content.startsWith('[AGENT NOTE]')
      ? content
      : `[AGENT NOTE]: ${content}`;

    const note = await this.inboxService.addNote(
      access.orgId,
      access.agentId,
      access.conversationId,
      bridgedContent,
    );

    // Also mirror into lead_notes + runtime adminHints (canonical AI hint path)
    try {
      await this.db.db.insert(leadNotes).values({
        organizationId: access.orgId,
        leadId: access.leadId,
        content,
        createdById: access.agentId,
      });
    } catch (err) {
      // lead_notes insert is best-effort; conversation note already persisted
    }

    try {
      const { leadState } = await this.runtimeStateService.loadRuntimeState(
        access.leadId,
      );
      if (leadState) {
        if (!leadState.runtimeContext) {
          leadState.runtimeContext = {};
        }
        if (!leadState.runtimeContext.adminHints) {
          leadState.runtimeContext.adminHints = {};
        }
        const stamp = new Date().toISOString();
        leadState.runtimeContext.adminHints.agent_note = `[${stamp}] ${content}`;
        await this.runtimeStateService.saveLeadState(access.leadId, leadState);
      }
    } catch {
      // adminHints merge is best-effort; note still in thread
    }

    return { success: true, message: note };
  }

  async uploadMedia(
    leadId: string,
    agentId: string,
    fileName: string,
    mimeType: string,
    fileDataBase64: string,
  ) {
    const access = await this.resolveAgentAccess(leadId, agentId);
    if (!fileDataBase64) {
      throw new BadRequestException('fileData is required');
    }

    const buffer = Buffer.from(fileDataBase64, 'base64');
    if (buffer.length > ActionCardService.MAX_UPLOAD_BYTES) {
      throw new BadRequestException('File exceeds 100 MB limit');
    }
    const storageKey = this.storage.buildObjectKey(
      'outbound',
      access.orgId,
      access.conversationId,
      this.storage.buildUniqueFileName(fileName, mimeType),
    );
    const upload = await this.storage.uploadBuffer(
      storageKey,
      buffer,
      mimeType,
    );

    return {
      success: true,
      url: upload.publicUrl,
      key: upload.key,
      storageKey: upload.key,
      mediaUrl: upload.publicUrl,
    };
  }

  async serveActionCardMedia(
    leadId: string,
    agentId: string,
    storageKey: string,
  ) {
    await this.resolveAgentAccess(leadId, agentId);
    const file = await this.storage.readObject(storageKey);
    if (!file) {
      throw new NotFoundException('Media not found');
    }
    return file;
  }

  private mapMessageMediaForActionCard(
    message: {
      id: string;
      senderType: string;
      content: string;
      metadata?: unknown;
      createdAt: Date;
      isInternal?: boolean | null;
    },
    leadId: string,
    agentId: string,
  ) {
    const resolveUrl = (key: string) =>
      this.storage.resolvePublicActionCardMediaUrl(key, leadId, agentId);

    const hydrated = hydrateMessageMediaForClient(message, resolveUrl);
    return hydrated;
  }

  async acknowledgePersonalReply(
    leadId: string,
    agentId: string,
    note?: string,
    snoozeUntil?: string,
  ) {
    const access = await this.resolveAgentAccess(leadId, agentId);

    const noteText =
      note?.trim() ||
      'Agent confirmed they replied from their personal WhatsApp number.';

    await this.db.db.insert(leadNotes).values({
      organizationId: access.orgId,
      leadId: access.leadId,
      content: noteText,
      createdById: access.agentId,
    });

    const [internalNote] = await this.db.db
      .insert(messages)
      .values({
        organizationId: access.orgId,
        conversationId: access.conversationId,
        senderType: 'system',
        content: `[AGENT PERSONAL REPLY]: ${noteText}`,
        isInternal: true,
        metadata: { addedByAgentId: access.agentId, personalReply: true },
      })
      .returning();

    if (internalNote) {
      const clientMessage = this.storage.hydrateMessageForClient(internalNote);
      this.realtimeGateway.emitConversationEvent(
        access.orgId,
        access.conversationId,
        'message_created',
        {
          conversationId: access.conversationId,
          message: clientMessage,
        },
      );
    }

    let staleDelayMs: number | undefined;
    let snoozeDate: Date | null = null;
    if (snoozeUntil) {
      const parsed = parseClientDateTime(snoozeUntil);
      // Ignore past/due NFDs — agents see them in the form but one-tap ack
      // must not reschedule into the past or fire an immediate reminder.
      if (parsed && parsed.getTime() > Date.now()) {
        snoozeDate = parsed;
        staleDelayMs = snoozeDate.getTime() - Date.now();
      }
    }

    if (snoozeDate) {
      const [leadRow] = await this.db.db
        .select({ name: leads.name })
        .from(leads)
        .where(eq(leads.id, access.leadId))
        .limit(1);

      await this.followupsService.createFollowup(access.orgId, {
        leadId: access.leadId,
        type: 'human_initiated',
        subject: noteText.slice(0, 120) || 'Agent scheduled follow-up',
        plannedMessage: null,
        aiRationale: 'Scheduled from Action Card personal reply',
        dueAt: snoozeDate.toISOString(),
      });

      await this.db.db.insert(leadActivities).values({
        organizationId: access.orgId,
        leadId: access.leadId,
        type: 'other',
        description: `Next follow-up scheduled for ${snoozeDate.toLocaleString('en-IN', { timeZone: await loadOrgTimezone(this.db.db, access.orgId) })}`,
        performedById: access.agentId,
        metadata: {
          nfdDueAt: snoozeDate.toISOString(),
          source: 'action_card_personal_reply',
          leadName: leadRow?.name || null,
        },
      });
    }

    await this.inboxService.syncAgentCustomerFacingAction(
      access.orgId,
      access.conversationId,
      access.leadId,
      staleDelayMs,
      snoozeDate?.toISOString(),
    );

    await this.escalationTasks.onAgentAction(
      access.orgId,
      access.leadId,
      'personal_ack',
    );

    return { success: true };
  }

  async submitAgentFeedback(
    leadId: string,
    agentId: string,
    body: {
      stageId?: string;
      reassignToUserId?: string;
      aiContext?: string;
      resumeAi?: boolean;
      saleValue?: number;
      valueSkipped?: boolean;
    },
  ) {
    const access = await this.resolveAgentAccess(leadId, agentId);

    const [lead] = await this.db.db
      .select()
      .from(leads)
      .where(eq(leads.id, access.leadId))
      .limit(1);
    if (!lead) throw new NotFoundException('Lead not found');

    if (body.stageId && body.stageId !== lead.stageId) {
      const [stage] = await this.db.db
        .select({
          id: leadStages.id,
          name: leadStages.name,
          kind: leadStages.kind,
        })
        .from(leadStages)
        .where(
          and(
            eq(leadStages.id, body.stageId),
            eq(leadStages.organizationId, access.orgId),
          ),
        )
        .limit(1);
      if (!stage) {
        throw new BadRequestException('Invalid stage for this organization');
      }

      const isWon = stage.kind === 'won';
      const isLost = stage.kind === 'lost';
      const isFuture = stage.kind === 'future';

      await this.db.db
        .update(leads)
        .set({
          stageId: body.stageId,
          ...(isWon || isLost || isFuture ? { isOpen: false } : {}),
          ...(isWon || isLost ? { reviewStatus: 'resolved' as const } : {}),
          updatedAt: new Date(),
        })
        .where(eq(leads.id, access.leadId));

      // Same record as every other stage path: the stage_change activity (lead timeline, funnel) and
      // the shared stage event (experience-ledger outcome, Meta signal, AI Employees).
      const activity = stageChangeActivity({
        fromStageId: lead.stageId ?? null,
        toStageId: body.stageId,
        toStageName: stage.name,
        description: `Stage updated to ${stage.name} via Agent Feedback`,
        metadata: { source: 'agent_feedback' },
      });
      await this.db.db.insert(leadActivities).values({
        organizationId: access.orgId,
        leadId: access.leadId,
        type: activity.type,
        description: activity.description,
        metadata: activity.metadata,
        performedById: access.agentId,
      });
      void this.domainEvents?.leadStageChanged({
        organizationId: access.orgId,
        leadId: access.leadId,
        fromStageId: lead.stageId ?? null,
        toStageId: body.stageId,
        toStageKind: stage.kind,
        source: 'agent_feedback',
        userId: access.agentId,
      });

      if (isWon) {
        await this.customersService.upsertOnWon({
          organizationId: access.orgId,
          leadId: access.leadId,
          phone: lead.phone,
          name: lead.name,
          email: lead.email,
          company: lead.company,
          value: lead.value,
        });
        await this.escalationTasks.onLeadClosed(
          access.orgId,
          access.leadId,
          'lead_won',
        );
        // Sales ledger (S1 / S3): the Won from the action card is a sale, with the amount the agent
        // gave or an explicit skip. No-op while the ledger is off.
        const saleValue =
          typeof body.saleValue === 'number' && Number.isFinite(body.saleValue) && body.saleValue > 0
            ? body.saleValue
            : null;
        const marked: LeadMarkedCustomerEvent = {
          organizationId: access.orgId,
          leadId: access.leadId,
          userId: access.agentId,
          saleValue,
          valueSkipped: saleValue === null && body.valueSkipped === true,
          via: 'action_card',
        };
        this.events?.emit(LEAD_MARKED_CUSTOMER_EVENT, marked);
        await this.followupLifecycle.onLeadClosed(
          access.leadId,
          access.orgId,
          'won',
        );
      } else if (isLost) {
        await this.escalationTasks.onLeadClosed(
          access.orgId,
          access.leadId,
          'lead_lost',
        );
        await this.followupLifecycle.onLeadClosed(
          access.leadId,
          access.orgId,
          'lost',
        );
      }
    }

    if (
      body.reassignToUserId &&
      body.reassignToUserId !== lead.assignedUserId
    ) {
      const [assignee] = await this.db.db
        .select({ userId: organizationMemberships.userId })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, access.orgId),
            eq(organizationMemberships.userId, body.reassignToUserId),
          ),
        )
        .limit(1);
      if (!assignee) {
        throw new BadRequestException('Invalid assignee for this organization');
      }
      const previousAssigneeId = lead.assignedUserId ?? null;
      await writeSyncedAssignees(this.db.db, {
        leadId: access.leadId,
        conversationId: access.conversationId,
        assignee: body.reassignToUserId,
        syncOpenTasks: false,
      });
      try {
        const [assigneeUser] = await this.db.db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, body.reassignToUserId))
          .limit(1);
        await this.escalationTasks.onLeadReassign({
          organizationId: access.orgId,
          leadId: access.leadId,
          conversationId: access.conversationId,
          newAssigneeId: body.reassignToUserId,
          previousAssigneeId,
          newAssigneeName: assigneeUser?.name || 'Agent',
        });
      } catch {
        /* non-blocking */
      }
    }

    if (body.aiContext?.trim() && !body.resumeAi) {
      await this.agentGuidance.applyInstruction({
        organizationId: access.orgId,
        leadId: access.leadId,
        instruction: body.aiContext.trim(),
        performedById: access.agentId,
      });
    }

    if (body.resumeAi) {
      await this.inboxService.resumeAi(
        access.orgId,
        access.agentId,
        access.conversationId,
        {
          hint: body.aiContext?.trim(),
          skipMessageReplay: true,
        },
      );
    } else if (body.aiContext?.trim()) {
      /* hint only — task stays open */
    }

    if (body.resumeAi) {
      await this.escalationTasks.onAgentAction(
        access.orgId,
        access.leadId,
        'guide_and_resume',
      );
    }

    return { success: true, message: 'Updates saved' };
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
          typeof value === 'string'
            ? value
            : typeof value === 'number' || typeof value === 'boolean'
              ? String(value)
              : value == null
                ? ''
                : JSON.stringify(value),
      }));
  }

  /** What the agent should look at first: the customer's latest message. */
  private async buildMissingInfoForAgent(
    conversationId: string | null,
  ): Promise<MissingInfoForAgent[]> {
    if (!conversationId) return [];
    const [lastCustomer] = await this.db.db
      .select({ content: messages.content })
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
    if (!lastCustomer?.content) return [];
    return [
      {
        label: 'Latest from customer',
        hint: parseOutboundMessageText(lastCustomer.content).slice(0, 120),
      },
    ];
  }
}
