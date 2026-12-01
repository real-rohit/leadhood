import { filledFormCondition } from '../operations/forms/form-lead-link.util.js';
import { orgAppUrl } from '../app-domains/app-domain.service.js';
import { isSegmentAllowedForPhone } from '../ai/services/orchestration-v2/resolve-phone-based-segment.util.js';
import { importRowCountry, shouldPrependDefaultCountryCode } from './import-phone-country.util.js';
import { readLeadAggregation, isSharedMemoryExhaustion, type LeadAggregationDb } from './utils/lead-aggregation.util.js';
import { importPhoneKey, existingInternationalImportKey } from './utils/import-phone.util.js';
import {
  pickLatestPriorDeal,
  returningDealLink,
  type PriorDealCandidate,
} from './utils/import-returning-deal.util.js';
import { collectLeadIdPages } from './utils/lead-id-pages.util.js';
import {
  runsStageSideEffects,
  shouldRerunStageRouting,
  stageChangeActivity,
  undoOpenState,
  type LeadUpdateWriteOptions,
} from './utils/stage-undo.util.js';
import { segmentPlaybooks } from '../../core/database/schema/business_rules.js';
import { resolveRequiredFields } from '../ai/services/orchestration-v2/resolve-required-fields.util.js';
import { buildImportOrchestrationFacts, buildImportStateRow } from './utils/import-orchestration-facts.util.js';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { LEAD_MARKED_CUSTOMER_EVENT, type LeadMarkedCustomerEvent } from '../sales/contracts.js';
import {
  VENDOR_DETECTED_EVENT,
  isVendorSegment,
  type VendorDetectedEvent,
} from '../vendors/vendor-guard.js';
import { LEAD_CONTEXT_CHANGED, type LeadContextChangedEvent } from '../ai/constants/lead-context-events.js';
import { recordAiMistake } from '../ai/utils/ai-mistakes.util.js';
import { buildSegmentCorrection, CORRECTION_MESSAGE_WINDOW } from '../nurture/utils/segment-correction.util.js';
import { humanLabelToSegmentSlug, isRejected, pushRejected } from '../nurture/utils/segment-decision.util.js';
import type { LeadNurtureMeta } from '../../core/database/schema/leads.js';
import { buildSegmentView } from './utils/segment-view.util.js';
import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  Inject,
  forwardRef,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { EventBusService } from '../../core/events/event-bus.service.js';
import { DatabaseService } from '../../core/database/database.service.js';
import { RealtimeGateway } from '../../infrastructure/realtime/realtime.gateway';
import {
  leads,
  leadActivities,
  leadNotes,
  leadProducts,
  leadEnquiries,
  leadStages,
  leadStates,
  products,
  users,
  conversations,
  messages,
  organizationMemberships,
  whatsappInstances,
  instagramInstances,
  messengerInstances,
  tasks,
  nurtureSegments,
  nurtureEngagementStatuses,
  nurtureIntents,
  leadFollowups,
  customerPurchases,
} from '../../core/database/schema/index.js';
import { metaAdAttributions } from '../../core/database/schema/meta_ads.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { shouldTriggerHighValueHandoff } from './utils/high-value-deal.util.js';

import {
  eq,
  and,
  or,
  ilike,
  isNull,
  sql,
  desc,
  inArray,
  notInArray,
  asc,
  count,
  gt,
  type SQL,
} from 'drizzle-orm';
import {
  ORG_PHONE_CONVERSATION_LOCK_NS,
  isPgUniqueViolation,
} from './utils/conversation-lead-lock.util.js';
import {
  leadOriginIndiaMartCond,
  leadOriginInstanceCond,
  leadOriginChannelCond,
} from './utils/lead-origin-filter.util.js';
import {
  effectiveLeadSourceSql,
  isNonChannelLeadSource,
} from './utils/lead-source.util.js';
import { leadSourceBreakdownResult, resolveLeadPeriod } from './utils/lead-period.util.js';
import {
  isAnyOrgInternalPhone,
  loadOrgInternalPhones,
} from './utils/org-internal-phones.loader.js';
import { isOrgInternalCustomerPhone } from './utils/org-internal-phone.util.js';
import { SocialWhatsAppMergeService } from './services/social-whatsapp-merge.service.js';
import { PhoneCallEventsService } from '../agent-reports/phone-call-events.service.js';
import { CreateLeadDto } from './dto/create-lead.dto';
import { UpdateLeadDto } from './dto/update-lead.dto';
import { UpdateAiFactsDto } from './dto/update-ai-facts.dto';
import { LeadQueryDto } from './dto/lead-query.dto';
import {
  getHumanConfirmedFacts,
  HUMAN_CONFIRMED_FACTS_KEY,
} from './utils/human-confirmed-facts.util.js';
import { FIELD_CONFLICTS_KEY, getFieldConflicts } from './utils/field-provenance.util.js';
import { LeadFieldsService } from './lead-fields/lead-fields.service.js';
import { agentLeadSummaryText } from './utils/agent-lead-summary.util.js';
import { StageProgressionService } from './stage-progression.service.js';
import { AiStopLabelsService } from '../inbox/ai-stop-labels/ai-stop-labels.service.js';
import {
  DEFAULT_LEAD_FIELD_INDEX,
  isLeadSignalKey,
  type LeadFieldIndex,
  type LeadFieldRole,
} from './utils/lead-fields.util.js';
import {
  buildLeadProfile,
  displayProfileValue,
  DECLINED,
  NOT_RELEVANT,
  resolvedLeadFields,
  type ProfileSource,
} from './utils/lead-profile.util.js';
import { leadFieldValueSql } from './filter/lead-field-value.sql.js';
import { LeadFunnelService } from './lead-funnel.service.js';
import { AddNoteDto } from './dto/add-note.dto';
import { AssignLeadDto } from './dto/assign-lead.dto';
import { UpdateProductsDto } from './dto/update-products.dto';
import { UpdateAiStatusDto } from './dto/update-ai-status.dto';
import { AgentFeedbackDto } from './dto/agent-feedback.dto';
import { AgentGuidanceService } from '../ai/services/escalation-arbiter/agent-guidance.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { withHumanInboxActivity } from '../inbox/utils/human-inbox-activity.util.js';
import { applyContactBlock } from '../inbox/utils/block-contact-rows.js';
import {
  assignedUserCondition,
  assignedUserSqlAnd,
  canAccessAssignedUser,
  isAgent,
  RequestScope,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { assertCanReassign } from '../../core/auth/rbac/reassign.util.js';
import { LeadFilterCatalogService } from './filter/lead-filter-catalog.service.js';
import { LeadInsightCanonicalizerService } from './filter/lead-insight-canonicalizer.service.js';
import { LeadFilterSqlBuilder } from './filter/lead-filter-sql.builder.js';
import { parseFiltersParam, omitFieldsFromFiltersJson } from './filter/lead-filter.util.js';
import { FollowupLifecycleService } from '../followups/followup-lifecycle.service.js';
import {
  normalizePhoneNumber,
  phoneDigitsForSearch,
  shouldSyncPhoneToLead,
  toEvolutionCustomerPhone,
  preserveSocialIdentityMemory,
  toStoredLeadPhone,
} from './utils/phone.util.js';
import {
  MISSING_FILTER_VALUE,
  phoneCallingCodeSql,
} from './utils/phone-country.util.js';
import { parseCsvQueryParam } from './utils/csv-query.util.js';
import { latestCustomerMessagePerConversationSql } from './utils/lead-list-last-message.sql.js';
import { detectChannel } from '../ai/utils/channel-detection.util.js';
import { RuntimeStateService } from '../ai/services/lead-runtime/runtime-state.service.js';
import { bridgeAgentNoteToAdminHints } from '../ai/utils/agent-note-bridge.util.js';
import { ImportLeadsDto, resolveImportPriority, type ImportLeadPriority } from './dto/import-leads.dto.js';
import {
  buildImportExtractedData,
  cleanImportText,
  mergeUnmappedImportFields,
} from './utils/import-extracted-facts.util.js';
import {
  matchNurtureSegment,
  summarizeImportSegmentLabels,
  uniqueImportSegmentSlug,
} from './utils/import-segment.util.js';
import {
  pickImportAssignee,
  parseImportAssignStrategy,
  resolveImportAssignmentPlan,
} from './utils/import-assignment.util.js';
import { labelsFromTagsUpdate } from '../../shared/utils/labels-tags-sync.util.js';
import { canCreateTags, keepAllowedTags } from '../../shared/utils/tag-governance.util.js';
import {
  resolveSyncedAssignee,
  writeSyncedAssignees,
} from '../../shared/utils/assignee-sync.util.js';
import { CustomersService } from '../customers/customers.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { isAiProviderWaitingPause } from '../ai/utils/ai-provider-waiting.util.js';
import { resolveInstanceAiMode } from '../../shared/utils/instance-ai-mode.util.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { swrCache } from '../../core/redis/swr-cache.util.js';
import { createHash, randomUUID } from 'crypto';
import {
  loadOrgTimezone,
} from '../../shared/utils/org-timezone.util.js';
import { parseClientDateTime } from '../../shared/utils/client-datetime.util.js';
import { LeadRoutingService } from './routing/lead-routing.service.js';
import { DomainEventsService } from '../ai-employees/events/domain-events.service.js';
import { stageMoveSourceOf } from '../ai-employees/events/event-rules.util.js';

export type AiProviderResumeJobStatus = 'running' | 'completed' | 'failed';

/** Progress payload for async AI-provider resume (Redis-backed). */
export interface AiProviderResumeJob {
  jobId: string;
  organizationId: string;
  startedByUserId: string;
  status: AiProviderResumeJobStatus;
  total: number;
  processed: number;
  resumedCount: number;
  skippedCount: number;
  failedCount: number;
  currentLeadName: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  error: string | null;
}

type LeadRecordForFields = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
  company?: string | null;
  customerData?: unknown;
  aiMemory?: unknown;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class LeadsService {
  private readonly logger = new Logger(LeadsService.name);
  private static readonly PROVIDER_RESUME_JOB_TTL_SEC = 2 * 60 * 60;
  private static readonly PROVIDER_RESUME_STALE_MS = 10 * 60 * 1000;
  private readonly instanceMapCache = new Map<
    string,
    { at: number; map: Record<string, { channel: string; name: string }> }
  >();
  private static readonly INSTANCE_MAP_TTL_MS = 30_000;

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly realtimeGateway: RealtimeGateway,
    @InjectQueue('outbound-messages') private readonly outboundQueue: Queue,
    private readonly eventBus: EventBusService,
    private readonly agentGuidance: AgentGuidanceService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    private readonly leadFilterCatalogService: LeadFilterCatalogService,
    private readonly leadInsightCanonicalizer: LeadInsightCanonicalizerService,
    @Inject(forwardRef(() => FollowupLifecycleService))
    private readonly followupLifecycleService: FollowupLifecycleService,
    private readonly runtimeStateService: RuntimeStateService,
    private readonly customersService: CustomersService,
    private readonly redis: RedisService,
    private readonly socialWhatsAppMerge: SocialWhatsAppMergeService,
    private readonly phoneCallEvents: PhoneCallEventsService,
    private readonly leadFunnel: LeadFunnelService,
    @Inject(forwardRef(() => EscalationTaskService))
    private readonly escalationTasks: EscalationTaskService,
    @Optional() private readonly events?: EventEmitter2,
    @Optional() private readonly leadFields?: LeadFieldsService,
    @Optional()
    @Inject(forwardRef(() => StageProgressionService))
    private readonly stageProgression?: StageProgressionService,
    @Optional() private readonly aiStopLabels?: AiStopLabelsService,
    @Optional()
    @Inject(forwardRef(() => LeadRoutingService))
    private readonly leadRouting?: LeadRoutingService,
    /** AI Employees v2 outbox (lead.stage_changed); a no-op unless aiEmployeesV2 is on. */
    @Optional() private readonly domainEvents?: DomainEventsService,
  ) {}

  private async leadFieldIndex(organizationId: string): Promise<LeadFieldIndex | undefined> {
    return this.leadFields?.index(organizationId);
  }

  /**
   * A lead tag (or a chat label mirrored from it) that names a customer type sets that type on the
   * lead with source 'human' — the same rule the inbox applies to chat labels (inbox.applyTypeLabel):
   * a type staff set by hand stays, a type rejected in the last 30 days is not re-applied, a phone
   * rule that forbids the type wins (updateNurtureFields throws, caught by the caller).
   */
  private async applyTypeTag(
    organizationId: string,
    leadId: string,
    tags: string[],
    chatLabels: string[],
    scope?: RequestScope,
  ): Promise<void> {
    const signals = [...(tags ?? []), ...(chatLabels ?? [])].map((t) => String(t ?? '').trim()).filter(Boolean);
    if (!signals.length) return;
    const [segments, playbooks] = await Promise.all([
      this.databaseService.db
        .select({
          id: nurtureSegments.id,
          slug: nurtureSegments.slug,
          label: nurtureSegments.label,
          classificationCriteria: nurtureSegments.classificationCriteria,
        })
        .from(nurtureSegments)
        .where(and(eq(nurtureSegments.organizationId, organizationId), eq(nurtureSegments.isActive, true))),
      this.databaseService.db
        .select({ segmentId: segmentPlaybooks.segmentId, mode: segmentPlaybooks.mode })
        .from(segmentPlaybooks)
        .where(eq(segmentPlaybooks.organizationId, organizationId)),
    ]);
    if (!segments.length) return;
    const modeBySegment = new Map(playbooks.map((p) => [p.segmentId, p.mode as string | null]));
    const match = humanLabelToSegmentSlug(
      signals,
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
    const [lead] = await this.databaseService.db
      .select({ id: leads.id, segmentId: leads.segmentId, segmentSource: leads.segmentSource, nurtureMeta: leads.nurtureMeta })
      .from(leads)
      .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
      .limit(1);
    if (!lead || lead.segmentSource === 'human' || lead.segmentId === segment.id) return;
    const rejected = (lead.nurtureMeta as LeadNurtureMeta | null)?.segment?.rejected;
    if (isRejected(rejected, segment.slug.toLowerCase(), new Date())) return;
    await this.updateNurtureFields(organizationId, scope?.userId || '', leadId, { segmentId: segment.id }, scope);
  }

  /** §10ba: a lead note / call log changed what the AI should know — refresh the lead's summary soon. */
  private async emitLeadContextChanged(
    organizationId: string,
    leadId: string,
    reason: LeadContextChangedEvent['reason'],
    conversationId?: string | null,
  ): Promise<void> {
    if (!this.events) return;
    let convId = conversationId || null;
    if (!convId) {
      const [row] = await this.databaseService.db
        .select({ conversationId: leads.conversationId })
        .from(leads)
        .where(and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)))
        .limit(1);
      convId = row?.conversationId || null;
    }
    if (convId) this.events.emit(LEAD_CONTEXT_CHANGED, { organizationId, conversationId: convId, reason });
  }

  /**
   * Create a new lead
   */
  async create(
    organizationId: string,
    performedById: string | null,
    dto: CreateLeadDto,
    scope?: RequestScope,
  ) {
    const { fields, ...rest } = dto;
    if (!fields || !Object.keys(fields).length)
      return this.createLeadRow(organizationId, performedById, rest, scope);
    // Lead Fields given at creation: column fields fill the lead's own columns (unless set
    // explicitly), the rest are saved as agent-confirmed facts once the lead exists.
    const parts = await this.partitionLeadFields(organizationId, fields);
    for (const [col, value] of Object.entries(parts.columns)) {
      const k = col as 'name' | 'phone' | 'email' | 'company';
      if (value && !(rest as Record<string, unknown>)[k]) (rest as Record<string, unknown>)[k] = value;
    }
    const lead = await this.createLeadRow(organizationId, performedById, rest, scope);
    if (lead?.id && Object.keys(parts.set).length)
      await this.saveLeadFieldFacts(lead.id, parts.set, [], performedById);
    return lead;
  }

  /** Drop tags a non-admin may not add (not on the lead and not in the org tag list). */
  private async allowedTagsFor(
    organizationId: string,
    previous: string[] | null | undefined,
    next: string[],
  ): Promise<string[]> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const catalog = (org?.settings as Record<string, unknown> | null)?.inboxLabelCatalog;
    return keepAllowedTags(previous, next, Array.isArray(catalog) ? (catalog as string[]) : []).tags;
  }

  private async createLeadRow(
    organizationId: string,
    performedById: string | null,
    dto: CreateLeadDto,
    scope?: RequestScope,
  ) {
    if (dto.tags?.length && scope && !canCreateTags(scope.role)) {
      dto = { ...dto, tags: await this.allowedTagsFor(organizationId, [], dto.tags) };
    }
    if (
      dto.phone &&
      (await isAnyOrgInternalPhone(this.databaseService.db, organizationId, [dto.phone]))
    ) {
      throw new BadRequestException(
        'This is one of your organization phone numbers (team member, WhatsApp number or Settings → Organization Phone Numbers) — it cannot be a lead.',
      );
    }
    // Agents can only create leads assigned to themselves.
    if (scope && isAgent(scope.role)) {
      dto = { ...dto, assignedUserId: scope.userId };
    } else if (dto.assignedUserId !== undefined) {
      await assertCanReassign(
        this.databaseService.db,
        organizationId,
        scope,
        dto.assignedUserId ?? null,
      );
    }

    // Same phone already has an open (non-won/lost) lead → reuse it instead of
    // creating a duplicate. Never steal another agent's lead/chat on create
    // (privacy): only claim unassigned leads; otherwise reject with owner info.
    const claimerId = scope?.userId ?? performedById;
    if (dto.phone?.trim()) {
      const existing = await this.findReusableLeadByPhone(
        organizationId,
        dto.phone,
      );
      if (existing) {
        const ownerId = existing.assignedUserId;
        if (ownerId && claimerId && ownerId !== claimerId) {
          const [owner] = await this.databaseService.db
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, ownerId))
            .limit(1);
          const ownerName = owner?.name?.trim() || 'another agent';
          throw new ConflictException({
            message: `A lead with this phone already exists and is assigned to ${ownerName}. Ask a manager to reassign it — chats stay private.`,
            code: 'LEAD_PHONE_OWNED',
            existingLeadId: existing.id,
            assignedUserId: ownerId,
            assignedUserName: ownerName,
          });
        }
        if (claimerId && !ownerId) {
          // Unassigned open lead — safe to claim for the creator.
          return this.claimExistingLeadOnCreate(
            organizationId,
            performedById,
            existing,
            claimerId,
          );
        }
        // Already theirs (or no claimer) — still ensure conversation is linked.
        return this.ensureLeadConversationLinked(
          organizationId,
          existing,
          existing.assignedUserId ?? claimerId,
        );
      }
    }

    const result = await this.databaseService.db.transaction(async (tx) => {
      let initialStageId = dto.stageId;
      if (!initialStageId) {
        const [firstStage] = await tx
          .select()
          .from(leadStages)
          .where(eq(leadStages.organizationId, organizationId))
          .orderBy(leadStages.order)
          .limit(1);
        if (firstStage) {
          initialStageId = firstStage.id;
        }
      }

      let conversationId = dto.conversationId || null;
      if (!conversationId && dto.phone?.trim()) {
        const conv = await this.findOrCreateConversationForPhone(
          tx,
          organizationId,
          dto.phone,
          dto.assignedUserId || null,
        );
        conversationId = conv?.id ?? null;
      }

      // Privacy: never attach / reassign another agent's existing chat on create.
      if (conversationId) {
        const [conv] = await tx
          .select({ assignedUserId: conversations.assignedUserId })
          .from(conversations)
          .where(eq(conversations.id, conversationId))
          .limit(1);
        const convOwner = conv?.assignedUserId ?? null;
        const creatorId = dto.assignedUserId || claimerId || null;
        if (convOwner && creatorId && convOwner !== creatorId) {
          const [owner] = await tx
            .select({ name: users.name })
            .from(users)
            .where(eq(users.id, convOwner))
            .limit(1);
          const ownerName = owner?.name?.trim() || 'another agent';
          throw new ConflictException({
            message: `This phone already has a chat assigned to ${ownerName}. Ask a manager to reassign it — chats stay private.`,
            code: 'CONVERSATION_PHONE_OWNED',
            assignedUserId: convOwner,
            assignedUserName: ownerName,
            conversationId,
          });
        }
      }

      let assignee = dto.assignedUserId || null;
      if (conversationId && !assignee) {
        const [linkedConv] = await tx
          .select({ assignedUserId: conversations.assignedUserId })
          .from(conversations)
          .where(eq(conversations.id, conversationId))
          .limit(1);
        assignee = linkedConv?.assignedUserId || null;
      }

      const [newLead] = await tx
        .insert(leads)
        .values({
          organizationId,
          name: dto.name,
          email: dto.email || null,
          phone: dto.phone ? toStoredLeadPhone(dto.phone) || dto.phone : null,
          company: dto.company || null,
          value: dto.value ? dto.value.toString() : '0.00',
          priority: dto.priority || 'medium',
          stageId: initialStageId || null,
          tags: dto.tags || [],
          source: dto.source || 'manual',
          conversationId,
          assignedUserId: assignee,
          segmentId: dto.segmentId || null,
          // A type given at creation (form or MCP create_lead) is a person's decision.
          segmentSource: dto.segmentId ? 'human' : null,
          customerData: dto.customerData || {},
          industryData: dto.industryData || {},
          aiMemory: dto.aiMemory || {},
        })
        .returning();

      // Create lead activity
      await tx.insert(leadActivities).values({
        organizationId,
        leadId: newLead.id,
        type: 'lead_created',
        description: 'Lead was created',
        performedById,
      });

      // Keep the linked conversation's assignee / active lead in sync.
      if (conversationId) {
        await tx
          .update(conversations)
          .set({
            activeLeadId: newLead.id,
            deletedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, conversationId));
        if (assignee) {
          await writeSyncedAssignees(tx, {
            leadId: newLead.id,
            conversationId,
            assignee,
          });
        }
      }

      return newLead;
    });

    // Notify organization
    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:created',
      result,
    );

    let channel: 'whatsapp' | 'instagram' | 'messenger' | 'email' | undefined;
    let providerInstanceId: string | undefined;
    if (result.conversationId) {
      const [recentMsg] = await this.databaseService.db
        .select({ metadata: messages.metadata })
        .from(messages)
        .where(eq(messages.conversationId, result.conversationId))
        .orderBy(desc(messages.createdAt))
        .limit(1);
      const meta = recentMsg?.metadata as
        | { channel?: string; providerInstanceId?: string }
        | undefined;
      if (
        meta?.channel === 'instagram' ||
        meta?.channel === 'messenger' ||
        meta?.channel === 'whatsapp'
      ) {
        channel = meta.channel;
      }
      providerInstanceId = meta?.providerInstanceId;
    } else if (result.phone) {
      channel = await detectChannel(this.databaseService, result.phone, null);
    }

    void this.eventBus
      .dispatch('lead.created', {
        organizationId,
        timestamp: new Date(),
        leadId: result.id,
        source: 'manual_crm',
        channel,
        providerInstanceId,
      })
      .catch((err: Error) => {
        this.logger.error(
          `Failed to dispatch lead.created for ${result.id}: ${err.message}`,
        );
      });

    return result;
  }

  /**
   * Find an existing non-won/lost lead for the same phone (last-10 digit match).
   * Prefers conversation-linked leads, then newest.
   */
  private async findReusableLeadByPhone(
    organizationId: string,
    phone: string,
  ): Promise<typeof leads.$inferSelect | null> {
    const last10 = normalizePhoneNumber(phone).slice(-10);
    if (last10.length < 10) return null;

    const [existing] = await this.databaseService.db
      .select({ lead: leads })
      .from(leads)
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
          or(
            isNull(leads.stageId),
            sql`${leadStages.kind} NOT IN ('won', 'lost')`,
          ),
        ),
      )
      .orderBy(
        sql`(${leads.conversationId} IS NOT NULL) DESC`,
        desc(leads.createdAt),
      )
      .limit(1);

    return existing?.lead ?? null;
  }

  /**
   * Find conversation by phone (Evolution format + last-10 fallback) or create one.
   * Reused chats keep their current assignee so import can inherit it.
   */
  private async findOrCreateConversationForPhone(
    tx: any,
    organizationId: string,
    phone: string,
    assignedUserId: string | null,
    includesCountryCode = false,
  ): Promise<{ id: string; assignedUserId: string | null } | null> {
    const evoPhone = includesCountryCode ? phone.replace(/\D/g, '') : toEvolutionCustomerPhone(phone);
    if (!evoPhone) return null;

    const last10 = evoPhone.slice(-10);
    const convCols = {
      id: conversations.id,
      assignedUserId: conversations.assignedUserId,
    };

    const [exact] = await tx
      .select(convCols)
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          eq(conversations.customerPhone, evoPhone),
          isNull(conversations.deletedAt),
        ),
      )
      .orderBy(
        sql`${conversations.lastMessageAt} DESC NULLS LAST`,
        desc(conversations.createdAt),
      )
      .limit(1);

    if (exact) {
      return {
        id: exact.id,
        assignedUserId: exact.assignedUserId ?? null,
      };
    }

    const [fuzzy] = await tx
      .select(convCols)
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          sql`right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) = ${last10}`,
          includesCountryCode
            ? sql`regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g') = ${evoPhone}`
            : undefined,
        ),
      )
      .orderBy(desc(conversations.updatedAt))
      .limit(1);

    if (fuzzy) {
      return {
        id: fuzzy.id,
        assignedUserId: fuzzy.assignedUserId ?? null,
      };
    }

    try {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(${ORG_PHONE_CONVERSATION_LOCK_NS}, hashtext(${organizationId + ':' + evoPhone}))`,
      );

      const [existingAfterLock] = await tx
        .select(convCols)
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            eq(conversations.customerPhone, evoPhone),
            isNull(conversations.deletedAt),
          ),
        )
        .orderBy(
          sql`${conversations.lastMessageAt} DESC NULLS LAST`,
          desc(conversations.createdAt),
        )
        .limit(1);
      if (existingAfterLock) {
        return {
          id: existingAfterLock.id,
          assignedUserId: existingAfterLock.assignedUserId ?? null,
        };
      }

      const [created] = await tx
        .insert(conversations)
        .values({
          organizationId,
          customerPhone: evoPhone,
          status: 'open',
          unreadCount: 0,
          assignedUserId: assignedUserId || null,
          ...(assignedUserId ? { aiStatus: 'paused_by_system' as const } : {}),
          ...withHumanInboxActivity(new Date()),
        })
        .returning(convCols);

      return created
        ? {
            id: created.id,
            assignedUserId: created.assignedUserId ?? assignedUserId ?? null,
          }
        : null;
    } catch (err) {
      if (!isPgUniqueViolation(err)) throw err;
      const [winner] = await tx
        .select(convCols)
        .from(conversations)
        .where(
          and(
            eq(conversations.organizationId, organizationId),
            eq(conversations.customerPhone, evoPhone),
            isNull(conversations.deletedAt),
          ),
        )
        .orderBy(
          sql`${conversations.lastMessageAt} DESC NULLS LAST`,
          desc(conversations.createdAt),
        )
        .limit(1);
      return winner
        ? {
            id: winner.id,
            assignedUserId: winner.assignedUserId ?? null,
          }
        : null;
    }
  }

  /**
   * Ensure a lead has a conversation linked (create or attach existing by phone)
   * and that lead ↔ conversation assignees stay aligned.
   */
  private async ensureLeadConversationLinked(
    organizationId: string,
    lead: typeof leads.$inferSelect,
    assignedUserId: string | null | undefined,
  ): Promise<typeof leads.$inferSelect> {
    const assignee = assignedUserId || lead.assignedUserId || null;

    // Already linked — still heal assignee drift in both directions.
    if (lead.conversationId) {
      const [conv] = await this.databaseService.db
        .select({ assignedUserId: conversations.assignedUserId })
        .from(conversations)
        .where(eq(conversations.id, lead.conversationId))
        .limit(1);
      const synced = resolveSyncedAssignee(conv?.assignedUserId, assignee);
      if (synced) {
        if (
          synced !== (lead.assignedUserId ?? null) ||
          synced !== (conv?.assignedUserId ?? null)
        ) {
          await writeSyncedAssignees(this.databaseService.db, {
            leadId: lead.id,
            conversationId: lead.conversationId,
            assignee: synced,
          });
        }
      }
      await this.databaseService.db
        .update(conversations)
        .set({
          activeLeadId: lead.id,
          deletedAt: null,
          ...(!conv?.assignedUserId && synced
            ? { aiStatus: 'paused_by_system' as const }
            : {}),
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, lead.conversationId));
      if (synced && synced !== lead.assignedUserId) {
        return { ...lead, assignedUserId: synced };
      }
      return lead;
    }

    if (!lead.phone?.trim()) {
      return lead;
    }

    return this.databaseService.db.transaction(async (tx) => {
      const conv = await this.findOrCreateConversationForPhone(
        tx,
        organizationId,
        lead.phone!,
        assignee,
      );
      if (!conv) return lead;
      const conversationId = conv.id;

      const [updated] = await tx
        .update(leads)
        .set({
          conversationId,
          updatedAt: new Date(),
        })
        .where(
          and(eq(leads.organizationId, organizationId), eq(leads.id, lead.id)),
        )
        .returning();

      await tx
        .update(conversations)
        .set({
          ...(assignee
            ? {
                assignedUserId: assignee,
                aiStatus: 'paused_by_system' as const,
              }
            : {}),
          activeLeadId: lead.id,
          deletedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conversationId));

      return updated ?? lead;
    });
  }

  /**
   * Claim an *unassigned* reusable lead (and its conversation) for the user who
   * tried to create a duplicate. Owned leads must not be claimed here — callers
   * throw ConflictException instead (privacy).
   */
  private async claimExistingLeadOnCreate(
    organizationId: string,
    performedById: string | null,
    existing: typeof leads.$inferSelect,
    claimerId: string,
  ) {
    const [claimer] = await this.databaseService.db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, claimerId))
      .limit(1);
    const claimerName = claimer?.name || 'agent';

    const result = await this.databaseService.db.transaction(async (tx) => {
      let conversationId = existing.conversationId;
      if (!conversationId && existing.phone?.trim()) {
        const conv = await this.findOrCreateConversationForPhone(
          tx,
          organizationId,
          existing.phone,
          claimerId,
        );
        conversationId = conv?.id ?? null;
      }

      const [updated] = await tx
        .update(leads)
        .set({
          assignedUserId: claimerId,
          ...(conversationId ? { conversationId } : {}),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(leads.organizationId, organizationId),
            eq(leads.id, existing.id),
          ),
        )
        .returning();

      await tx.insert(leadActivities).values({
        organizationId,
        leadId: existing.id,
        type: 'assignment',
        description: `Lead assigned to ${claimerName} (reused on create)`,
        metadata: {
          assignedUserId: claimerId,
          reason: 'reuse_on_create',
        },
        performedById,
      });

      if (conversationId) {
        await tx
          .update(conversations)
          .set({
            assignedUserId: claimerId,
            aiStatus: 'paused_by_system',
            activeLeadId: existing.id,
            deletedAt: null,
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, conversationId));
      }

      return updated;
    });

    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:assigned',
      {
        leadId: existing.id,
        assignedUserId: claimerId,
        assignedUserName: claimerName,
        lead: result,
      },
    );

    return result;
  }

  /**
   * Bulk import leads. Segment is optional: CSV/row values are matched to
   * existing nurture segments (or created), with dto.segmentId as fallback.
   */
  /** Current orchestration field definitions, using the same resolver as RetrieveService. */
  async getImportOrchestrationOptions(organizationId: string, stageId?: string, asCustomer = false, includeSegments = true) {
    const [stages, playbooks] = await Promise.all([
      this.databaseService.db.select().from(leadStages).where(eq(leadStages.organizationId, organizationId)).orderBy(leadStages.order),
      includeSegments ? this.databaseService.db.select({ segmentId: segmentPlaybooks.segmentId, requiredFields: segmentPlaybooks.requiredFields }).from(segmentPlaybooks).where(and(eq(segmentPlaybooks.organizationId, organizationId), eq(segmentPlaybooks.isActive, true))) : Promise.resolve([]),
    ]);
    const stage = asCustomer ? stages.find(s => s.kind === 'won') : stageId ? stages.find(s => s.id === stageId) : stages.find(s => s.kind === 'open') || stages[0];
    if (stageId && !asCustomer && !stage) throw new BadRequestException('Pipeline stage not found');
    if (asCustomer && !stage) throw new BadRequestException('No Won stage configured');
    return {
      selectedStageId: stage?.id ?? null,
      stageFields: resolveRequiredFields(stage?.exitCriteria, []),
      fieldsBySegment: playbooks.map(p => ({ segmentId: p.segmentId, fields: resolveRequiredFields(stage?.exitCriteria, p.requiredFields) })),
      source: 'lead_stages.exitCriteria + active segment_playbooks.requiredFields',
      factsStore: 'lead_states.facts',
    };
  }

  async importLeads(
    organizationId: string,
    performedById: string | null,
    dto: ImportLeadsDto,
    scope?: RequestScope,
    background?: {
      indexOffset: number;
      seenInFile: Map<string, number>;
      assignmentOffset: number;
      previewAssignedCounts: Record<string, number>;
      newSegmentLabels: Set<string>;
      onProgress: (processed: number, created: number) => Promise<void>;
    },
  ) {
    const dryRun = dto.dryRun === true;
    const includesCountryCode = dto.phonesIncludeCountryCode === true;
    const importSource = cleanImportText(dto.source) || 'import';
    const importTags = [...new Set(['imported', ...(dto.asCustomer ? ['customer'] : []), ...(dto.tags || []).map(t => t.trim()).filter(Boolean)])];
    const countryCode = (dto.defaultCountryCode || '91').replace(/\D/g, '');
    // Always skip phone duplicates — skipDuplicates is reserved for future update-on-import.

    const orgSegments = await this.databaseService.db
      .select({
        id: nurtureSegments.id,
        slug: nurtureSegments.slug,
        label: nurtureSegments.label,
        sortOrder: nurtureSegments.sortOrder,
        classificationCriteria: nurtureSegments.classificationCriteria,
      })
      .from(nurtureSegments)
      .where(eq(nurtureSegments.organizationId, organizationId));
    // Phone-defined types (International Buyer = not +91) may not be given to a contradicting number.
    const segmentPhoneRules = new Map(
      orgSegments.map((s) => [s.slug, s.classificationCriteria?.phoneRule ?? null]),
    );

    let fallbackSegment: {
      id: string;
      slug: string;
      label: string;
    } | null = null;
    if (dto.segmentId) {
      const found = orgSegments.find((s) => s.id === dto.segmentId);
      if (!found) {
        throw new BadRequestException('Segment not found in this organization');
      }
      fallbackSegment = found;
    }

    type CatalogSegment = {
      id: string | null;
      slug: string;
      label: string;
    };
    const segmentCatalog: CatalogSegment[] = orgSegments.map((s) => ({
      id: s.id,
      slug: s.slug,
      label: s.label,
    }));

    const resolveRowSegment = (
      raw: string | undefined,
    ): { id: string | null; slug: string; label: string; isNew: boolean } | null => {
      const text = cleanImportText(raw);
      if (text) {
        const hit = matchNurtureSegment(text, segmentCatalog);
        if (hit) {
          return {
            id: hit.id,
            slug: hit.slug,
            label: hit.label,
            isNew: !hit.id,
          };
        }
        const slug = uniqueImportSegmentSlug(
          text,
          segmentCatalog.map((s) => s.slug),
        );
        const created: CatalogSegment = { id: null, slug, label: text };
        segmentCatalog.push(created);
        return { id: null, slug, label: text, isNew: true };
      }
      if (fallbackSegment) {
        return {
          id: fallbackSegment.id,
          slug: fallbackSegment.slug,
          label: fallbackSegment.label,
          isNew: false,
        };
      }
      return null;
    };

    const assignmentPlan = resolveImportAssignmentPlan({
      assignmentMode: dto.assignmentMode,
      assignedUserId: dto.assignedUserId,
      assigneeUserIds: dto.assigneeUserIds,
      isAgent: !!(scope && isAgent(scope.role)),
      agentUserId: scope?.userId ?? null,
    });
    const assignmentMode = assignmentPlan.mode;
    const assignStrategy = parseImportAssignStrategy(dto.assignStrategy);
    const keepExistingChatOwner = dto.keepExistingChatOwner === true;
    const reassignDuplicates =
      dto.reassignDuplicates === true && !(scope && isAgent(scope.role));

    if (assignmentMode === 'auto' && assignmentPlan.assigneeIds.length < 2) {
      throw new BadRequestException(
        'Auto-assign needs at least two sales agents',
      );
    }
    if (assignmentMode === 'single' && assignmentPlan.assigneeIds.length === 0) {
      throw new BadRequestException('Choose an agent to assign imported leads');
    }
    if (assignmentMode !== 'unassigned') {
      for (const targetId of assignmentPlan.assigneeIds) {
        await assertCanReassign(
          this.databaseService.db,
          organizationId,
          scope,
          targetId,
        );
      }
    }

    const assignedUserId =
      assignmentMode === 'single' ? assignmentPlan.assigneeIds[0] || null : null;

    let stageId = dto.stageId || null;
    const asCustomer = dto.asCustomer === true;

    if (asCustomer) {
      const [wonStage] = await this.databaseService.db
        .select({ id: leadStages.id })
        .from(leadStages)
        .where(
          and(
            eq(leadStages.organizationId, organizationId),
            eq(leadStages.kind, 'won'),
          ),
        )
        .orderBy(leadStages.order)
        .limit(1);
      if (!wonStage) {
        throw new BadRequestException(
          'No Won stage configured. Set a pipeline stage kind to "won" before importing customers.',
        );
      }
      stageId = wonStage.id;
    } else if (!stageId) {
      const [firstStage] = await this.databaseService.db
        .select({ id: leadStages.id })
        .from(leadStages)
        .where(
          and(
            eq(leadStages.organizationId, organizationId),
            eq(leadStages.kind, 'open'),
          ),
        )
        .orderBy(leadStages.order)
        .limit(1);
      if (firstStage) {
        stageId = firstStage.id;
      } else {
        const [anyFirst] = await this.databaseService.db
          .select({ id: leadStages.id })
          .from(leadStages)
          .where(eq(leadStages.organizationId, organizationId))
          .orderBy(leadStages.order)
          .limit(1);
        stageId = anyFirst?.id || null;
      }
    } else {
      const [stage] = await this.databaseService.db
        .select({ id: leadStages.id })
        .from(leadStages)
        .where(
          and(
            eq(leadStages.id, stageId),
            eq(leadStages.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!stage) {
        throw new BadRequestException('Pipeline stage not found');
      }
    }

    const orchestration = await this.getImportOrchestrationOptions(organizationId, stageId || undefined, asCustomer);
    const requiredFieldsBySegment = new Map(orchestration.fieldsBySegment.map(p => [p.segmentId, p.fields]));

    type PreviewStatus =
      | 'ready'
      | 'invalid'
      | 'duplicate'
      | 'duplicate_in_file'
      | 'will_mark_customer';
    type PreviewRow = {
      index: number;
      name: string;
      phone: string;
      email: string | null;
      company: string | null;
      city: string | null;
      state: string | null;
      product: string | null;
      leadType: string | null;
      businessType: string | null;
      segmentLabel: string | null;
      segmentIsNew: boolean;
      extractedData: Record<string, unknown> | null;
      facts: Record<string, unknown>;
      status: PreviewStatus;
      reason?: string;
      existingLeadId?: string;
      willStayUnassigned?: boolean;
      willAssignTo?: { id: string; name: string };
    };
    const preview: PreviewRow[] = [];

    const normalizedRows: Array<{
      index: number;
      name: string;
      phone: string;
      email: string | null;
      company: string | null;
      phoneKey: string;
      priority: ImportLeadPriority;
      extractedData: Record<string, unknown> | null;
      facts: Record<string, unknown>;
      segmentId: string | null;
      segmentSlug: string | null;
      segmentLabel: string | null;
      segmentIsNew: boolean;
    }> = [];

    const seenInFile = background?.seenInFile ?? new Map<string, number>();
    const indexOffset = background?.indexOffset ?? 0;

    const previewFacts = (row: ImportLeadsDto['rows'][number]) => {
      // Inbox/mobile "Lead type" is nurture segment. CSV may send either field.
      const resolved = resolveRowSegment(row.segment || row.leadType);
      const leadTypeFact =
        resolved?.label ||
        cleanImportText(row.segment) ||
        cleanImportText(row.leadType);
      const extractedData = mergeUnmappedImportFields(
        buildImportExtractedData({
          name: row.name,
          city: row.city,
          state: row.state,
          product: row.product,
          leadType: leadTypeFact,
          businessType: row.businessType,
        }),
        row.extraFields,
      );
      const facts = buildImportOrchestrationFacts(row, row.extraFields, row.facts, (resolved?.id && requiredFieldsBySegment.get(resolved.id)) || orchestration.stageFields);
      return {
        fields: {
          facts,
          priority: resolveImportPriority(row.priority, dto.priority),
          city: cleanImportText(row.city),
          state: cleanImportText(row.state),
          product: cleanImportText(row.product),
          leadType: leadTypeFact,
          businessType: cleanImportText(row.businessType),
          segmentLabel: resolved?.label ?? leadTypeFact,
          segmentIsNew: resolved?.isNew ?? false,
          extractedData,
        },
        resolved,
      };
    };

    for (let i = 0; i < dto.rows.length; i++) {
      const row = dto.rows[i];
      const { fields, resolved } = previewFacts(row);
      const rawPhone = (row.phone || '').trim();
      if (!rawPhone) {
        preview.push({
          index: i,
          name: (row.name || '').trim() || '—',
          phone: '',
          email: row.email?.trim() || null,
          company: row.company?.trim() || null,
          ...fields,
          status: 'invalid',
          reason: 'Missing phone',
        });
        continue;
      }

      let digits = rawPhone.replace(/\D/g, '');
      if (!digits) {
        preview.push({
          index: i,
          name: (row.name || '').trim() || '—',
          phone: rawPhone,
          email: row.email?.trim() || null,
          company: row.company?.trim() || null,
          ...fields,
          status: 'invalid',
          reason: 'Invalid phone',
        });
        continue;
      }

      // Apply default country code when number looks local (e.g. 10-digit India) — but never to a
      // number written with "+"/"00" or to a row whose Country column says it is not India.
      if (
        !includesCountryCode &&
        shouldPrependDefaultCountryCode({
          rawPhone,
          digits,
          defaultCode: countryCode,
          rowCountry: importRowCountry(row as any),
        })
      ) {
        digits = `${countryCode}${digits}`;
      }

      const phoneKey = importPhoneKey(digits, includesCountryCode);
      if (phoneKey.length < 8 || phoneKey.length > 15 || (includesCountryCode && phoneKey.startsWith('0'))) {
        preview.push({
          index: i,
          name: (row.name || '').trim() || '—',
          phone: digits,
          email: row.email?.trim() || null,
          company: row.company?.trim() || null,
          ...fields,
          status: 'invalid',
          reason: 'Phone must be 8–15 digits',
        });
        continue;
      }

      const name = cleanImportText(row.name) || `Lead ${phoneKey.slice(-4)}`;
      const email = row.email?.trim() || null;
      const company = row.company?.trim() || null;

      if (seenInFile.has(phoneKey)) {
        preview.push({
          index: i,
          name,
          phone: phoneKey,
          email,
          company,
          ...fields,
          status: 'duplicate_in_file',
          reason: `Duplicate of row ${(seenInFile.get(phoneKey) ?? 0) + 1}`,
        });
        continue;
      }

      seenInFile.set(phoneKey, i + indexOffset);
      normalizedRows.push({
        index: i,
        name,
        phone: phoneKey,
        email,
        company,
        phoneKey,
        priority: fields.priority,
        extractedData: fields.extractedData,
        facts: fields.facts,
        ...(resolved && !isSegmentAllowedForPhone(phoneKey, segmentPhoneRules.get(resolved.slug))
          ? { segmentId: null, segmentSlug: null, segmentLabel: null, segmentIsNew: false }
          : {
              segmentId: resolved?.id ?? null,
              segmentSlug: resolved?.slug ?? null,
              segmentLabel: resolved?.label ?? null,
              segmentIsNew: resolved?.isNew ?? false,
            }),
      });
      preview.push({
        index: i,
        name,
        phone: phoneKey,
        email,
        company,
        ...fields,
        status: asCustomer ? 'will_mark_customer' : 'ready',
      });
    }

    const readyKeys = normalizedRows.map((r) => r.phoneKey);

    // Existing non-won/lost (or any non-deleted when importing as customer) → skip create.
    const existingByKey = new Map<string, string>();
    // Closed won/lost deal on the same phone → the imported row becomes the customer's next deal.
    const priorDealByKey = new Map<string, PriorDealCandidate>();
    if (readyKeys.length > 0) {
      const last10Keys = [...new Set(readyKeys.map((k) => k.slice(-10)))];
      const CHUNK = 500;
      for (let i = 0; i < last10Keys.length; i += CHUNK) {
        const chunk = last10Keys.slice(i, i + CHUNK);
        const existing = await this.databaseService.db
          .select({
            id: leads.id,
            phone: leads.phone,
            kind: leadStages.kind,
            isOpen: leads.isOpen,
            dealSequence: leads.dealSequence,
            updatedAt: leads.updatedAt,
            customerId: leads.customerId,
            conversationPhone: conversations.customerPhone,
          })
          .from(leads)
          .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
          .leftJoin(conversations, eq(leads.conversationId, conversations.id))
          .where(
            and(
              eq(leads.organizationId, organizationId),
              isNull(leads.deletedAt),
              sql`right(regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g'), 10) in (${sql.join(
                chunk.map((k) => sql`${k}`),
                sql`, `,
              )})`,
            ),
          );

        for (const lead of existing) {
          if (!lead.phone) continue;
          const key = includesCountryCode ? existingInternationalImportKey(lead.phone, lead.conversationPhone) : normalizePhoneNumber(lead.phone);
          const last10 = key.slice(-10);
          // Normal import: only block on open/future (same as manual create reuse).
          // asCustomer: any existing lead with this phone is a duplicate.
          if (
            !asCustomer &&
            !lead.isOpen &&
            lead.kind &&
            (lead.kind === 'won' || lead.kind === 'lost')
          ) {
            for (const k of includesCountryCode ? [key] : [key, last10]) {
              priorDealByKey.set(k, pickLatestPriorDeal(priorDealByKey.get(k), lead));
            }
            continue;
          }
          if (!existingByKey.has(key)) existingByKey.set(key, lead.id);
          if (!includesCountryCode && !existingByKey.has(last10)) existingByKey.set(last10, lead.id);
        }
      }
    }

    const previewByIndex = new Map(preview.map((row) => [row.index, row]));
    const toCreate: typeof normalizedRows = [];
    const priorDealByIndex = new Map<number, PriorDealCandidate>();
    // Never fail an import over this lookup; worst case the rows are imported as usual.
    const orgPhones = await loadOrgInternalPhones(this.databaseService.db, organizationId).catch(
      () => [] as string[],
    );
    for (const row of normalizedRows) {
      if (orgPhones.length && isOrgInternalCustomerPhone(row.phoneKey, orgPhones)) {
        const previewRow = previewByIndex.get(row.index);
        if (previewRow) {
          previewRow.status = 'invalid';
          previewRow.reason = 'Organization phone number (team / Settings → Organization Phone Numbers) — skipped';
        }
        continue;
      }
      const existingId =
        existingByKey.get(row.phoneKey) ||
        (!includesCountryCode ? existingByKey.get(row.phoneKey.slice(-10)) : undefined);
      const previewRow = previewByIndex.get(row.index);
      if (existingId) {
        if (previewRow) {
          previewRow.status = 'duplicate';
          previewRow.existingLeadId = existingId;
          previewRow.reason = 'Phone already exists — skipped';
        }
        continue;
      }
      const priorDeal =
        priorDealByKey.get(row.phoneKey) ||
        (!includesCountryCode ? priorDealByKey.get(row.phoneKey.slice(-10)) : undefined);
      if (priorDeal) priorDealByIndex.set(row.index, priorDeal);
      toCreate.push(row);
      if (row.segmentIsNew && row.segmentLabel) background?.newSegmentLabels.add(row.segmentLabel);
    }

    const assigneeNames = new Map<string, string>();
    if (assignmentPlan.assigneeIds.length > 0) {
      const nameRows = await this.databaseService.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, assignmentPlan.assigneeIds));
      for (const row of nameRows) {
        assigneeNames.set(row.id, row.name || 'agent');
      }
    }

    const openCounts: Record<string, number> = {};
    if (assignmentMode === 'auto' && assignStrategy === 'least_open') {
      const loadRows = await this.databaseService.db
        .select({
          assignedUserId: leads.assignedUserId,
          n: count(),
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            eq(leads.isOpen, true),
            inArray(leads.assignedUserId, assignmentPlan.assigneeIds),
          ),
        )
        .groupBy(leads.assignedUserId);
      for (const row of loadRows) {
        if (row.assignedUserId) openCounts[row.assignedUserId] = Number(row.n);
      }
    }

    const inheritOwnerByTail = new Map<string, string>();
    if (
      keepExistingChatOwner &&
      assignmentMode === 'unassigned' &&
      toCreate.length > 0
    ) {
      const tails = [...new Set(toCreate.map((r) => r.phone.slice(-10)))];
      const CHUNK = 500;
      for (let i = 0; i < tails.length; i += CHUNK) {
        const chunk = tails.slice(i, i + CHUNK);
        const convs = await this.databaseService.db
          .select({
            phone: conversations.customerPhone,
            assignedUserId: conversations.assignedUserId,
          })
          .from(conversations)
          .where(
            and(
              eq(conversations.organizationId, organizationId),
              isNull(conversations.deletedAt),
              sql`right(regexp_replace(coalesce(${conversations.customerPhone}, ''), '[^0-9]', '', 'g'), 10) in (${sql.join(
                chunk.map((k) => sql`${k}`),
                sql`, `,
              )})`,
            ),
          );
        for (const conv of convs) {
          if (!conv.assignedUserId || !conv.phone) continue;
          const tail = conv.phone.replace(/\D/g, '').slice(-10);
          if (tail && !inheritOwnerByTail.has(tail)) {
            inheritOwnerByTail.set(tail, conv.assignedUserId);
          }
        }
      }
      const inheritIds = [...new Set(inheritOwnerByTail.values())].filter(
        (id) => !assigneeNames.has(id),
      );
      if (inheritIds.length > 0) {
        const extraNames = await this.databaseService.db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(inArray(users.id, inheritIds));
        for (const row of extraNames) {
          assigneeNames.set(row.id, row.name || 'agent');
        }
      }
    }

    const previewOpenCounts = { ...openCounts };
    if (dryRun && background) {
      for (const [id, n] of Object.entries(background.previewAssignedCounts)) {
        previewOpenCounts[id] = (previewOpenCounts[id] ?? 0) + n;
      }
    }
    let previewAssignOffset = background?.assignmentOffset ?? 0;
    for (const row of toCreate) {
      const previewRow = previewByIndex.get(row.index);
      if (!previewRow) continue;
      const assignee = pickImportAssignee({
        mode: assignmentMode,
        assigneeIds: assignmentPlan.assigneeIds,
        strategy: assignStrategy,
        createdOffset: previewAssignOffset,
        openCounts: previewOpenCounts,
      });
      previewAssignOffset += 1;
      const inherited = inheritOwnerByTail.get(row.phone.slice(-10));
      if (assignee) {
        previewRow.willAssignTo = {
          id: assignee,
          name: assigneeNames.get(assignee) || 'agent',
        };
      } else if (inherited) {
        previewRow.willAssignTo = {
          id: inherited,
          name: assigneeNames.get(inherited) || 'agent',
        };
      } else {
        previewRow.willStayUnassigned = true;
      }
    }

    if (dryRun && background) {
      for (const id of assignmentPlan.assigneeIds) {
        background.previewAssignedCounts[id] = (previewOpenCounts[id] ?? 0) - (openCounts[id] ?? 0);
      }
    }
    // Return original file row numbers even though each worker chunk is bounded.
    for (const row of preview) row.index += indexOffset;

    const willAssignCounts = new Map<string, number>();
    for (const row of preview) {
      if (row.willAssignTo) {
        willAssignCounts.set(
          row.willAssignTo.id,
          (willAssignCounts.get(row.willAssignTo.id) || 0) + 1,
        );
      }
    }

    const summary = {
      total: dto.rows.length,
      ready: preview.filter(
        (p) => p.status === 'ready' || p.status === 'will_mark_customer',
      ).length,
      invalid: preview.filter((p) => p.status === 'invalid').length,
      duplicate: preview.filter((p) => p.status === 'duplicate').length,
      duplicateInFile: preview.filter((p) => p.status === 'duplicate_in_file')
        .length,
      willCreate: toCreate.length,
      created: 0,
      unassigned: preview.filter((p) => p.willStayUnassigned).length,
      assigned: preview.filter((p) => !!p.willAssignTo).length,
      assignmentMode,
      autoAssignedByAgent: assignmentPlan.assigneeIds.map((id) => ({
        agentId: id,
        name: assigneeNames.get(id) || 'agent',
        count: willAssignCounts.get(id) || 0,
      })),
      segmentId: fallbackSegment?.id ?? null,
      segmentLabel: summarizeImportSegmentLabels(
        toCreate.map((r) => r.segmentLabel),
        fallbackSegment?.label ?? null,
      ),
      segmentsCreated: new Set(
        toCreate.filter((r) => r.segmentIsNew && r.segmentSlug).map((r) => r.segmentSlug),
      ).size,
    };

    if (dryRun) {
      return {
        dryRun: true,
        summary,
        preview: preview.slice(0, 200),
        previewTruncated: preview.length > 200,
      };
    }

    if (toCreate.length === 0) {
      return {
        dryRun: false,
        summary: { ...summary, created: 0 },
        preview: preview.slice(0, 50),
        createdLeadIds: [] as string[],
      };
    }

    const neededNewSlugs = new Set(
      toCreate
        .filter((r) => r.segmentIsNew && r.segmentSlug)
        .map((r) => r.segmentSlug as string),
    );
    if (neededNewSlugs.size > 0) {
      let nextSort =
        Math.max(0, ...orgSegments.map((s) => s.sortOrder ?? 0)) + 1;
      for (const rec of segmentCatalog) {
        if (rec.id || !neededNewSlugs.has(rec.slug)) continue;
        const [inserted] = await this.databaseService.db
          .insert(nurtureSegments)
          .values({
            organizationId,
            slug: rec.slug,
            label: rec.label,
            sortOrder: nextSort,
            isActive: true,
          })
          .returning({
            id: nurtureSegments.id,
            slug: nurtureSegments.slug,
            label: nurtureSegments.label,
          });
        rec.id = inserted.id;
        nextSort += 1;
      }
      for (const row of toCreate) {
        if (row.segmentId || !row.segmentSlug) continue;
        const rec = segmentCatalog.find((s) => s.slug === row.segmentSlug);
        row.segmentId = rec?.id ?? null;
        if (rec?.label) row.segmentLabel = rec.label;
      }
    }

    const BATCH = 200;
    const createdLeadIds: string[] = [];
    const createOpenCounts = { ...openCounts };
    let createOffset = background?.assignmentOffset ?? 0;
    const toCreateWithAssignee = toCreate.map((row) => {
      const assignee = pickImportAssignee({
        mode: assignmentMode,
        assigneeIds: assignmentPlan.assigneeIds,
        strategy: assignStrategy,
        createdOffset: createOffset,
        openCounts: createOpenCounts,
      });
      createOffset += 1;
      return { ...row, assignee };
    });

    for (let offset = 0; offset < toCreateWithAssignee.length; offset += BATCH) {
      const batch = toCreateWithAssignee.slice(offset, offset + BATCH);
      const inserted = await this.databaseService.db.transaction(async (tx) => {
        const values: Array<{
          organizationId: string;
          segmentSource: 'import' | null;
          name: string;
          email: string | null;
          phone: string;
          company: string | null;
          value: string;
          priority: ImportLeadPriority;
          stageId: string | null;
          tags: string[];
          assignedUserId: string | null;
          conversationId: string | null;
          segmentId: string | null;
          customerData: Record<string, never>;
          industryData: Record<string, never>;
          aiMemory: Record<string, never>;
          source: string;
          isOpen: boolean;
          previousLeadId: string | null;
          dealSequence: number;
          customerId: string | null;
        }> = [];

        for (const row of batch) {
          const chosenAssignee = row.assignee;
          const conv = await this.findOrCreateConversationForPhone(
            tx,
            organizationId,
            row.phone,
            chosenAssignee,
            includesCountryCode,
          );
          const conversationId = conv?.id ?? null;
          const inheritedOwner =
            keepExistingChatOwner &&
            assignmentMode === 'unassigned' &&
            conv?.assignedUserId
              ? conv.assignedUserId
              : null;
          const leadAssignee = inheritedOwner || chosenAssignee;
          const priorDeal = priorDealByIndex.get(row.index);
          const link = priorDeal ? returningDealLink(priorDeal, importTags) : null;
          values.push({
            organizationId,
            name: row.name,
            email: row.email,
            phone: row.phone,
            company: row.company,
            value: '0.00',
            priority: row.priority,
            stageId,
            tags: link?.tags ?? importTags,
            previousLeadId: link?.previousLeadId ?? null,
            dealSequence: link?.dealSequence ?? 1,
            customerId: link?.customerId ?? null,
            // Imported leads always carry the `import` source; the file's own source label
            // (e.g. "EasyStone") stays on the import activity as importSource.
            source: 'import',
            assignedUserId: leadAssignee,
            conversationId,
            segmentId: row.segmentId,
            segmentSource: row.segmentId ? 'import' : null,
            customerData: {},
            industryData: {},
            aiMemory: {},
            isOpen: !asCustomer,
          });
        }

        const newLeads = await tx.insert(leads).values(values).returning({
          id: leads.id,
          phone: leads.phone,
          name: leads.name,
          email: leads.email,
          company: leads.company,
          value: leads.value,
          conversationId: leads.conversationId,
          assignedUserId: leads.assignedUserId,
          previousLeadId: leads.previousLeadId,
          dealSequence: leads.dealSequence,
          customerId: leads.customerId,
        });

        if (newLeads.length > 0) {
          const labelByPhone = new Map(
            batch.map((row) => [row.phone, row.segmentLabel]),
          );
          await tx.insert(leadActivities).values(
            newLeads.map((lead) => {
              const segLabel = lead.phone
                ? labelByPhone.get(lead.phone)
                : null;
              const intoSeg = segLabel ? ` into segment "${segLabel}"` : '';
              const returning = lead.previousLeadId
                ? ` — Deal #${lead.dealSequence} for a returning customer (prior lead ${lead.previousLeadId})`
                : '';
              return {
                organizationId,
                leadId: lead.id,
                type: 'lead_created' as const,
                description: asCustomer
                  ? `Customer imported${intoSeg}`
                  : `Lead imported${intoSeg}${returning}`,
                metadata: {
                  source: 'csv_import',
                  importSource,
                  importTags,
                  assignmentMode,
                  ...(lead.previousLeadId ? { previousLeadId: lead.previousLeadId } : {}),
                },
                performedById,
              };
            }),
          );
          const assignedLeads = newLeads.filter(
            (lead): lead is typeof lead & { assignedUserId: string } =>
              !!lead.assignedUserId,
          );
          if (assignedLeads.length > 0) {
            await tx.insert(leadActivities).values(
              assignedLeads.map((lead) => ({
                organizationId,
                leadId: lead.id,
                type: 'assignment' as const,
                description: `Lead assigned to ${assigneeNames.get(lead.assignedUserId) || 'agent'}`,
                metadata: {
                  assignedUserId: lead.assignedUserId,
                  source: 'csv_import',
                  assignmentMode,
                  ...(assignmentMode === 'auto' ? { strategy: assignStrategy } : {}),
                },
                performedById,
              })),
            );
          }
        }

        for (const lead of newLeads) {
          if (!lead.conversationId) continue;
          if (lead.assignedUserId) {
            await writeSyncedAssignees(tx, {
              leadId: lead.id,
              conversationId: lead.conversationId,
              assignee: lead.assignedUserId,
              syncOpenTasks: false,
            });
          }
          await tx
            .update(conversations)
            .set({
              ...(lead.assignedUserId
                ? { aiStatus: 'paused_by_system' as const }
                : {}),
              activeLeadId: lead.id,
              ...(lead.customerId ? { customerId: lead.customerId } : {}),
              deletedAt: null,
              updatedAt: new Date(),
            })
            .where(eq(conversations.id, lead.conversationId));
        }

        if (asCustomer) {
          for (const lead of newLeads) {
            await this.customersService.upsertOnWon(
              {
                organizationId,
                leadId: lead.id,
                phone: lead.phone,
                name: lead.name,
                email: lead.email,
                company: lead.company,
                value: lead.value,
              },
              tx,
            );
          }
        }

        const factsByPhone = new Map(
          batch.map((row) => [row.phone, { extractedData: row.extractedData, facts: row.facts }]),
        );
        const stateRows = newLeads.flatMap((lead) => {
          const imported = lead.phone
            ? factsByPhone.get(lead.phone)
            : null;
          if (!imported) return [];
          return [buildImportStateRow(lead.id, imported.extractedData, imported.facts)];
        });
        if (stateRows.length > 0) {
          await tx.insert(leadStates).values(stateRows);
        }

        return newLeads;
      });

      const backgroundEvents: Promise<unknown>[] = [];
      for (const lead of inserted) {
        createdLeadIds.push(lead.id);
        const event = this.eventBus
          .dispatch('lead.created', {
            organizationId,
            timestamp: new Date(),
            leadId: lead.id,
            source: 'csv_import',
            channel: lead.phone ? 'whatsapp' : undefined,
          })
          .catch((err: Error) => {
            this.logger.error(
              `Failed to dispatch lead.created for import ${lead.id}: ${err.message}`,
            );
          });
        if (background) backgroundEvents.push(event);
        if (lead.previousLeadId) {
          // Same as a returning customer's chat: close the old deal's open task, cancel its follow-ups.
          await this.escalationTasks
            .onSuccessorDealOpened({
              organizationId,
              previousLeadId: lead.previousLeadId,
              newLeadId: lead.id,
              conversationId: lead.conversationId ?? '',
            })
            .catch((err: Error) => {
              this.logger.error(
                `Failed to close prior deal ${lead.previousLeadId} for import ${lead.id}: ${err.message}`,
              );
            });
        }
      }
      if (background) await Promise.all(backgroundEvents);
      await background?.onProgress(
        Math.min(offset + batch.length, toCreate.length),
        createdLeadIds.length,
      );
    }

    if (reassignDuplicates) {
      const duplicateIds = [
        ...new Set(
          preview
            .filter((p) => p.status === 'duplicate' && p.existingLeadId)
            .map((p) => p.existingLeadId as string),
        ),
      ];
      if (duplicateIds.length > 0) {
        if (assignmentMode === 'unassigned') {
          await this.bulkReassign(
            organizationId,
            performedById,
            duplicateIds,
            null,
            scope,
          );
        } else if (assignmentMode === 'single' && assignedUserId) {
          await this.bulkReassign(
            organizationId,
            performedById,
            duplicateIds,
            assignedUserId,
            scope,
          );
        } else if (assignmentMode === 'auto') {
          const dupOpen = { ...openCounts };
          let dupOffset = 0;
          for (const leadId of duplicateIds) {
            const target = pickImportAssignee({
              mode: 'auto',
              assigneeIds: assignmentPlan.assigneeIds,
              strategy: assignStrategy,
              createdOffset: dupOffset,
              openCounts: dupOpen,
            });
            dupOffset += 1;
            if (!target) continue;
            try {
              await this.assign(
                organizationId,
                performedById,
                leadId,
                { userId: target },
                scope,
              );
            } catch (err: unknown) {
              const message = err instanceof Error ? err.message : String(err);
              this.logger.warn(
                `Import duplicate reassign failed for ${leadId}: ${message}`,
              );
            }
          }
        }
      }
    }

    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:imported',
      {
        created: createdLeadIds.length,
        segmentId: fallbackSegment?.id ?? toCreate[0]?.segmentId ?? null,
      },
    );

    return {
      dryRun: false,
      summary: { ...summary, created: createdLeadIds.length },
      preview: preview.slice(0, 50),
      createdLeadIds,
    };
  }

  /**
   * Distinct tags used on non-deleted leads (for filter dropdowns).
   * Agents only see tags on their assigned leads.
   */
  async listTags(
    organizationId: string,
    scope?: RequestScope,
  ): Promise<{ tags: string[] }> {
    // Unnests tags of every lead (70k+) — serve from cache, refresh in the background.
    return swrCache(
      this.redis,
      `lead_tags:v1:${organizationId}:${scope?.userId || ''}:${scope?.role || ''}`,
      { freshSeconds: 15 * 60, maxAgeSeconds: 6 * 60 * 60 },
      () => this.computeTags(organizationId, scope),
    );
  }

  private async computeTags(
    organizationId: string,
    scope?: RequestScope,
  ): Promise<{ tags: string[] }> {
    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      organizationId,
      scope,
    );
    const agentClause = assignedUserSqlAnd(sql`l.assigned_user_id`, teamScope);

    // Union lead.tags + linked conversation.labels so filter dropdown stays
    // complete during the labels↔tags transition.
    const result = await this.databaseService.db.execute(sql`
      SELECT DISTINCT trim(t) AS tag
      FROM (
        SELECT jsonb_array_elements_text(COALESCE(l.tags, '[]'::jsonb)) AS t
        FROM leads l
        WHERE l.organization_id = ${organizationId}
          AND l.deleted_at IS NULL
          ${agentClause}
        UNION ALL
        SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(c.labels) = 'array' THEN c.labels ELSE '[]'::jsonb END) AS t
        FROM leads l
        INNER JOIN conversations c ON c.id = l.conversation_id AND c.deleted_at IS NULL
        WHERE l.organization_id = ${organizationId}
          AND l.deleted_at IS NULL
          ${agentClause}
      ) src
      WHERE trim(t) <> ''
      ORDER BY tag ASC
      LIMIT 500
    `);

    const rows = (
      Array.isArray(result) ? result : ((result as any)?.rows ?? [])
    ) as Array<{ tag: string }>;

    const tags = rows.map((r) => r.tag).filter(Boolean);

    return { tags };
  }

  /**
   * Counts for leads filter dropdowns. Each dimension excludes its own
   * selected values so other filters still update the option counts.
   */
  /**
   * The one "Lead Source" option list for every filter (leads, inbox, tasks, gallery):
   * Manual / Import / IndiaMART / Meta ads when present, then each WhatsApp number, Instagram and
   * Messenger page. Ids are what the filters take (`instanceId` / `originInstanceId`).
   */
  async getLeadSourceOptions(organizationId: string, scope?: RequestScope) {
    // Counts every lead's origin from its messages (3–8s at 77k leads): serve from cache.
    return swrCache(
      this.redis,
      `lead_sources:v1:${organizationId}:${scope?.userId || ''}:${scope?.role || ''}`,
      { freshSeconds: 15 * 60, maxAgeSeconds: 24 * 60 * 60 },
      () => this.computeLeadSourceOptions(organizationId, scope),
    );
  }

  /**
   * New leads by where they came from, for one period in the org's time zone (counts leads CREATED
   * in it, unlike the list filter's startDate which means last activity). Same visibility as the
   * lead list (an agent sees their own leads). IndiaMART wins over the stored source when the lead
   * carries the IndiaMART tag / row. Sandbox (AI playground) leads are left out.
   */
  async getLeadSourceBreakdown(
    organizationId: string,
    input: { period?: string | null; from?: string | null; to?: string | null },
    scope?: RequestScope,
  ) {
    const db = this.databaseService.db;
    const tz = await loadOrgTimezone(db, organizationId);
    const range = resolveLeadPeriod(input, tz);
    const { conditions } = await this.collectLeadListConditions(organizationId, {} as LeadQueryDto, { scope });
    const eff = effectiveLeadSourceSql(leads.source);
    const bucket = sql<string>`(CASE WHEN ${leadOriginIndiaMartCond(organizationId)} THEN 'indiamart' ELSE ${eff} END)`;
    const rows = await db
      .select({ source: bucket, count: sql<number>`count(*)::int` })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(
        and(
          ...conditions,
          sql`${leads.createdAt} >= ${range.start.toISOString()}::timestamptz`,
          sql`${leads.createdAt} < ${range.end.toISOString()}::timestamptz`,
          sql`COALESCE(${leads.source}, '') <> 'sandbox'`,
        ),
      )
      .groupBy(sql`1`);
    return leadSourceBreakdownResult(rows, range, tz);
  }

  private async computeLeadSourceOptions(organizationId: string, scope?: RequestScope) {
    const db = this.databaseService.db;
    const { conditions } = await this.collectLeadListConditions(
      organizationId,
      {} as LeadQueryDto,
      { scope },
    );
    const eff = effectiveLeadSourceSql(leads.source);
    const [[counts], wa, ig, fb] = await Promise.all([
      db
        .select({
          manual: sql<number>`count(*) FILTER (WHERE ${eff} = 'manual')::int`,
          import: sql<number>`count(*) FILTER (WHERE ${eff} = 'import')::int`,
          indiamart: sql<number>`count(*) FILTER (WHERE ${leadOriginIndiaMartCond(organizationId)} OR ${eff} = 'indiamart')::int`,
          meta_form: sql<number>`count(*) FILTER (WHERE ${eff} = 'meta_form')::int`,
          meta_ctwa: sql<number>`count(*) FILTER (WHERE ${eff} = 'meta_ctwa')::int`,
          instagram_comment: sql<number>`count(*) FILTER (WHERE ${eff} = 'instagram_comment')::int`,
          facebook_comment: sql<number>`count(*) FILTER (WHERE ${eff} = 'facebook_comment')::int`,
          web_capture: sql<number>`count(*) FILTER (WHERE ${eff} = 'web_capture')::int`,
          linkedin: sql<number>`count(*) FILTER (WHERE ${eff} = 'linkedin')::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(and(...conditions)),
      db
        .select({
          id: whatsappInstances.providerInstanceId,
          name: whatsappInstances.name,
          phone: whatsappInstances.phoneNumber,
        })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId)),
      db
        .select({ id: instagramInstances.id, name: instagramInstances.name })
        .from(instagramInstances)
        .where(eq(instagramInstances.organizationId, organizationId)),
      db
        .select({ id: messengerInstances.id, name: messengerInstances.name })
        .from(messengerInstances)
        .where(eq(messengerInstances.organizationId, organizationId)),
    ]);
    const isPlayground = (id: string | null, name: string | null) =>
      !id ||
      id.startsWith('playground_instance_') ||
      name === 'Playground Dummy Instance';
    const items: Array<{
      id: string;
      label: string;
      kind: 'source' | 'whatsapp' | 'instagram' | 'messenger' | 'email';
      count: number | null;
    }> = [];
    for (const [id, label] of [
      ['manual', 'Manual'],
      ['import', 'Import'],
      ['indiamart', 'IndiaMART'],
      ['meta_form', 'Meta form ad'],
      ['meta_ctwa', 'Meta click-to-WhatsApp ad'],
      ['instagram_comment', 'Instagram comment'],
      ['facebook_comment', 'Facebook comment'],
      ['web_capture', 'Web capture'],
      ['linkedin', 'LinkedIn'],
    ] as const) {
      const count = Number((counts as Record<string, number>)?.[id] || 0);
      if (count > 0) items.push({ id, label, kind: 'source', count });
    }
    for (const w of wa) {
      if (isPlayground(w.id, w.name)) continue;
      items.push({ id: w.id!, label: `WA: ${w.name || w.phone || w.id}`, kind: 'whatsapp', count: null });
    }
    for (const i of ig) {
      items.push({ id: i.id, label: `IG: ${i.name}`, kind: 'instagram', count: null });
    }
    for (const m of fb) {
      items.push({ id: m.id, label: `FB: ${m.name}`, kind: 'messenger', count: null });
    }
    return { items };
  }

  async getFilterFacets(
    organizationId: string,
    query: LeadQueryDto = {},
    scope?: RequestScope,
  ) {
    // 11 grouped scans of leads ⋈ lead_states ⋈ conversations (11.9s at 70k leads):
    // answer from cache, refresh in the background.
    const key = createHash('sha1').update(JSON.stringify(query ?? {})).digest('hex');
    return swrCache(
      this.redis,
      `lead_facets:v1:${organizationId}:${scope?.userId || ''}:${scope?.role || ''}:${key}`,
      { freshSeconds: 5 * 60, maxAgeSeconds: 60 * 60 },
      () =>
        readLeadAggregation(this.databaseService.db, (db) =>
          this.getFilterFacetsWithDb(organizationId, query, scope, db),
        ),
    );
  }

  private async getFilterFacetsWithDb(
    organizationId: string,
    query: LeadQueryDto,
    scope: RequestScope | undefined,
    db: LeadAggregationDb,
  ): Promise<{
    total: number;
    byStage: Record<string, number>;
    byAssignee: Record<string, number>;
    byPriority: Record<string, number>;
    byTag: Record<string, number>;
    bySegment: Record<string, number>;
    byEngagementStatus: Record<string, number>;
    byIntent: Record<string, number>;
    byDeliveryState: Record<string, number>;
    bySource: Record<string, number>;
    byPhoneCountry: Record<string, number>;
  }> {
    const empty = {
      total: 0,
      byStage: {} as Record<string, number>,
      byAssignee: {} as Record<string, number>,
      byPriority: {} as Record<string, number>,
      byTag: {} as Record<string, number>,
      bySegment: {} as Record<string, number>,
      byEngagementStatus: {} as Record<string, number>,
      byIntent: {} as Record<string, number>,
      byDeliveryState: {} as Record<string, number>,
      bySource: {} as Record<string, number>,
      byPhoneCountry: {} as Record<string, number>,
    };

    const toMap = (rows: Array<{ key: string | null; count: number }>) => {
      const out: Record<string, number> = {};
      for (const r of rows) {
        if (!r.key) continue;
        out[r.key] = Number(r.count) || 0;
      }
      return out;
    };

    const facetFilterFields: Partial<Record<keyof LeadQueryDto, string[]>> = {
      stageId: ['stageId', 'stageName', 'stage'],
      assignedUserId: ['assignedUserId', 'assignedUser'],
      priority: ['priority'],
      tag: ['tag', 'tags'],
      segmentId: ['segmentId', 'segment'],
      engagementStatusId: ['engagementStatusId', 'engagementStatus'],
      intentId: ['intentId', 'intent'],
      nurtureDeliveryState: ['nurtureDeliveryState'],
      instanceId: ['instanceId', 'source'],
      phoneCountryCode: ['phoneCountryCode', 'phoneCountry', 'phone_country'],
    };

    // Reuse identical scoped filters within this request (usually all 11 facets).
    const whereByQuery = new Map<string, Promise<ReturnType<typeof and>>>();
    const facetWhere = async (omit: (keyof LeadQueryDto)[]) => {
      const next: LeadQueryDto = { ...query };
      for (const key of omit) {
        delete next[key];
        const fields = facetFilterFields[key];
        if (fields) {
          next.filters = omitFieldsFromFiltersJson(next.filters, fields);
        }
      }
      delete next.page;
      delete next.limit;
      delete next.sortBy;
      delete next.sortOrder;
      const key = JSON.stringify(next);
      let pending = whereByQuery.get(key);
      if (!pending) {
        pending = this.collectLeadListConditions(organizationId, next, { scope })
          .then(({ conditions }) => and(...conditions));
        whereByQuery.set(key, pending);
      }
      return pending;
    };

    // Bind `__na__` as SQL text, not a query param. Drizzle otherwise emits
    // COALESCE(..., $1) in SELECT and COALESCE(..., $3) in GROUP BY, which
    // Postgres rejects (and 500s the whole /leads/facets page).
    const missingSql = sql.raw(`'${MISSING_FILTER_VALUE}'`);
    const phoneExpr = sql`COALESCE(
      ${phoneCallingCodeSql(leads.phone)},
      ${missingSql}
    )`;

    const [
      totalWhere,
      stageWhere,
      assigneeWhere,
      priorityWhere,
      tagWhere,
      segmentWhere,
      statusWhere,
      intentWhere,
      deliveryWhere,
      sourceWhere,
      phoneWhere,
    ] = await Promise.all([
      facetWhere([]),
      facetWhere(['stageId']),
      facetWhere(['assignedUserId']),
      facetWhere(['priority']),
      facetWhere(['tag']),
      facetWhere(['segmentId']),
      facetWhere(['engagementStatusId']),
      facetWhere(['intentId']),
      facetWhere(['nurtureDeliveryState']),
      facetWhere(['instanceId']),
      facetWhere(['phoneCountryCode']),
    ]);

    const [totalRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(totalWhere);
    empty.total = Number(totalRow?.count) || 0;
    if (empty.total === 0) return empty;

    const execRows = async <T>(querySql: ReturnType<typeof sql>): Promise<T[]> => {
      const result = await db.execute(querySql);
      return (
        Array.isArray(result) ? result : ((result as any)?.rows ?? [])
      ) as T[];
    };

    try {
    const [
      stageRows,
      assigneeRows,
      priorityRows,
      tagRows,
      segmentRows,
      statusRows,
      intentRows,
      deliveryRows,
      sourceRows,
      phoneCountryRows,
      igInstances,
      msgInstances,
    ] = await Promise.all([
      db
        .select({
          key: sql<string>`${leads.stageId}::text`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(and(stageWhere, sql`${leads.stageId} IS NOT NULL`))
        .groupBy(leads.stageId),
      db
        .select({
          key: sql<string>`COALESCE(${leads.assignedUserId}::text, 'unassigned')`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(assigneeWhere)
        .groupBy(sql`COALESCE(${leads.assignedUserId}::text, 'unassigned')`),
      db
        .select({
          key: sql<string>`${leads.priority}::text`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(and(priorityWhere, sql`${leads.priority} IS NOT NULL`))
        .groupBy(leads.priority),
      db
        .select({
          key: sql<string>`trim(t)`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .innerJoin(
          sql`LATERAL jsonb_array_elements_text(COALESCE(${leads.tags}, '[]'::jsonb)) AS t`,
          sql`true`,
        )
        .where(and(tagWhere, sql`trim(t) <> ''`))
        .groupBy(sql`trim(t)`),
      db
        .select({
          key: sql<string>`${leads.segmentId}::text`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(and(segmentWhere, sql`${leads.segmentId} IS NOT NULL`))
        .groupBy(leads.segmentId),
      db
        .select({
          key: sql<string>`${leads.engagementStatusId}::text`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(
          and(statusWhere, sql`${leads.engagementStatusId} IS NOT NULL`),
        )
        .groupBy(leads.engagementStatusId),
      db
        .select({
          key: sql<string>`trim(i)`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .innerJoin(
          sql`LATERAL jsonb_array_elements_text(COALESCE(${leads.intentIds}, '[]'::jsonb)) AS i`,
          sql`true`,
        )
        .where(and(intentWhere, sql`trim(i) <> ''`))
        .groupBy(sql`trim(i)`),
      db
        .select({
          key: sql<string>`${leads.nurtureDeliveryState}`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(
          and(
            deliveryWhere,
            sql`COALESCE(${leads.nurtureDeliveryState}, '') <> ''`,
          ),
        )
        .groupBy(leads.nurtureDeliveryState),
      execRows<{ key: string; count: number }>(sql`
        WITH lead_base AS (
          SELECT ${leads.id} AS id,
                 ${leads.conversationId} AS conversation_id,
                 ${leads.tags} AS tags,
                 ${leads.aiMemory} AS ai_memory,
                 ${leads.source} AS source
          FROM ${leads}
          LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
          LEFT JOIN ${conversations} ON ${conversations.id} = ${leads.conversationId}
          WHERE ${sourceWhere}
        ),
        origins AS (
          -- Stored first-message origin (migration 0230).
          SELECT c.id AS conversation_id, c.origin_instance, c.origin_channel
          FROM conversations c
          WHERE c.id IN (SELECT lb.conversation_id FROM lead_base lb)
            AND c.origin_message_id IS NOT NULL
        )
        SELECT
          CASE
            -- A lead a Meta ad brought counts under the ad, not the chat channel it came in on.
            WHEN lb.source IN ('meta_form', 'meta_ctwa') THEN lb.source
            WHEN (COALESCE(lb.tags, '[]'::jsonb) ? 'indiamart')
              OR EXISTS (
                SELECT 1 FROM indiamart_leads il
                WHERE il.lead_id = lb.id
                  AND il.organization_id = ${organizationId}
              )
              THEN 'indiamart'
            WHEN COALESCE(lb.ai_memory->>'origin_channel', '') IN ('instagram', 'messenger')
              THEN lb.ai_memory->>'origin_channel'
            WHEN COALESCE(o.origin_instance, '') <> ''
              THEN o.origin_instance
            WHEN COALESCE(o.origin_channel, '') IN ('instagram', 'messenger')
              THEN o.origin_channel
            ELSE 'unknown'
          END AS key,
          COUNT(*)::int AS count
        FROM lead_base lb
        LEFT JOIN origins o ON o.conversation_id = lb.conversation_id
        GROUP BY 1
      `),
      db
        .select({
          key: sql<string | null>`${phoneExpr}`,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(phoneWhere)
        .groupBy(sql`1`),
      db
        .select({ id: instagramInstances.id })
        .from(instagramInstances)
        .where(eq(instagramInstances.organizationId, organizationId)),
      db
        .select({ id: messengerInstances.id })
        .from(messengerInstances)
        .where(eq(messengerInstances.organizationId, organizationId)),
    ]);

    const bySource = toMap(sourceRows);
    // Non-channel sources (Import, Meta ads, Manual, IndiaMART) use the same rule as the filter.
    const eff = effectiveLeadSourceSql(leads.source);
    const [srcRow] = await db
      .select({
        indiamart: sql<number>`count(*) FILTER (WHERE ${leadOriginIndiaMartCond(organizationId)} OR ${eff} = 'indiamart')::int`,
        import: sql<number>`count(*) FILTER (WHERE ${eff} = 'import')::int`,
        meta_form: sql<number>`count(*) FILTER (WHERE ${eff} = 'meta_form')::int`,
        meta_ctwa: sql<number>`count(*) FILTER (WHERE ${eff} = 'meta_ctwa')::int`,
        instagram_comment: sql<number>`count(*) FILTER (WHERE ${eff} = 'instagram_comment')::int`,
        facebook_comment: sql<number>`count(*) FILTER (WHERE ${eff} = 'facebook_comment')::int`,
        manual: sql<number>`count(*) FILTER (WHERE ${eff} = 'manual')::int`,
        web_capture: sql<number>`count(*) FILTER (WHERE ${eff} = 'web_capture')::int`,
        linkedin: sql<number>`count(*) FILTER (WHERE ${eff} = 'linkedin')::int`,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(sourceWhere);
    for (const [key, count] of Object.entries(srcRow || {})) {
      const n = Number(count || 0);
      if (n > 0) bySource[key] = n;
      else delete bySource[key];
    }
    const igIds = new Set(igInstances.map((i) => i.id).filter(Boolean));
    const msgIds = new Set(msgInstances.map((i) => i.id).filter(Boolean));

    let igTotal = bySource.instagram || 0;
    let msgTotal = bySource.messenger || 0;
    for (const [key, count] of Object.entries(bySource)) {
      if (igIds.has(key)) igTotal += count;
      if (msgIds.has(key)) msgTotal += count;
    }
    if (igTotal > 0) bySource.instagram = igTotal;
    if (msgTotal > 0) bySource.messenger = msgTotal;

    return {
      total: empty.total,
      byStage: toMap(stageRows),
      byAssignee: toMap(assigneeRows),
      byPriority: toMap(priorityRows),
      byTag: toMap(tagRows),
      bySegment: toMap(segmentRows),
      byEngagementStatus: toMap(statusRows),
      byIntent: toMap(intentRows),
      byDeliveryState: toMap(deliveryRows),
      bySource,
      byPhoneCountry: toMap(phoneCountryRows),
    };
    } catch (err) {
      if (isSharedMemoryExhaustion(err)) throw err;
      this.logger.error(
        `Lead filter facets failed after total=${empty.total}: ${
          err instanceof Error ? err.message : err
        }`,
      );
      return empty;
    }
  }

  /**
   * "Has budget": the org's budget-role Lead Field (key + aliases) has a value in any store
   * (facts → extracted_data → customer_data → ai_memory, same order as the lead profile), or the
   * lead has a deal value. Orgs whose dictionary has no budget-role field keep the old check
   * (extracted_data / ai_memory "budget").
   */
  private async hasBudgetCondition(organizationId: string): Promise<SQL> {
    const index = (await this.leadFieldIndex(organizationId)) ?? DEFAULT_LEAD_FIELD_INDEX;
    const budgetField = index.forRole('budget');
    const hasValue = sql`CAST(${leads.value} AS NUMERIC) > 0`;
    if (!budgetField) {
      return or(
        sql`jsonb_exists(${leadStates.extractedData}, 'budget') AND ${leadStates.extractedData}->>'budget' IS NOT NULL AND ${leadStates.extractedData}->>'budget' != ''`,
        sql`jsonb_exists(${leads.aiMemory}, 'budget') AND ${leads.aiMemory}->>'budget' IS NOT NULL AND ${leads.aiMemory}->>'budget' != ''`,
        hasValue,
      )!;
    }
    const budget = leadFieldValueSql([budgetField.key, ...budgetField.aliases]);
    return or(
      sql`${budget} IS NOT NULL AND ${budget} NOT IN (${DECLINED}, ${NOT_RELEVANT})`,
      hasValue,
    )!;
  }

  /**
   * Shared WHERE for GET /leads, campaign matching, and listIds.
   * Pass extraLeadId to test a single lead against the same filters.
   */
  async collectLeadListConditions(
    organizationId: string,
    query: LeadQueryDto,
    options?: { scope?: RequestScope; extraLeadId?: string },
  ): Promise<{ conditions: any[]; conditionsForTotals: any[] }> {
    const scope = options?.scope;
    const conditions: any[] = [
      eq(leads.organizationId, organizationId),
      isNull(leads.deletedAt),
    ];
    if (options?.extraLeadId) {
      conditions.push(eq(leads.id, options.extraLeadId));
    }

    if (query.stageId) {
      const stageIds = parseCsvQueryParam(query.stageId);
      if (stageIds.length === 1) {
        conditions.push(eq(leads.stageId, stageIds[0]));
      } else if (stageIds.length > 1) {
        conditions.push(inArray(leads.stageId, stageIds));
      }
    }

    // Agents see their own leads by default. When they *search*, also surface
    // unassigned leads and leads owned by other agents (read-only / claimable).
    // Unassigned-only browse also skips the team filter (own ∩ null is empty).
    // Managers/admins are always limited to their team tree (no unassigned
    // unless the owner enabled it for that admin).
    const searching = Boolean(query.search?.trim());
    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      organizationId,
      scope,
    );
    const wantsUnassignedOnly =
      !!scope &&
      isAgent(scope.role) &&
      !!query.assignedUserId &&
      parseCsvQueryParam(query.assignedUserId).every(
        (id) => id === 'null' || id === 'unassigned',
      );
    const skipTeamFilter = Boolean(
      (scope && isAgent(scope.role) && searching) || wantsUnassignedOnly,
    );
    if (!skipTeamFilter) {
      const teamCond = assignedUserCondition(leads.assignedUserId, teamScope);
      if (teamCond) conditions.push(teamCond);
    }
    // Apply assignee filter even while searching so agents can narrow to
    // unassigned-only within search results.
    if (
      query.recentlyAssigned === 'true' ||
      query.recentlyAssigned === '1' ||
      query.recentlyAssigned === 'yes'
    ) {
      conditions.push(sql`EXISTS (
        SELECT 1
        FROM ${leadActivities} la
        WHERE la.lead_id = ${leads.id}
          AND la.organization_id = ${organizationId}
          AND la.type IN ('assignment', 'lead_assigned')
          AND la.created_at > now() - interval '7 days'
      )`);
    }

    if (query.assignedUserId) {
      const assigneeIds = parseCsvQueryParam(query.assignedUserId);
      const hasUnassigned = assigneeIds.some(
        (id) => id === 'null' || id === 'unassigned',
      );
      const userIds = assigneeIds.filter(
        (id) => id !== 'null' && id !== 'unassigned',
      );
      const parts: any[] = [];
      if (hasUnassigned) parts.push(isNull(leads.assignedUserId));
      if (userIds.length === 1) parts.push(eq(leads.assignedUserId, userIds[0]));
      else if (userIds.length > 1) {
        parts.push(inArray(leads.assignedUserId, userIds));
      }
      if (parts.length === 1) conditions.push(parts[0]);
      else if (parts.length > 1) conditions.push(or(...parts)!);
    }

    if (query.priority) {
      const priorities = parseCsvQueryParam(query.priority) as Array<
        'low' | 'medium' | 'high' | 'urgent'
      >;
      if (priorities.length === 1) {
        conditions.push(eq(leads.priority, priorities[0]));
      } else if (priorities.length > 1) {
        conditions.push(inArray(leads.priority, priorities));
      }
    }

    if (query.segmentId) {
      const ids = parseCsvQueryParam(query.segmentId);
      if (ids.length === 1) conditions.push(eq(leads.segmentId, ids[0]));
      else if (ids.length > 1) conditions.push(inArray(leads.segmentId, ids));
    }
    // Broadcasts / campaigns leave out non-sell customer types (vendors); untyped leads stay in.
    if (query.excludeSegmentId) {
      const ids = parseCsvQueryParam(query.excludeSegmentId);
      if (ids.length) {
        conditions.push(or(isNull(leads.segmentId), notInArray(leads.segmentId, ids))!);
      }
    }
    if (query.segmentClassificationStatus) {
      conditions.push(
        eq(leads.segmentClassificationStatus, query.segmentClassificationStatus),
      );
    }
    if (query.segmentReview) {
      // provisional = AI guess waiting for review; conflict = AI disagrees with a staff label.
      const provisionalCond = eq(leads.segmentClassificationStatus, 'provisional');
      const conflictCond = sql`jsonb_typeof(${leads.nurtureMeta} #> '{segment,conflict}') = 'object'`;
      if (query.segmentReview === 'provisional') conditions.push(provisionalCond);
      else if (query.segmentReview === 'conflict') conditions.push(conflictCond);
      else if (query.segmentReview === 'any') conditions.push(or(provisionalCond, conflictCond)!);
    }
    if (query.engagementStatusId) {
      const ids = parseCsvQueryParam(query.engagementStatusId);
      if (ids.length === 1) {
        conditions.push(eq(leads.engagementStatusId, ids[0]));
      } else if (ids.length > 1) {
        conditions.push(inArray(leads.engagementStatusId, ids));
      }
    }
    if (query.intentId) {
      const ids = parseCsvQueryParam(query.intentId);
      const intentParts = ids.map(
        (id) =>
          sql`${leads.intentIds} @> ${JSON.stringify([id])}::jsonb`,
      );
      if (intentParts.length === 1) conditions.push(intentParts[0]);
      else if (intentParts.length > 1) conditions.push(or(...intentParts)!);
    }
    if (query.customerSilentMinDays) {
      const days = Number(query.customerSilentMinDays);
      if (Number.isFinite(days) && days > 0) {
        conditions.push(sql`COALESCE(
          (SELECT max(m.created_at) FROM messages m
            WHERE m.conversation_id = ${leads.conversationId} AND m.sender_type = 'customer'
              AND NOT m.is_internal AND m.deleted_at IS NULL),
          ${leads.createdAt}
        ) < now() - make_interval(days => ${Math.floor(days)})`);
      }
    }
    if (query.nurtureDeliveryState) {
      const states = parseCsvQueryParam(query.nurtureDeliveryState);
      if (states.length === 1) {
        conditions.push(eq(leads.nurtureDeliveryState, states[0]));
      } else if (states.length > 1) {
        conditions.push(inArray(leads.nurtureDeliveryState, states));
      }
    }

    if (query.leadType) {
      const leadTypeExpr = sql`COALESCE(
        NULLIF(TRIM(${leadStates.extractedData}->>'lead_type'), ''),
        NULLIF(TRIM(${leads.aiMemory}->>'lead_type'), ''),
        NULLIF(TRIM(${leads.customerData}->>'leadType'), '')
      )`;
      const types = parseCsvQueryParam(query.leadType);
      const hasMissing = types.includes(MISSING_FILTER_VALUE);
      const rest = types.filter((t) => t !== MISSING_FILTER_VALUE);
      const typeParts: any[] = [];
      if (hasMissing) typeParts.push(sql`${leadTypeExpr} IS NULL`);
      if (rest.length === 1) {
        typeParts.push(sql`lower(${leadTypeExpr}) = lower(${rest[0]})`);
      } else if (rest.length > 1) {
        typeParts.push(
          sql`lower(${leadTypeExpr}) IN (${sql.join(
            rest.map((t) => sql`lower(${t})`),
            sql`, `,
          )})`,
        );
      }
      if (typeParts.length === 1) conditions.push(typeParts[0]);
      else if (typeParts.length > 1) conditions.push(or(...typeParts)!);
    }

    if (query.phoneCountryCode) {
      const codeExpr = phoneCallingCodeSql(leads.phone);
      const codes = parseCsvQueryParam(query.phoneCountryCode);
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
      if (codeParts.length === 1) conditions.push(codeParts[0]);
      else if (codeParts.length > 1) conditions.push(or(...codeParts)!);
    }

    if (query.tag) {
      const tags = parseCsvQueryParam(query.tag);
      const tagParts = tags.map(
        (tag) =>
          sql`(
          EXISTS (
            SELECT 1 FROM jsonb_array_elements_text(${leads.tags}) AS t
            WHERE lower(t) = lower(${tag})
          )
          OR EXISTS (
            SELECT 1 FROM ${conversations} c
            WHERE c.id = ${leads.conversationId}
              AND c.deleted_at IS NULL
              AND EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(c.labels) = 'array' THEN c.labels ELSE '[]'::jsonb END) AS lb
                WHERE lower(lb) = lower(${tag})
              )
          )
        )`,
      );
      if (tagParts.length === 1) conditions.push(tagParts[0]);
      else if (tagParts.length > 1) conditions.push(or(...tagParts)!);
    }

    if (query.search) {
      const searchTerm = query.search.trim();
      const digitSearch = phoneDigitsForSearch(searchTerm);
      const compact = searchTerm.replace(/[\s\-()]/g, '');
      // Call-recording matcher hits GET /leads?search=9781… in parallel.
      // Scanning messages + extracted_data JSON for every digit query
      // saturated Postgres (3–4 min) and blocked inbox list.
      const isPhoneQuery =
        digitSearch.length >= 6 && /^\+?\d+$/.test(compact);

      if (isPhoneQuery) {
        // Digits only: a raw ILIKE match always implies this one, and it alone can use
        // leads_phone_digits_trgm_idx (migration 0229).
        conditions.push(
          sql`regexp_replace(COALESCE(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${'%' + digitSearch + '%'}`,
        );
      } else {
        const searchConditions = [
          ilike(leads.name, `%${searchTerm}%`),
          ilike(leads.email, `%${searchTerm}%`),
          ilike(leads.phone, `%${searchTerm}%`),
          ilike(leads.company, `%${searchTerm}%`),
          // Lead Fields live in facts (new engine) and extracted_data (old engine).
          // IN (uncorrelated subquery), not EXISTS: Postgres runs it once and hashes the
          // ids instead of re-running it for each of the org's leads (6s searches at 70k).
          sql`${leads.id} IN (
            SELECT ls.lead_id FROM ${leadStates} ls
            INNER JOIN ${leads} sl ON sl.id = ls.lead_id
            WHERE sl.organization_id = ${organizationId}
              AND (
                ls.extracted_data::text ILIKE ${'%' + searchTerm + '%'}
                OR ls.facts::text ILIKE ${'%' + searchTerm + '%'}
              )
          )`,
          sql`${leads.conversationId} IN (
            SELECT m.conversation_id FROM ${messages} m
            WHERE m.organization_id = ${organizationId}
              AND m.deleted_at IS NULL
              AND m.content ILIKE ${'%' + searchTerm + '%'}
          )`,
        ];

        if (digitSearch.length >= 6) {
          searchConditions.push(
            sql`regexp_replace(COALESCE(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${'%' + digitSearch + '%'}`,
          );
        }

        conditions.push(or(...searchConditions)!);
      }
    }

    if (query.adIntent) {
      // Meta 360 C7: ad lead score band (hot / warm / cold), CSV = any of.
      const bands = String(query.adIntent)
        .split(',')
        .map((b) => b.trim().toLowerCase())
        .filter((b) => b === 'hot' || b === 'warm' || b === 'cold');
      if (bands.length) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM meta_ad_lead_scores sc
          WHERE sc.lead_id = ${leads.id} AND sc.band IN ${bands}
        )`);
      } else {
        conditions.push(sql`false`);
      }
    }

    if (query.metaAdId || query.metaCampaignId) {
      const adId = query.metaAdId;
      const campaignId = query.metaCampaignId;
      if (adId && query.startDate && query.endDate) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.ad_id = ${adId}
            AND a.created_time >= ${query.startDate}::timestamptz
            AND a.created_time <= ${query.endDate}::timestamptz
        )`);
      } else if (adId && query.startDate) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.ad_id = ${adId}
            AND a.created_time >= ${query.startDate}::timestamptz
        )`);
      } else if (adId && query.endDate) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.ad_id = ${adId}
            AND a.created_time <= ${query.endDate}::timestamptz
        )`);
      } else if (adId) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.ad_id = ${adId}
        )`);
      } else if (campaignId && query.startDate && query.endDate) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.campaign_id = ${campaignId}
            AND a.created_time >= ${query.startDate}::timestamptz
            AND a.created_time <= ${query.endDate}::timestamptz
        )`);
      } else if (campaignId && query.startDate) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.campaign_id = ${campaignId}
            AND a.created_time >= ${query.startDate}::timestamptz
        )`);
      } else if (campaignId && query.endDate) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.campaign_id = ${campaignId}
            AND a.created_time <= ${query.endDate}::timestamptz
        )`);
      } else if (campaignId) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.campaign_id = ${campaignId}
        )`);
      }
    } else if (query.metaMatched === '1' || query.metaMatched === 'true') {
      if (query.startDate && query.endDate) {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
            AND a.created_time >= ${query.startDate}::timestamptz
            AND a.created_time <= ${query.endDate}::timestamptz
        )`);
      } else {
        conditions.push(sql`EXISTS (
          SELECT 1 FROM ${metaAdAttributions} a
          WHERE a.lead_id = ${leads.id}
            AND a.organization_id = ${organizationId}
        )`);
      }
    } else {
      if (query.startDate) {
        conditions.push(
          sql`GREATEST(${leads.createdAt}, ${leads.updatedAt}, COALESCE(${conversations.lastMessageAt}, ${leads.updatedAt})) >= ${query.startDate}`,
        );
      }

      if (query.endDate) {
        conditions.push(
          sql`GREATEST(${leads.createdAt}, ${leads.updatedAt}, COALESCE(${conversations.lastMessageAt}, ${leads.updatedAt})) <= ${query.endDate}`,
        );
      }
    }

    if (query.productId) {
      const subquery = this.databaseService.db
        .select({ id: leadProducts.leadId })
        .from(leadProducts)
        .where(
          and(
            eq(leadProducts.productId, query.productId),
            eq(leadProducts.organizationId, organizationId),
          ),
        );
      conditions.push(sql`${leads.id} in ${subquery}`);
    }

    const filledForms = filledFormCondition(query.filledFormId);
    if (filledForms) {
      conditions.push(sql`EXISTS (
        SELECT 1 FROM ops_form_submissions s
        JOIN ops_forms f ON f.id = s.form_id
        WHERE s.lead_id = ${leads.id}
          AND s.organization_id = ${organizationId}
          AND s.deleted_at IS NULL
          AND f.deleted_at IS NULL
          AND ${filledForms}
      )`);
    }

    const conditionsForTotals = [...conditions];

    if (query.hasBudget === 'true') {
      conditions.push(await this.hasBudgetCondition(organizationId));
    }

    if (query.filters) {
      const filterSpec = parseFiltersParam(query.filters);
      if (filterSpec?.filters?.length) {
        const catalog =
          await this.leadInsightCanonicalizer.enrichCatalogWithClusters(
            organizationId,
            await this.leadFilterCatalogService.buildCatalog(organizationId),
          );
        const aiFilterSql = LeadFilterSqlBuilder.buildConditions(
          filterSpec,
          catalog,
          await loadOrgTimezone(this.databaseService.db, organizationId),
        );
        if (aiFilterSql) {
          conditions.push(aiFilterSql);
          conditionsForTotals.push(aiFilterSql);
        }
      }
    }

    if (query.instanceId) {
      const instanceIds = parseCsvQueryParam(query.instanceId);
      const originParts: any[] = [];
      for (const instanceId of instanceIds) {
        if (instanceId === 'indiamart') {
          originParts.push(
            or(
              leadOriginIndiaMartCond(organizationId),
              sql`${effectiveLeadSourceSql(leads.source)} = 'indiamart'`,
            )!,
          );
        } else if (isNonChannelLeadSource(instanceId)) {
          // Import / Meta ads / Manual: where the lead came from (leads.source).
          originParts.push(
            sql`${effectiveLeadSourceSql(leads.source)} = ${instanceId}`,
          );
        } else if (instanceId === 'instagram' || instanceId === 'messenger') {
          const channelInstances =
            instanceId === 'instagram'
              ? await this.databaseService.db
                  .select({ id: instagramInstances.id })
                  .from(instagramInstances)
                  .where(eq(instagramInstances.organizationId, organizationId))
              : await this.databaseService.db
                  .select({ id: messengerInstances.id })
                  .from(messengerInstances)
                  .where(eq(messengerInstances.organizationId, organizationId));
          const channelIds = channelInstances.map((i) => i.id).filter(Boolean);
          originParts.push(
            leadOriginChannelCond(organizationId, instanceId, channelIds),
          );
        } else {
          originParts.push(leadOriginInstanceCond(organizationId, instanceId));
        }
      }
      if (originParts.length === 1) {
        conditions.push(originParts[0]);
        conditionsForTotals.push(originParts[0]);
      } else if (originParts.length > 1) {
        const combined = or(...originParts)!;
        conditions.push(combined);
        conditionsForTotals.push(combined);
      }
    }

    return { conditions, conditionsForTotals };
  }

  async findAll(
    organizationId: string,
    query: LeadQueryDto,
    scope?: RequestScope,
  ) {
    const page = query.page || 1;
    const limit = query.limit || 10;
    const offset = (page - 1) * limit;

    const { conditions, conditionsForTotals } =
      await this.collectLeadListConditions(organizationId, query, { scope });

    const whereClause = and(...conditions);
    const whereClauseForTotals = and(...conditionsForTotals);
    const orderByClause = this.leadListOrderBy(query);

    const [countRows, items, instanceMap] = await Promise.all([
      this.databaseService.db
        .select({
          count: sql<number>`count(*)::int`,
          totalValue: sql<number>`COALESCE(sum(${leads.value}), 0)::float`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(whereClauseForTotals),
      this.leadListRows()
        .where(whereClause)
        .limit(limit)
        .offset(offset)
        .orderBy(...orderByClause),
      this.loadLeadChannelInstances(organizationId),
    ]);
    const [countResult] = countRows;
    const enrichedItems = await this.enrichLeadListItems(
      organizationId,
      items,
      instanceMap,
    );

    return {
      items: enrichedItems,
      total: countResult?.count || 0,
      totalValue: countResult?.totalValue || 0,
      page,
      limit,
    };
  }

  /**
   * First page of every pipeline column in one call (the board used to send one
   * GET /leads per stage). query.stageId lists the columns; later pages still use GET /leads.
   */
  async findBoard(
    organizationId: string,
    query: LeadQueryDto,
    scope?: RequestScope,
  ) {
    const stageIds = parseCsvQueryParam(query.stageId).filter((id) =>
      UUID_RE.test(id),
    );
    const limit = Math.min(query.limit || 20, 100);
    const columns: Record<
      string,
      { items: any[]; total: number; totalValue: number }
    > = {};
    for (const id of stageIds) columns[id] = { items: [], total: 0, totalValue: 0 };
    if (!stageIds.length) return { columns };

    const { conditions, conditionsForTotals } =
      await this.collectLeadListConditions(
        organizationId,
        { ...query, stageId: stageIds.join(',') },
        { scope },
      );
    const whereClause = and(...conditions);
    const orderByClause = this.leadListOrderBy(query);
    const stageArray = sql`ARRAY[${sql.join(
      stageIds.map((id) => sql`${id}`),
      sql`, `,
    )}]::uuid[]`;

    const [countRows, topRows, instanceMap] = await Promise.all([
      this.databaseService.db
        .select({
          stageId: leads.stageId,
          count: sql<number>`count(*)::int`,
          totalValue: sql<number>`COALESCE(sum(${leads.value}), 0)::float`,
        })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(and(...conditionsForTotals))
        .groupBy(leads.stageId),
      // Per stage: the same WHERE/ORDER as GET /leads, LIMIT n, on the stage index.
      this.databaseService.db.execute(sql`
        SELECT x.id
        FROM unnest(${stageArray}) AS s(stage_id)
        CROSS JOIN LATERAL (
          SELECT ${leads.id} AS id
          FROM ${leads}
          LEFT JOIN ${leadStates} ON ${leadStates.leadId} = ${leads.id}
          LEFT JOIN ${conversations} ON ${leads.conversationId} = ${conversations.id}
          WHERE ${whereClause} AND ${leads.stageId} = s.stage_id
          ORDER BY ${sql.join(orderByClause, sql`, `)}
          LIMIT ${limit}
        ) x
      `),
      this.loadLeadChannelInstances(organizationId),
    ]);

    for (const row of countRows) {
      const col = row.stageId ? columns[row.stageId] : undefined;
      if (col) {
        col.total = row.count || 0;
        col.totalValue = row.totalValue || 0;
      }
    }

    const ids = (topRows as any[]).map((r) => r.id as string);
    if (!ids.length) return { columns };
    const items = await this.leadListRows()
      .where(inArray(leads.id, ids))
      .orderBy(...orderByClause);
    const enriched = await this.enrichLeadListItems(
      organizationId,
      items,
      instanceMap,
    );
    for (const item of enriched as any[]) {
      columns[item.stageId]?.items.push(item);
    }
    return { columns };
  }

  /** Sort plus newest-first and id as tie-breaks, so pages and columns are stable. */
  private leadListOrderBy(query: LeadQueryDto): SQL[] {
    let orderByClause: any = desc(leads.createdAt);
    if (query.sortBy) {
      if (query.sortBy === 'value') {
        orderByClause =
          query.sortOrder === 'asc'
            ? sql`CAST(${leads.value} AS NUMERIC) asc`
            : sql`CAST(${leads.value} AS NUMERIC) desc`;
      } else if (query.sortBy === 'priority') {
        orderByClause =
          query.sortOrder === 'asc'
            ? sql`CASE ${leads.priority} WHEN 'low' THEN 1 WHEN 'medium' THEN 2 WHEN 'high' THEN 3 WHEN 'urgent' THEN 4 END asc`
            : sql`CASE ${leads.priority} WHEN 'low' THEN 1 WHEN 'medium' THEN 2 WHEN 'high' THEN 3 WHEN 'urgent' THEN 4 END desc`;
      } else if (query.sortBy === 'buyingSignals') {
        orderByClause =
          query.sortOrder === 'asc'
            ? sql`COALESCE((${leads.aiMemory}->>'buying_signals')::int, 0) asc`
            : sql`COALESCE((${leads.aiMemory}->>'buying_signals')::int, 0) desc`;
      } else {
        orderByClause =
          query.sortOrder === 'asc'
            ? sql`${leads.createdAt} asc`
            : sql`${leads.createdAt} desc`;
      }
    }
    return [orderByClause, sql`${leads.createdAt} desc`, sql`${leads.id} desc`];
  }

  /** Columns and joins of a pipeline/list lead row; callers add where/order/limit. */
  private leadListRows() {
    return this.databaseService.db
      .select({
        id: leads.id,
        organizationId: leads.organizationId,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
        assignedUserName: users.name,
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        value: leads.value,
        tags: leads.tags,
        stageId: leads.stageId,
        stage: leadStages.name,
        stageKind: leadStages.kind,
        customerId: leads.customerId,
        dealSequence: leads.dealSequence,
        isOpen: leads.isOpen,
        priority: leads.priority,
        customerData: sql`jsonb_build_object()`.as('customerData'),
        industryData: sql`jsonb_build_object()`.as('industryData'),
        aiMemory: sql`jsonb_strip_nulls(jsonb_build_object(
          'location', ${leads.aiMemory}->>'location',
          'budget', ${leads.aiMemory}->>'budget',
          'buying_signals', ${leads.aiMemory}->>'buying_signals',
          'intent', ${leads.aiMemory}->>'intent',
          'summary', ${leads.aiMemory}->>'summary',
          'origin_channel', ${leads.aiMemory}->>'origin_channel'
        ))`.as('aiMemory'),
        createdAt: leads.createdAt,
        updatedAt: leads.updatedAt,
        aiStatus: conversations.aiStatus,
        aiPauseReason: conversations.aiPauseReason,
        escalationCategory: conversations.escalationCategory,
        extractedData: sql`jsonb_strip_nulls(jsonb_build_object(
          'location', ${leadStates.extractedData}->>'location',
          'budget', ${leadStates.extractedData}->>'budget',
          'intent', ${leadStates.extractedData}->>'intent',
          'phone', ${leadStates.extractedData}->>'phone',
          'mobileNumber', ${leadStates.extractedData}->>'mobileNumber',
          'phoneNumber', ${leadStates.extractedData}->>'phoneNumber'
        ))`.as('extractedData'),
        runtimeContext: sql`jsonb_strip_nulls(jsonb_build_object(
          'salesMode', ${leadStates.runtimeContext}->>'salesMode',
          'parkedForLater', ${leadStates.runtimeContext}->'parkedForLater',
          'parkedUntilHint', ${leadStates.runtimeContext}->'parkedUntilHint',
          'parkedUntil', ${leadStates.runtimeContext}->'parkedUntil',
          'nurtureParkReason', ${leadStates.runtimeContext}->>'nurtureParkReason'
        ))`.as('runtimeContext'),
        segmentId: leads.segmentId,
        segmentSlug: nurtureSegments.slug,
        segmentLabel: nurtureSegments.label,
        segmentDescription: nurtureSegments.description,
        segmentClassificationStatus: leads.segmentClassificationStatus,
        segmentSource: leads.segmentSource,
        nurtureMeta: leads.nurtureMeta,
        aiSuggestionLabel: sql<string | null>`(SELECT ns.label FROM nurture_segments ns WHERE ns.id::text = (${leads.nurtureMeta} #>> '{segment,conflict,aiSegmentId}') LIMIT 1)`,
        engagementStatusId: leads.engagementStatusId,
        engagementStatusSlug: nurtureEngagementStatuses.slug,
        engagementStatusLabel: nurtureEngagementStatuses.label,
        engagementStatusDescription: nurtureEngagementStatuses.description,
        engagementStatusIsTerminal: nurtureEngagementStatuses.isTerminal,
        intentIds: leads.intentIds,
        nurtureSummary: leads.nurtureSummary,
        nfdDueAt: leads.nfdDueAt,
        nurtureDeliveryState: leads.nurtureDeliveryState,
      })
      .from(leads)
      .leftJoin(users, eq(leads.assignedUserId, users.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(nurtureSegments, eq(leads.segmentId, nurtureSegments.id))
      .leftJoin(
        nurtureEngagementStatuses,
        eq(leads.engagementStatusId, nurtureEngagementStatuses.id),
      )
  }

  private async enrichLeadListItems(
    organizationId: string,
    items: Awaited<ReturnType<LeadsService['leadListRows']>>,
    instanceMap: Awaited<ReturnType<LeadsService['loadLeadChannelInstances']>>,
  ) {
    const conversationIds = [
      ...new Set(items.map((r) => r.conversationId).filter(Boolean) as string[]),
    ];
    const lastMessagesMap: Record<
      string,
      { providerInstanceId: string; channel: string }
    > = {};

    if (conversationIds.length > 0) {
      try {
        const lastMessages = await this.databaseService.db.execute(
          latestCustomerMessagePerConversationSql(conversationIds),
        );

        for (const msg of lastMessages as any[]) {
          const metadata = msg.metadata || {};
          if (metadata.providerInstanceId) {
            lastMessagesMap[msg.conversation_id] = {
              providerInstanceId: metadata.providerInstanceId,
              channel: metadata.channel || 'whatsapp',
            };
          }
        }
      } catch (err) {
        this.logger.error(
          'Error querying last messages for leads: ' + String(err),
        );
      }
    }

    const enrichedItems = items.map((item) => {
      let channel = 'Unknown';
      let channelName = '';
      if (item.conversationId && lastMessagesMap[item.conversationId]) {
        const info = lastMessagesMap[item.conversationId];
        const inst = instanceMap[info.providerInstanceId];
        if (inst) {
          channel = inst.channel;
          channelName = inst.name;
        } else {
          channel = info.channel;
        }
      }
      const segment = buildSegmentView({
        id: item.segmentId,
        slug: item.segmentSlug,
        label: item.segmentLabel,
        description: item.segmentDescription,
        status: item.segmentClassificationStatus,
        source: item.segmentSource,
        meta: item.nurtureMeta,
        aiSuggestionLabel: item.aiSuggestionLabel,
      });

      const engagementStatus = item.engagementStatusId
        ? {
            id: item.engagementStatusId,
            slug: item.engagementStatusSlug,
            label: item.engagementStatusLabel,
            description: item.engagementStatusDescription,
            isTerminal: item.engagementStatusIsTerminal,
          }
        : null;

      const {
        segmentSlug,
        segmentLabel,
        segmentDescription,
        segmentClassificationStatus,
        engagementStatusSlug,
        engagementStatusLabel,
        engagementStatusDescription,
        engagementStatusIsTerminal,
        runtimeContext,
        ...cleanItem
      } = item as typeof item & { runtimeContext?: Record<string, any> | null };

      const ctx = runtimeContext || {};
      const salesMode =
        ctx.salesMode === 'nurturing' ||
        ctx.salesMode === 'closing' ||
        ctx.salesMode === 'human_owned' ||
        ctx.salesMode === 'qualifying'
          ? ctx.salesMode
          : 'qualifying';

      return {
        ...cleanItem,
        segment,
        engagementStatus,
        channel,
        channelName,
        salesMode,
        parkedForLater:
          ctx.parkedForLater === true || salesMode === 'nurturing',
        parkedUntilHint: ctx.parkedUntilHint || ctx.parkedUntil || null,
        nurtureParkReason: ctx.nurtureParkReason || null,
      };
    });

    // Role fields (city, quantity, timeline, …) through the org's Lead Fields — list chips.
    const roleValues = this.leadFields
      ? await this.leadFields
          .roleValuesForLeads(organizationId, enrichedItems.map((i: any) => i.id))
          .catch(() => new Map())
      : new Map();
    for (const item of enrichedItems as any[]) item.fieldRoles = roleValues.get(item.id) || {};
    return enrichedItems;
  }

  private async loadLeadChannelInstances(organizationId: string) {
    const cached = this.instanceMapCache.get(organizationId);
    if (
      cached &&
      Date.now() - cached.at < LeadsService.INSTANCE_MAP_TTL_MS
    ) {
      return cached.map;
    }
    const [wInstances, igInstances, msgInstances] = await Promise.all([
      this.databaseService.db
        .select({
          id: whatsappInstances.providerInstanceId,
          name: whatsappInstances.name,
        })
        .from(whatsappInstances)
        .where(eq(whatsappInstances.organizationId, organizationId)),
      this.databaseService.db
        .select({
          id: instagramInstances.id,
          name: instagramInstances.name,
        })
        .from(instagramInstances)
        .where(eq(instagramInstances.organizationId, organizationId)),
      this.databaseService.db
        .select({
          id: messengerInstances.id,
          name: messengerInstances.name,
        })
        .from(messengerInstances)
        .where(eq(messengerInstances.organizationId, organizationId)),
    ]);
    const instanceMap: Record<string, { channel: string; name: string }> = {};
    wInstances.forEach((i) => {
      if (
        !i.id ||
        i.id.startsWith('playground_instance_') ||
        i.name === 'Playground Dummy Instance'
      ) {
        return;
      }
      instanceMap[i.id] = { channel: 'whatsapp', name: i.name || 'WhatsApp' };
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
    this.instanceMapCache.set(organizationId, {
      at: Date.now(),
      map: instanceMap,
    });
    return instanceMap;
  }

  /** IDs matching the same filters as findAll (org-wide when scope is omitted). */
  async listIds(
    organizationId: string,
    query: LeadQueryDto,
    options?: { extraLeadId?: string; max?: number | null },
  ): Promise<{ ids: string[]; total: number }> {
    const max = options?.max === null
      ? null
      : Math.min(Math.max(options?.max ?? 5000, 1), 10000);
    const { conditions } = await this.collectLeadListConditions(
      organizationId,
      query,
      { extraLeadId: options?.extraLeadId },
    );
    const whereClause = and(...conditions);

    const [countResult] = await this.databaseService.db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(leads)
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(whereClause);

    const ids = await collectLeadIdPages((afterId, limit) =>
      this.databaseService.db
        .select({ id: leads.id })
        .from(leads)
        .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
        .leftJoin(conversations, eq(leads.conversationId, conversations.id))
        .where(and(whereClause, afterId ? gt(leads.id, afterId) : undefined))
        .orderBy(asc(leads.id))
        .limit(limit),
      max,
    );

    return { ids, total: countResult?.count || 0 };
  }

  async leadMatchesQuery(
    organizationId: string,
    leadId: string,
    query: LeadQueryDto,
  ): Promise<boolean> {
    const { ids } = await this.listIds(organizationId, query, {
      extraLeadId: leadId,
      max: 1,
    });
    return ids[0] === leadId;
  }

  /**
   * Find detailed single lead
   */
  async findOne(organizationId: string, id: string, scope?: RequestScope) {
    const [lead] = await this.databaseService.db
      .select({
        id: leads.id,
        organizationId: leads.organizationId,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
        assignedUserName: users.name,
        name: leads.name,
        email: leads.email,
        phone: leads.phone,
        company: leads.company,
        value: leads.value,
        tags: leads.tags,
        source: leads.source,
        stageId: leads.stageId,
        stage: leadStages.name,
        stageKind: leadStages.kind,
        customerId: leads.customerId,
        previousLeadId: leads.previousLeadId,
        dealSequence: leads.dealSequence,
        isOpen: leads.isOpen,
        priority: leads.priority,
        customerData: leads.customerData,
        industryData: leads.industryData,
        aiMemory: leads.aiMemory,
        createdAt: leads.createdAt,
        updatedAt: leads.updatedAt,
        aiStatus: conversations.aiStatus,
        aiPauseReason: conversations.aiPauseReason,
        escalationCategory: conversations.escalationCategory,
        segmentId: leads.segmentId,
        segmentSlug: nurtureSegments.slug,
        segmentLabel: nurtureSegments.label,
        segmentDescription: nurtureSegments.description,
        segmentClassificationStatus: leads.segmentClassificationStatus,
        segmentSource: leads.segmentSource,
        nurtureMeta: leads.nurtureMeta,
        aiSuggestionLabel: sql<string | null>`(SELECT ns.label FROM nurture_segments ns WHERE ns.id::text = (${leads.nurtureMeta} #>> '{segment,conflict,aiSegmentId}') LIMIT 1)`,
        engagementStatusId: leads.engagementStatusId,
        engagementStatusSlug: nurtureEngagementStatuses.slug,
        engagementStatusLabel: nurtureEngagementStatuses.label,
        engagementStatusDescription: nurtureEngagementStatuses.description,
        engagementStatusIsTerminal: nurtureEngagementStatuses.isTerminal,
        intentIds: leads.intentIds,
        nurtureSummary: leads.nurtureSummary,
        nfdDueAt: leads.nfdDueAt,
        nurtureDeliveryState: leads.nurtureDeliveryState,
      })
      .from(leads)
      .leftJoin(users, eq(leads.assignedUserId, users.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .leftJoin(leadStages, eq(leads.stageId, leadStages.id))
      .leftJoin(nurtureSegments, eq(leads.segmentId, nurtureSegments.id))
      .leftJoin(
        nurtureEngagementStatuses,
        eq(leads.engagementStatusId, nurtureEngagementStatuses.id),
      )
      .where(
        and(
          eq(leads.organizationId, organizationId),
          eq(leads.id, id),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }

    // Resolve intents details
    let intents: any[] = [];
    if (lead.intentIds && lead.intentIds.length > 0) {
      const intentIdsList = lead.intentIds;
      intents = await this.databaseService.db
        .select()
        .from(nurtureIntents)
        .where(
          and(
            eq(nurtureIntents.organizationId, organizationId),
            inArray(nurtureIntents.id, intentIdsList),
          ),
        );
    }

    // Agents may read any org lead (search / claim). Managers/admins may only
    // open leads inside their team tree.
    if (scope && !isAgent(scope.role)) {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        organizationId,
        scope,
      );
      if (!canAccessAssignedUser(teamScope, lead.assignedUserId)) {
        throw new ForbiddenException('You do not have access to this lead');
      }
    }

    // Get interested products
    const interestedProducts = await this.databaseService.db
      .select({
        productId: leadProducts.productId,
        productName: products.name,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        quantity: leadProducts.quantity,
      })
      .from(leadProducts)
      .innerJoin(products, eq(leadProducts.productId, products.id))
      .where(eq(leadProducts.leadId, id));

    // Product enquiries (AI draft + human review)
    const productAlias = products;
    const enquiries = await this.databaseService.db
      .select({
        id: leadEnquiries.id,
        productId: leadEnquiries.productId,
        productName: productAlias.name,
        requestedName: leadEnquiries.requestedName,
        quantity: leadEnquiries.quantity,
        unit: leadEnquiries.unit,
        timeline: leadEnquiries.timeline,
        status: leadEnquiries.status,
        source: leadEnquiries.source,
        reviewDecision: leadEnquiries.reviewDecision,
        rejectionReason: leadEnquiries.rejectionReason,
        suggestedProductId: leadEnquiries.suggestedProductId,
        matchConfidence: leadEnquiries.matchConfidence,
        reviewedAt: leadEnquiries.reviewedAt,
        sourcingTaskId: leadEnquiries.sourcingTaskId,
        marketQuote: leadEnquiries.marketQuote,
        createdAt: leadEnquiries.createdAt,
        updatedAt: leadEnquiries.updatedAt,
      })
      .from(leadEnquiries)
      .leftJoin(productAlias, eq(leadEnquiries.productId, productAlias.id))
      .where(
        and(
          eq(leadEnquiries.organizationId, organizationId),
          eq(leadEnquiries.leadId, id),
        ),
      )
      .orderBy(desc(leadEnquiries.createdAt));

    // Get notes
    const notes = await this.databaseService.db
      .select({
        id: leadNotes.id,
        content: leadNotes.content,
        createdAt: leadNotes.createdAt,
        createdById: leadNotes.createdById,
        createdByName: users.name,
      })
      .from(leadNotes)
      .leftJoin(users, eq(leadNotes.createdById, users.id))
      .where(eq(leadNotes.leadId, id))
      .orderBy(sql`${leadNotes.createdAt} desc`);

    // Get activities
    const activities = await this.databaseService.db
      .select({
        id: leadActivities.id,
        type: leadActivities.type,
        description: leadActivities.description,
        createdAt: leadActivities.createdAt,
        metadata: leadActivities.metadata,
        performedById: leadActivities.performedById,
        performedByName: users.name,
        via: leadActivities.via,
        viaClient: leadActivities.viaClient,
      })
      .from(leadActivities)
      .leftJoin(users, eq(leadActivities.performedById, users.id))
      .where(eq(leadActivities.leadId, id))
      .orderBy(sql`${leadActivities.createdAt} desc`);

    // Get V3 lead state
    const [leadStateRecord] = await this.databaseService.db
      .select()
      .from(leadStates)
      .where(eq(leadStates.leadId, id))
      .limit(1);

    const {
      segmentSlug,
      segmentLabel,
      segmentDescription,
      segmentClassificationStatus,
      segmentSource,
      nurtureMeta,
      aiSuggestionLabel,
      engagementStatusSlug,
      engagementStatusLabel,
      engagementStatusDescription,
      engagementStatusIsTerminal,
      ...cleanLead
    } = lead;

    const segment = buildSegmentView({
      id: lead.segmentId,
      slug: segmentSlug,
      label: segmentLabel,
      description: segmentDescription,
      status: segmentClassificationStatus,
      source: segmentSource,
      meta: nurtureMeta,
      aiSuggestionLabel,
    });

    const engagementStatus = lead.engagementStatusId
      ? {
          id: lead.engagementStatusId,
          slug: engagementStatusSlug,
          label: engagementStatusLabel,
          description: engagementStatusDescription,
          isTerminal: engagementStatusIsTerminal,
        }
      : null;

    // Earliest actionable scheduled/snoozed follow-up for detail UI (edit / send now).
    const [nextFollowup] = await this.databaseService.db
      .select({
        id: leadFollowups.id,
        type: leadFollowups.type,
        status: leadFollowups.status,
        subject: leadFollowups.subject,
        plannedMessage: leadFollowups.plannedMessage,
        aiRationale: leadFollowups.aiRationale,
        dueAt: leadFollowups.dueAt,
        snoozedUntil: leadFollowups.snoozedUntil,
      })
      .from(leadFollowups)
      .where(
        and(
          eq(leadFollowups.organizationId, organizationId),
          eq(leadFollowups.leadId, id),
          or(
            eq(leadFollowups.status, 'scheduled'),
            eq(leadFollowups.status, 'snoozed'),
          ),
        ),
      )
      .orderBy(asc(leadFollowups.dueAt))
      .limit(1);

    return {
      ...cleanLead,
      segmentSource,
      nurtureMeta,
      segment,
      engagementStatus,
      intents,
      interestedProducts,
      enquiries,
      notes,
      activities,
      nextFollowup: nextFollowup || null,
      activeWorkflowState: null,
      leadState: leadStateRecord || null,
      funnel: await this.leadFunnel.getLeadFunnel(organizationId, id),
      ...(await this.resolveLeadFieldViews(
        organizationId,
        cleanLead as LeadRecordForFields,
        leadStateRecord as { facts?: unknown; extractedData?: unknown } | null,
      )),
    };
  }

  /**
   * What the lead knows, resolved through the org's Lead Fields: `leadFields` (every field with a
   * value — what web, mobile and MCP show) and `qualification` (the role fields: quantity, timeline,
   * budget, project type, material, city — the lead page's qualification row).
   */
  private async resolveLeadFieldViews(
    organizationId: string,
    lead: LeadRecordForFields,
    state: { facts?: unknown; extractedData?: unknown } | null,
  ) {
    const index = await this.leadFieldIndex(organizationId);
    const input = {
      facts: state?.facts as Record<string, unknown>,
      extractedData: state?.extractedData as Record<string, unknown>,
      customerData: lead.customerData as Record<string, unknown>,
      aiMemory: lead.aiMemory as Record<string, unknown>,
      record: lead,
      index,
    };
    const leadFields = resolvedLeadFields(input);
    const profile = buildLeadProfile(input);
    const from = (src: ProfileSource) =>
      src === 'human' ? 'agent' : src === 'import' || src === 'record' ? 'lead' : 'ai';
    const role = (r: LeadFieldRole) => {
      const field = (index ?? DEFAULT_LEAD_FIELD_INDEX).forRole(r);
      const key = field?.key ?? null;
      const entry = key ? profile.get(key) : undefined;
      const value = entry ? leadFields.find((f) => f.key === entry.key)?.display : undefined;
      return entry && value && entry.value !== '__DECLINED__' && entry.value !== '__NOT_RELEVANT__'
        ? { value, from: from(entry.source), key: entry.key }
        : null;
    };
    // R7: "Form says X, chat says Y" — values the AI was not allowed to overwrite.
    const idx = index ?? DEFAULT_LEAD_FIELD_INDEX;
    const fieldConflicts = getFieldConflicts(input.facts).map((c) => ({
      key: c.key,
      label: idx.field(c.key)?.label ?? leadFields.find((f) => f.key === c.key)?.label ?? c.key,
      kept: { ...c.kept, display: displayProfileValue(c.kept.value) },
      proposed: { source: c.proposed.source, value: c.proposed.value, display: displayProfileValue(c.proposed.value) },
      at: c.at,
    }));
    return {
      leadFields,
      fieldConflicts,
      qualification: {
        quantity_sqft: role('quantity'),
        timeline: role('timeline'),
        budget: role('budget'),
        project_type: role('project_type'),
        material_type: role('material'),
        city: role('city'),
      },
    };
  }

  /**
   * Auth + fields needed to mutate a lead. Skips notes/activities/enquiries
   * that findOne loads for the detail page.
   */
  private async getLeadCore(
    organizationId: string,
    id: string,
    scope?: RequestScope,
  ) {
    const [lead] = await this.databaseService.db
      .select({
        id: leads.id,
        assignedUserId: leads.assignedUserId,
        stageId: leads.stageId,
        phone: leads.phone,
        name: leads.name,
        email: leads.email,
        company: leads.company,
        value: leads.value,
        conversationId: leads.conversationId,
        customerData: leads.customerData,
        aiMemory: leads.aiMemory,
        tags: leads.tags,
        isOpen: leads.isOpen,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          eq(leads.id, id),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }

    if (scope && !isAgent(scope.role)) {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        organizationId,
        scope,
      );
      if (!canAccessAssignedUser(teamScope, lead.assignedUserId)) {
        throw new ForbiddenException('You do not have access to this lead');
      }
    }

    return lead;
  }

  /**
   * Update lead properties (e.g. stage, details)
   */
  async update(
    organizationId: string,
    performedById: string | null,
    id: string,
    dto: UpdateLeadDto,
    scope?: RequestScope,
    /** `source:'undo'` (Brain History undo) skips routing + won/lost side effects; see stage-undo.util. */
    options?: LeadUpdateWriteOptions,
  ) {
    const existing = await this.getLeadCore(organizationId, id, scope);
    // Only owner/admin may coin new tags; others pick from the org tag list.
    if (dto.tags !== undefined && scope && !canCreateTags(scope.role)) {
      dto = { ...dto, tags: await this.allowedTagsFor(organizationId, existing.tags, dto.tags) };
    }
    let stageClosed = false;
    let leadWon = false;
    let stageFuture = false;

    if (
      scope &&
      isAgent(scope.role) &&
      existing.assignedUserId &&
      existing.assignedUserId !== scope.userId &&
      dto.assignedUserId === undefined
    ) {
      throw new ForbiddenException('You do not have access to this lead');
    }
    // Agents can only self-assign, unless they are the default escalation
    // agent distributing to another agent.
    if (dto.assignedUserId !== undefined) {
      await assertCanReassign(
        this.databaseService.db,
        organizationId,
        scope,
        dto.assignedUserId,
      );
    }

    const updateValues: Partial<typeof leads.$inferInsert> = {};
    if (dto.name !== undefined) updateValues.name = dto.name;
    if (dto.email !== undefined) updateValues.email = dto.email;
    if (dto.phone !== undefined) {
      // Save with country code (91 for Indian mobiles); keep raw value if it
      // is not a recognisable phone so the caller's input is never lost.
      updateValues.phone = dto.phone
        ? toStoredLeadPhone(dto.phone) || dto.phone
        : dto.phone;
    }
    if (dto.company !== undefined) updateValues.company = dto.company;
    if (dto.value !== undefined) updateValues.value = dto.value.toString();
    if (dto.priority !== undefined) updateValues.priority = dto.priority;
    if (dto.stageId !== undefined) updateValues.stageId = dto.stageId;
    if (dto.tags !== undefined) updateValues.tags = dto.tags;
    if (dto.conversationId !== undefined)
      updateValues.conversationId = dto.conversationId;
    if (dto.assignedUserId !== undefined)
      updateValues.assignedUserId = dto.assignedUserId;
    if (dto.customerData !== undefined)
      updateValues.customerData = dto.customerData;
    if (dto.industryData !== undefined)
      updateValues.industryData = dto.industryData;
    if (dto.aiMemory !== undefined) {
      updateValues.aiMemory = preserveSocialIdentityMemory(
        dto.aiMemory,
        (existing.aiMemory || {}) as Record<string, unknown>,
      ) as typeof leads.$inferInsert.aiMemory;
    }

    updateValues.updatedAt = new Date();

    const result = await this.databaseService.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(leads)
        .set(updateValues)
        .where(and(eq(leads.organizationId, organizationId), eq(leads.id, id)))
        .returning();

      // Track stage change activity
      if (dto.stageId && dto.stageId !== existing.stageId) {
        const [newStage] = await tx
          .select({ name: leadStages.name, kind: leadStages.kind })
          .from(leadStages)
          .where(eq(leadStages.id, dto.stageId))
          .limit(1);

        await tx.insert(leadActivities).values({
          organizationId,
          leadId: id,
          ...stageChangeActivity({
            source: options?.source,
            fromStageId: existing.stageId,
            toStageId: dto.stageId,
            toStageName: newStage?.name,
            description: options?.stageChangeDescription,
            metadata: options?.stageChangeMetadata,
          }),
          performedById,
        });

        // An undo revert only puts the row back: open again on an open stage, closed again on
        // won/lost/future. No customer upsert, task auto-close or follow-up lifecycle.
        const undoOpen = undoOpenState(options?.source, newStage?.kind);
        if (undoOpen !== null) {
          await tx
            .update(leads)
            .set({ isOpen: undoOpen, updatedAt: new Date() })
            .where(eq(leads.id, id));
        }

        // Check if the new stage is won/lost and trigger the follow-up lifecycle hook

        if (newStage && runsStageSideEffects(options?.source)) {
          const isWon = newStage.kind === 'won';
          const isLost = newStage.kind === 'lost';
          const isFuture = newStage.kind === 'future';
          if (isWon || isLost || isFuture) {
            stageClosed = isWon || isLost;
            if (isWon) leadWon = true;
            if (isFuture) stageFuture = true;
            const reason = isWon
              ? 'lead_won'
              : isLost
                ? 'lead_lost'
                : 'lead_future';

            const leadClosePatch: Record<string, unknown> = {
              isOpen: false,
              updatedAt: new Date(),
            };
            if (isWon || isLost) {
              leadClosePatch.reviewStatus = 'resolved';
            }

            await tx.update(leads).set(leadClosePatch).where(eq(leads.id, id));

            // Customer upsert before follow-up cancel so a missing phone
            // does not leave cancelled follow-ups on a rolled-back stage move.
            if (isWon) {
              await this.customersService.upsertOnWon(
                {
                  organizationId,
                  leadId: id,
                  phone: updated.phone ?? existing.phone,
                  name: updated.name ?? existing.name,
                  email: updated.email ?? existing.email,
                  company: updated.company ?? existing.company,
                  value: updated.value ?? existing.value,
                },
                tx,
              );
            }

            if (isWon || isLost || isFuture) {
              await tx
                .update(tasks)
                .set({
                  status: 'done',
                  completedAt: new Date(),
                  completedReason: reason,
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(tasks.leadId, id),
                    eq(tasks.organizationId, organizationId),
                    inArray(tasks.status, ['todo', 'in_progress', 'blocked']),
                    isNull(tasks.deletedAt),
                  ),
                );
            }
          }
        }

        // Notify specifically of stage update
        this.realtimeGateway.emitToOrganization(
          organizationId,
          'lead:stage:updated',
          {
            leadId: id,
            fromStageId: existing.stageId,
            toStageId: dto.stageId,
            lead: updated,
          },
        );
      } else {
        // Log general update activity
        await tx.insert(leadActivities).values({
          organizationId,
          leadId: id,
          type: 'lead_updated',
          description: 'Lead details updated',
          performedById,
        });
      }

      const prevType = String(
        (existing.customerData as any)?.leadType ||
          (existing.aiMemory as any)?.lead_type ||
          '',
      ).trim();
      const nextType = String(
        (dto.customerData as any)?.leadType ||
          (dto.aiMemory as any)?.lead_type ||
          prevType,
      ).trim();
      if (nextType && nextType.toLowerCase() !== prevType.toLowerCase()) {
        await tx.insert(leadActivities).values({
          organizationId,
          leadId: id,
          type: 'lead_type_change',
          description: prevType
            ? `Lead type changed from ${prevType} to ${nextType}`
            : `Lead type set to ${nextType}`,
          performedById,
          // Who set the type (Tune-up segment_accuracy separates AI sets from staff edits).
          metadata: { fromType: prevType || null, toType: nextType, source: performedById ? 'user' : 'ai_classifier' },
        });
      }

      // Keep the linked conversation's assignee in sync with the lead.
      const targetConversationId =
        dto.conversationId !== undefined
          ? dto.conversationId
          : existing.conversationId;
      if (dto.assignedUserId !== undefined) {
        await writeSyncedAssignees(tx, {
          leadId: id,
          conversationId: targetConversationId,
          assignee: dto.assignedUserId,
          syncOpenTasks: false,
        });
      }

      // Mirror lead.tags → conversation.labels (skip system source tags).
      if (dto.tags !== undefined && targetConversationId) {
        const nextLabels = labelsFromTagsUpdate(dto.tags);
        const [conv] = await tx
          .select({ id: conversations.id, labels: conversations.labels })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, targetConversationId),
              eq(conversations.organizationId, organizationId),
            ),
          )
          .limit(1);

        if (conv) {
          const prevKey = JSON.stringify(
            [...(conv.labels || [])].map((t) => t.toLowerCase()).sort(),
          );
          const nextKey = JSON.stringify(
            nextLabels.map((t) => t.toLowerCase()).sort(),
          );
          if (prevKey !== nextKey) {
            const [updatedConv] = await tx
              .update(conversations)
              .set({ labels: nextLabels, updatedAt: new Date() })
              .where(eq(conversations.id, conv.id))
              .returning();

            if (updatedConv) {
              this.realtimeGateway.emitToOrganization(
                organizationId,
                'conversation_updated',
                { conversation: updatedConv },
              );
            }
          }
        }
      }

      return updated;
    });

    const hydrated = await this.findOne(organizationId, id, scope);
    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      hydrated,
    );

    // Tags mirror onto the chat's labels: a label on the AI stop list switches the AI off.
    const labelConvId = result.conversationId ?? existing.conversationId;
    if (dto.tags !== undefined && labelConvId) {
      const [conv] = await this.databaseService.db
        .select({ labels: conversations.labels })
        .from(conversations)
        .where(eq(conversations.id, labelConvId))
        .limit(1);
      await this.inboxService
        .syncStopLabelPause(organizationId, labelConvId, conv?.labels || [])
        .catch((err) =>
          this.logger.warn(`Stop-label check failed for ${labelConvId}: ${err?.message || err}`),
        );
      // A tag that names a customer type is a staff decision (same precedence as a chat label:
      // human label > human type > AI), and the classifier re-reads the lead for intents / status.
      await this.applyTypeTag(organizationId, id, dto.tags, conv?.labels || [], scope).catch((err) =>
        this.logger.warn(`Type tag not applied for lead ${id}: ${err?.message || err}`),
      );
      void this.emitLeadContextChanged(organizationId, id, 'labels', labelConvId).catch(() => undefined);
    }

    if (
      dto.phone !== undefined &&
      dto.phone &&
      shouldSyncPhoneToLead(existing.phone, dto.phone)
    ) {
      void this.socialWhatsAppMerge
        .maybeMergeAfterPhoneSet({
          organizationId,
          leadId: id,
          previousPhone: existing.phone,
          newPhone: dto.phone,
          conversationId: result.conversationId ?? existing.conversationId,
        })
        .catch((err) =>
          this.logger.warn(
            `maybeMergeAfterPhoneSet failed for ${id}: ${err?.message || err}`,
          ),
        );
    }

    if (stageClosed || stageFuture || dto.assignedUserId !== undefined) {
      this.realtimeGateway.emitToOrganization(organizationId, 'task:updated', {
        timestamp: new Date().toISOString(),
      });
    }

    if (stageClosed || stageFuture) {
      void this.followupLifecycleService
        .onLeadClosed(
          id,
          organizationId,
          leadWon ? 'won' : stageFuture ? 'future' : 'lost',
        )
        .catch((err) =>
          this.logger.warn(
            `onLeadClosed failed for ${id}: ${err?.message || err}`,
          ),
        );
    }

    if (
      dto.assignedUserId !== undefined &&
      dto.assignedUserId !== existing.assignedUserId
    ) {
      void this.finishLeadReassignSideEffects({
        organizationId,
        leadId: id,
        conversationId: result.conversationId ?? existing.conversationId,
        newAssigneeId: dto.assignedUserId,
        previousAssigneeId: existing.assignedUserId,
        leadName: result.name || existing.name,
      }).catch((err) =>
        this.logger.warn(
          `Failed to sync tasks after lead assignee change ${id}: ${err}`,
        ),
      );
    }

    if (dto.stageId && dto.stageId !== existing.stageId)
      void this.domainEvents?.leadStageChanged({ organizationId, leadId: id, fromStageId: existing.stageId, toStageId: dto.stageId, source: stageMoveSourceOf(options), userId: performedById });

    // A person moved the lead to another open stage: let stage_changed routing rules
    // re-check it (e.g. "Visit Planned → visit team"). Skipped when the same edit picks
    // an owner by hand — that choice wins — and for closed / future stages.
    if (
      shouldRerunStageRouting({
        stageId: dto.stageId,
        previousStageId: existing.stageId,
        assignedUserId: dto.assignedUserId,
        stageClosed,
        stageFuture,
        source: options?.source,
      })
    ) {
      void this.leadRouting?.onStageChanged(organizationId, id);
    }

    if (dto.value !== undefined) {
      void this.checkHighValueHandoff({
        organizationId,
        leadId: id,
        conversationId: result.conversationId ?? existing.conversationId,
        assignedUserId: result.assignedUserId ?? existing.assignedUserId,
        leadName: result.name || existing.name,
        previousValue: parseFloat(existing.value) || 0,
        newValue: dto.value,
      }).catch((err) =>
        this.logger.warn(
          `High-value handoff check failed for ${id}: ${err?.message || err}`,
        ),
      );
    }

    return hydrated;
  }

  /**
   * AI orchestration redesign — shared by both `leads.value` write paths (this method, and
   * `memory-extraction.worker.ts`'s own direct write) so the high-value handoff rule can't drift
   * between them. See `utils/high-value-deal.util.ts` for the pure crossing check.
   */
  private async checkHighValueHandoff(params: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    assignedUserId: string | null;
    leadName: string;
    previousValue: number;
    newValue: number;
  }): Promise<void> {
    const [org] = await this.databaseService.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, params.organizationId))
      .limit(1);

    const aiSettings = (org?.settings as Record<string, unknown> | undefined)
      ?.aiSettings as Record<string, unknown> | undefined;
    const threshold = Number(aiSettings?.highValueDealThreshold);

    if (
      !shouldTriggerHighValueHandoff(
        params.previousValue,
        params.newValue,
        Number.isFinite(threshold) ? threshold : null,
      )
    ) {
      return;
    }

    await this.escalationTasks.onHighValueDealDetected({
      organizationId: params.organizationId,
      leadId: params.leadId,
      conversationId: params.conversationId,
      assignedUserId: params.assignedUserId,
      leadName: params.leadName,
      dealValue: params.newValue,
      threshold,
    });
  }

  private async finishLeadReassignSideEffects(input: {
    organizationId: string;
    leadId: string;
    conversationId: string | null;
    newAssigneeId: string | null;
    previousAssigneeId: string | null;
    leadName: string | null;
  }) {
    let newAssigneeName = 'Unassigned';
    let previousAssigneeName: string | null = null;
    const nameIds = [
      ...(input.newAssigneeId ? [input.newAssigneeId] : []),
      ...(input.previousAssigneeId ? [input.previousAssigneeId] : []),
    ];
    if (nameIds.length > 0) {
      const nameRows = await this.databaseService.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, nameIds));
      const byId = new Map(nameRows.map((r) => [r.id, r.name || 'Agent']));
      if (input.newAssigneeId) {
        newAssigneeName = byId.get(input.newAssigneeId) || 'Agent';
      }
      if (input.previousAssigneeId) {
        previousAssigneeName = byId.get(input.previousAssigneeId) || 'Agent';
      }
    }
    await this.escalationTasks.onLeadReassign({
      organizationId: input.organizationId,
      leadId: input.leadId,
      conversationId: input.conversationId,
      newAssigneeId: input.newAssigneeId,
      previousAssigneeId: input.previousAssigneeId,
      newAssigneeName,
      previousAssigneeName,
      leadName: input.leadName,
    });
  }

  /**
   * Mark lead as customer: move to Won stage (if needed) + upsert customer + purchase snapshot.
   */
  async markAsCustomer(
    organizationId: string,
    performedById: string | null,
    id: string,
    scope?: RequestScope,
    saleValue?: number,
    opts: { valueSkipped?: boolean } = {},
  ) {
    let existing = await this.findOne(organizationId, id, scope);

    // §10bs: the sale amount is recorded with the win, so reports can show cost per sale.
    if (saleValue !== undefined) {
      await this.recordSaleValue(organizationId, performedById, id, saleValue);
      existing = await this.findOne(organizationId, id, scope);
    }
    // Sales ledger (S1, modules/sales): one sale for this "mark as customer"; no-op while its module is off.
    const markedEvent: LeadMarkedCustomerEvent = {
      organizationId,
      leadId: id,
      userId: performedById,
      saleValue: saleValue ?? null,
      valueSkipped: saleValue === undefined && opts.valueSkipped === true,
    };
    this.events?.emit(LEAD_MARKED_CUSTOMER_EVENT, markedEvent);

    if (existing.stageKind === 'won' && existing.customerId) {
      return {
        lead: existing,
        customer: await this.customersService.findOne(
          organizationId,
          existing.customerId,
        ),
      };
    }

    let wonStageId = existing.stageId;
    if (existing.stageKind !== 'won') {
      const [wonStage] = await this.databaseService.db
        .select({ id: leadStages.id })
        .from(leadStages)
        .where(
          and(
            eq(leadStages.organizationId, organizationId),
            eq(leadStages.kind, 'won'),
          ),
        )
        .orderBy(leadStages.order)
        .limit(1);

      if (!wonStage) {
        throw new BadRequestException(
          'No Won stage configured. Set a pipeline stage kind to "won" in settings.',
        );
      }
      wonStageId = wonStage.id;
      await this.update(
        organizationId,
        performedById,
        id,
        { stageId: wonStageId },
        scope,
      );
    } else {
      await this.customersService.upsertOnWon({
        organizationId,
        leadId: id,
        phone: existing.phone,
        name: existing.name,
        email: existing.email,
        company: existing.company,
        value: existing.value,
      });
    }

    const lead = await this.findOne(organizationId, id, scope);
    const customer = lead.customerId
      ? await this.customersService.findOne(organizationId, lead.customerId)
      : null;

    return { lead, customer };
  }

  /** Set the deal's sale amount on the lead and its purchase snapshot, and log it. */
  private async recordSaleValue(
    organizationId: string,
    performedById: string | null,
    leadId: string,
    saleValue: number,
  ) {
    if (!Number.isFinite(saleValue) || saleValue <= 0) {
      throw new BadRequestException('Sale amount must be more than 0');
    }
    const amount = saleValue.toFixed(2);
    await this.databaseService.db
      .update(leads)
      .set({ value: amount, updatedAt: new Date() })
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      );
    await this.databaseService.db
      .update(customerPurchases)
      .set({ value: amount })
      .where(
        and(
          eq(customerPurchases.leadId, leadId),
          eq(customerPurchases.organizationId, organizationId),
        ),
      );
    await this.databaseService.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'sale_recorded',
      description: `Sale recorded: ₹${Number(amount).toLocaleString('en-IN')}`,
      performedById,
      metadata: { value: Number(amount) },
    });
  }

  /**
   * Assign lead to an agent
   */
  async assign(
    organizationId: string,
    performedById: string | null,
    id: string,
    dto: AssignLeadDto,
    scope?: RequestScope,
  ) {
    // Agents can only self-assign, unless they are the default escalation
    // agent distributing to another agent.
    await assertCanReassign(
      this.databaseService.db,
      organizationId,
      scope,
      dto.userId ?? null,
    );

    const existing = await this.findOne(organizationId, id, scope);

    if (
      scope &&
      isAgent(scope.role) &&
      existing.assignedUserId &&
      existing.assignedUserId !== scope.userId
    ) {
      throw new ForbiddenException(
        'This lead is already assigned to another agent',
      );
    }
    if (scope && !isAgent(scope.role)) {
      const teamScope = await resolveTeamDataScope(
        this.databaseService.db,
        organizationId,
        scope,
      );
      if (!canAccessAssignedUser(teamScope, existing.assignedUserId)) {
        throw new ForbiddenException('You do not have access to this lead');
      }
    }

    let userName = 'unassigned';
    if (dto.userId) {
      const [targetUser] = await this.databaseService.db
        .select({ name: users.name })
        .from(users)
        .innerJoin(
          organizationMemberships,
          eq(organizationMemberships.userId, users.id),
        )
        .where(
          and(
            eq(users.id, dto.userId),
            eq(organizationMemberships.organizationId, organizationId),
          ),
        )
        .limit(1);

      if (!targetUser) {
        throw new NotFoundException(
          `User with ID ${dto.userId} not found in this organization`,
        );
      }
      userName = targetUser.name;
    }

    const result = await this.databaseService.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(leads)
        .set({
          assignedUserId: dto.userId || null,
          updatedAt: new Date(),
        })
        .where(and(eq(leads.organizationId, organizationId), eq(leads.id, id)))
        .returning();

      await tx.insert(leadActivities).values({
        organizationId,
        leadId: id,
        type: 'assignment',
        description: dto.userId
          ? `Lead assigned to ${userName}`
          : 'Lead was unassigned',
        metadata: {
          assignedUserId: dto.userId,
          previousAssignedUserId: existing.assignedUserId ?? null,
        },
        performedById,
      });

      await writeSyncedAssignees(tx, {
        leadId: id,
        conversationId: existing.conversationId,
        assignee: dto.userId || null,
        syncOpenTasks: false,
      });

      // Keep the linked conversation paused when a human is assigned.
      if (existing.conversationId && dto.userId) {
        await tx
          .update(conversations)
          .set({
            aiStatus: 'paused_by_system' as const,
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, existing.conversationId));
      }

      return updated;
    });

    // Notify of assignment
    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:assigned',
      {
        leadId: id,
        assignedUserId: dto.userId,
        assignedUserName: userName,
        lead: result,
      },
    );
    this.realtimeGateway.emitToOrganization(organizationId, 'task:updated', {
      timestamp: new Date().toISOString(),
    });

    if ((dto.userId || null) !== (existing.assignedUserId || null)) {
      let previousAssigneeName: string | null = null;
      if (existing.assignedUserId) {
        const [prev] = await this.databaseService.db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, existing.assignedUserId))
          .limit(1);
        previousAssigneeName = prev?.name || 'Agent';
      }
      try {
        await this.escalationTasks.onLeadReassign({
          organizationId,
          leadId: id,
          conversationId: existing.conversationId,
          newAssigneeId: dto.userId || null,
          previousAssigneeId: existing.assignedUserId,
          newAssigneeName: userName,
          previousAssigneeName,
          leadName: existing.name || result.name,
        });
      } catch (err) {
        this.logger.warn(
          `Failed to sync tasks after lead assign ${id}: ${err}`,
        );
      }
    }

    // If a user was assigned, send them a WhatsApp magic link notification
    if (dto.userId) {
      try {
        const [agent] = await this.databaseService.db
          .select({ profile: users.profile })
          .from(users)
          .where(eq(users.id, dto.userId))
          .limit(1);

        const agentPhone = agent?.profile?.whatsappNumber;

        const [notifier] = await this.databaseService.db
          .select({
            providerInstanceId: whatsappInstances.providerInstanceId,
            provider: whatsappInstances.provider,
            metadata: whatsappInstances.metadata,
          })
          .from(whatsappInstances)
          .where(
            and(
              eq(whatsappInstances.organizationId, organizationId),
              eq(whatsappInstances.isDefaultAgentNotifier, true),
            ),
          )
          .limit(1);

        if (agentPhone && notifier) {
          // findOne already loaded the lead's state (facts + extracted_data).
          const state = existing.leadState;
          const summaryText = agentLeadSummaryText({
            facts: state?.facts as Record<string, unknown> | null,
            extractedData: state?.extractedData as Record<string, unknown> | null,
            customerData: existing.customerData as Record<string, unknown> | null,
            aiMemory: existing.aiMemory as Record<string, unknown> | null,
            record: existing,
            index: await this.leadFieldIndex(organizationId),
          });

          let phoneInfo = '';
          if (existing.phone) {
            const cleanPhone = existing.phone.replace(/[^0-9]/g, '');
            phoneInfo = `\nPhone: +${cleanPhone} (https://wa.me/${cleanPhone})`;
          }

          const frontendUrl = await orgAppUrl(organizationId);
          const magicLink = `${frontendUrl}/f/${id}?agentId=${dto.userId}`;
          const messageText = `🔔 *New Lead Assigned*\n\nLead: ${existing.name || 'Unnamed'}${phoneInfo}${summaryText}\n\nYou have been assigned this lead. Tap below to manage in Leadhood:\n${magicLink}`;

          await this.outboundQueue.add('send-message', {
            isAgentNotification: true,
            providerInstanceId: notifier.providerInstanceId,
            provider: notifier.provider,
            apiKey: notifier.metadata,
            to: agentPhone,
            type: 'text',
            text: messageText,
            organizationId: existing.organizationId,
          });
        }
      } catch (err) {
        this.logger.error(
          `Failed to send assignment notification to agent: ${err}`,
        );
      }
    }

    return result;
  }

  /**
   * Bulk reassign for owner/admin/manager.
   * No hard cap — processes all requested IDs (or all leads from fromAssignedUserId).
   */
  async bulkReassign(
    organizationId: string,
    performedById: string | null,
    leadIds: string[],
    assignedUserId: string | null,
    scope?: RequestScope,
    options?: { fromAssignedUserId?: string | null },
  ): Promise<{
    reassigned: number;
    failed: Array<{ leadId: string; error: string }>;
    totalRequested: number;
  }> {
    let ids = [...new Set((leadIds || []).filter(Boolean))];

    if (options?.fromAssignedUserId) {
      const fromId = options.fromAssignedUserId;
      const rows = await this.databaseService.db
        .select({ id: leads.id })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            fromId === 'unassigned' || fromId === 'null'
              ? isNull(leads.assignedUserId)
              : eq(leads.assignedUserId, fromId),
          ),
        );
      ids = rows.map((r) => r.id);
    }

    if (ids.length === 0) {
      return { reassigned: 0, failed: [], totalRequested: 0 };
    }

    let reassigned = 0;
    const failed: Array<{ leadId: string; error: string }> = [];
    // Sequential to keep assignment notifications / RBAC predictable under load.
    for (const leadId of ids) {
      try {
        await this.assign(
          organizationId,
          performedById,
          leadId,
          { userId: assignedUserId },
          scope,
        );
        reassigned++;
      } catch (err: any) {
        failed.push({ leadId, error: err?.message || 'assign failed' });
      }
    }
    return { reassigned, failed, totalRequested: ids.length };
  }

  /**
   * Add note to lead
   */
  async addNote(
    organizationId: string,
    createdById: string | null,
    id: string,
    dto: AddNoteDto,
    scope?: RequestScope,
  ) {
    await this.findOne(organizationId, id, scope);

    const result = await this.databaseService.db.transaction(async (tx) => {
      const [newNote] = await tx
        .insert(leadNotes)
        .values({
          organizationId,
          leadId: id,
          content: dto.content,
          createdById,
        })
        .returning();

      await tx.insert(leadActivities).values({
        organizationId,
        leadId: id,
        type: 'note_added',
        description: 'A new note was added',
        performedById: createdById,
      });

      return newNote;
    });

    // Phase 3A — note → AI bridge (same path as Action Card)
    try {
      await bridgeAgentNoteToAdminHints(
        this.runtimeStateService,
        id,
        dto.content,
      );
    } catch (err: any) {
      this.logger.warn(
        `Failed to bridge lead note to AI adminHints for ${id}: ${err?.message || err}`,
      );
    }

    let user = null;
    if (createdById) {
      const [fetchedUser] = await this.databaseService.db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, createdById))
        .limit(1);
      user = fetchedUser;
    }

    const enrichedNote = {
      ...result,
      createdByName: user?.name || 'SYSTEM',
    };
    void this.emitLeadContextChanged(organizationId, id, 'lead_note').catch(() => undefined);

    // Emit update event to refresh note lists
    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      { id },
    );

    return enrichedNote;
  }

  /**
   * Log a phone call / imported call recording against a lead.
   * Used by mobile after dial + attach recording so contact profile call count works.
   */
  async logCallActivity(
    organizationId: string,
    performedById: string | null,
    id: string,
    body: {
      summary?: string;
      fileName?: string;
      mediaUrl?: string;
      conversationId?: string;
      calledAt?: string;
      startedAt?: string;
      endedAt?: string;
      durationSeconds?: number;
      callDirection?: string;
      sourceFingerprint?: string;
      phone?: string;
    },
    scope?: RequestScope,
  ) {
    await this.findOne(organizationId, id, scope);

    const fingerprint = (body.sourceFingerprint || '').trim();
    const fileLabelEarly = body.fileName?.trim() || '';
    if (performedById && (fingerprint || fileLabelEarly)) {
      const dupConds = [
        eq(leadActivities.organizationId, organizationId),
        eq(leadActivities.type, 'call'),
        eq(leadActivities.performedById, performedById),
      ];
      const [existing] = await this.databaseService.db
        .select()
        .from(leadActivities)
        .where(
          and(
            ...dupConds,
            fingerprint
              ? sql`${leadActivities.metadata}->>'sourceFingerprint' = ${fingerprint}`
              : sql`${leadActivities.metadata}->>'fileName' = ${fileLabelEarly}`,
          ),
        )
        .orderBy(desc(leadActivities.createdAt))
        .limit(1);
      if (existing) {
        return existing;
      }
    }

    const calledAt = body.calledAt
      ? (parseClientDateTime(body.calledAt) ?? new Date(body.calledAt))
      : new Date();
    const fileLabel = body.fileName?.trim();
    const summary = body.summary?.trim();
    const description = [
      'Phone call',
      fileLabel ? `recording: ${fileLabel}` : null,
      summary ? `— ${summary}` : null,
    ]
      .filter(Boolean)
      .join(' ');

    const started =
      body.startedAt && !Number.isNaN(new Date(body.startedAt).getTime())
        ? (parseClientDateTime(body.startedAt) ?? new Date(body.startedAt))
        : null;
    const endedRaw = body.endedAt || body.calledAt;
    const ended = endedRaw
      ? (parseClientDateTime(endedRaw) ?? new Date(endedRaw))
      : null;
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
    if (durationSeconds != null && durationSeconds > 6 * 60 * 60) {
      durationSeconds = null;
    }

    const [activity] = await this.databaseService.db
      .insert(leadActivities)
      .values({
        organizationId,
        leadId: id,
        type: 'call',
        description,
        metadata: {
          fileName: fileLabel || null,
          mediaUrl: body.mediaUrl || null,
          conversationId: body.conversationId || null,
          calledAt: calledAt.toISOString(),
          summary: summary || null,
          startedAt: started ? started.toISOString() : null,
          endedAt: ended ? ended.toISOString() : null,
          durationSeconds,
          ...(body.callDirection
            ? { callDirection: String(body.callDirection).toLowerCase() }
            : {}),
          ...(body.sourceFingerprint
            ? { sourceFingerprint: body.sourceFingerprint }
            : {}),
        },
        performedById,
      })
      .returning();

    if (performedById) {
      const fingerprint =
        (body.sourceFingerprint || '').trim() ||
        `call-log:${id}:${fileLabel || 'none'}:${calledAt.toISOString()}`;
      try {
        await this.phoneCallEvents.upsert({
          organizationId,
          userId: performedById,
          sourceFingerprint: fingerprint,
          phone: body.phone || null,
          direction: body.callDirection,
          isCrm: true,
          leadId: id,
          conversationId: body.conversationId || null,
          calledAt,
          startedAt: started,
          endedAt: ended,
          durationSeconds,
          fileName: fileLabel || null,
          hasRecording: !!(body.mediaUrl && body.mediaUrl.trim()),
          activityId: activity.id,
        });
      } catch (err: any) {
        this.logger.warn(
          `phone-call-event upsert after call-log failed: ${err?.message || err}`,
        );
      }
    }

    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      { id },
    );
    void this.emitLeadContextChanged(organizationId, id, 'call_log', body.conversationId).catch(
      () => undefined,
    );

    return activity;
  }

  /**
   * Update interested products list
   */
  async updateProducts(
    organizationId: string,
    performedById: string | null,
    id: string,
    dto: UpdateProductsDto,
    scope?: RequestScope,
  ) {
    await this.findOne(organizationId, id, scope);

    const result = await this.databaseService.db.transaction(async (tx) => {
      // Clear existing
      await tx.delete(leadProducts).where(eq(leadProducts.leadId, id));

      // Insert new
      if (dto.products.length > 0) {
        await tx.insert(leadProducts).values(
          dto.products.map((item) => ({
            organizationId,
            leadId: id,
            productId: item.productId,
            quantity: item.quantity,
          })),
        );
      }

      await tx.insert(leadActivities).values({
        organizationId,
        leadId: id,
        type: 'product_interest_updated',
        description: 'Interested products list updated',
        performedById,
      });

      return { success: true };
    });

    // Notify updates
    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      { id },
    );

    return result;
  }

  /**
   * Soft-delete lead
   */
  async remove(
    organizationId: string,
    performedById: string | null,
    id: string,
    scope?: RequestScope,
  ) {
    await this.findOne(organizationId, id, scope);

    const result = await this.databaseService.db.transaction(async (tx) => {
      const [deleted] = await tx
        .update(leads)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(and(eq(leads.organizationId, organizationId), eq(leads.id, id)))
        .returning();

      if (deleted && deleted.conversationId) {
        await tx
          .update(conversations)
          .set({
            deletedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(conversations.id, deleted.conversationId),
              eq(conversations.organizationId, organizationId),
            ),
          );
      }

      await tx
        .update(tasks)
        .set({
          deletedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(tasks.leadId, id),
            eq(tasks.organizationId, organizationId),
            isNull(tasks.deletedAt),
          ),
        );

      await tx.insert(leadActivities).values({
        organizationId,
        leadId: id,
        type: 'lead_deleted',
        description: 'Lead was deleted',
        performedById,
      });

      return deleted;
    });

    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      { id, deleted: true },
    );

    this.realtimeGateway.emitToOrganization(organizationId, 'task:updated', {
      timestamp: new Date().toISOString(),
    });

    if (result && result.conversationId) {
      try {
        await this.inboxService.cancelReminders(result.conversationId);
      } catch (err) {
        this.logger.warn(`Failed to cancel reminders on lead deletion: ${err}`);
      }
      this.realtimeGateway.emitToOrganization(
        organizationId,
        'conversation_deleted',
        { conversationId: result.conversationId },
      );
    }

    return { id: result.id, success: true };
  }

  /**
   * Block a contact. Soft-deletes the lead and its conversation (so it leaves
   * the inbox, like a delete) AND marks the conversation as blocked so any
   * future inbound message from this customer is dropped by the resolver
   * (no conversation revive, no new lead, no AI reply).
   */
  async blockContact(
    organizationId: string,
    performedById: string | null,
    id: string,
    scope?: RequestScope,
  ) {
    const lead = await this.findOne(organizationId, id, scope);

    const result = await this.databaseService.db.transaction(async (tx) => {
      let customerPhone = lead.phone || '';
      if (lead.conversationId) {
        const [conv] = await tx
          .select({
            id: conversations.id,
            customerPhone: conversations.customerPhone,
          })
          .from(conversations)
          .where(eq(conversations.id, lead.conversationId))
          .limit(1);
        if (conv) {
          customerPhone = conv.customerPhone || customerPhone;
          await applyContactBlock(tx, {
            organizationId,
            conversationId: conv.id,
            customerPhone,
            performedById,
            extraLeadId: id,
          });
        }
      } else {
        await tx
          .update(leads)
          .set({
            isOpen: false,
            deletedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(and(eq(leads.organizationId, organizationId), eq(leads.id, id)));
      }

      await tx.insert(leadActivities).values({
        organizationId,
        leadId: id,
        type: 'lead_blocked',
        description: `Contact blocked${lead.phone ? ` (${lead.phone})` : ''}. Future messages will be ignored.`,
        performedById,
      });

      return { id, conversationId: lead.conversationId as string | null };
    });

    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      { id, deleted: true },
    );

    this.realtimeGateway.emitToOrganization(organizationId, 'task:updated', {
      timestamp: new Date().toISOString(),
    });

    if (result?.conversationId) {
      try {
        await this.inboxService.cancelReminders(result.conversationId);
      } catch (err) {
        this.logger.warn(`Failed to cancel reminders on contact block: ${err}`);
      }
      this.realtimeGateway.emitToOrganization(
        organizationId,
        'conversation_deleted',
        { conversationId: result.conversationId },
      );
    }

    return { id, success: true, blocked: true, phone: lead.phone ?? null };
  }

  /**
   * Update AI status explicitly
   */
  async updateAiStatus(
    organizationId: string,
    performedById: string | null,
    id: string,
    dto: UpdateAiStatusDto,
    scope?: RequestScope,
  ) {
    const existing = await this.findOne(organizationId, id, scope);

    if (!existing.conversationId) {
      throw new NotFoundException('No active conversation linked to this lead');
    }

    // Map frontend 'paused' shorthand to actual DB value 'paused_by_human'
    const resolvedAiStatus: 'active' | 'paused_by_system' | 'paused_by_human' =
      dto.aiStatus === 'paused' ? 'paused_by_human' : dto.aiStatus;

    if (resolvedAiStatus === 'active' && this.aiStopLabels) {
      const [chat] = await this.databaseService.db
        .select({ labels: conversations.labels })
        .from(conversations)
        .where(eq(conversations.id, existing.conversationId))
        .limit(1);
      const stopLabel = await this.aiStopLabels.stoppedBy(organizationId, chat?.labels);
      if (stopLabel)
        throw new BadRequestException(
          `AI is off for this chat because of the label "${stopLabel}". Remove the label to turn the AI back on.`,
        );
    }

    const pauseReason =
      resolvedAiStatus === 'active'
        ? null
        : performedById
          ? 'Manually paused by user'
          : resolvedAiStatus === 'paused_by_system'
            ? 'Paused by system'
            : 'Paused';

    await this.databaseService.db
      .update(conversations)
      .set({
        aiStatus: resolvedAiStatus,
        aiPausedAt: resolvedAiStatus !== 'active' ? new Date() : null,
        aiPausedBy: resolvedAiStatus !== 'active' ? performedById : null,
        aiPauseReason: pauseReason,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, existing.conversationId));

    await this.databaseService.db.insert(leadActivities).values({
      organizationId,
      leadId: id,
      type: 'ai_status_change',
      description: `AI was ${dto.aiStatus === 'active' ? 'resumed' : 'paused'}`,
      metadata: { aiStatus: dto.aiStatus },
      performedById,
    });

    this.realtimeGateway.emitToOrganization(
      organizationId,
      'lead:lead:updated',
      { id, aiStatus: dto.aiStatus },
    );

    return { success: true, aiStatus: dto.aiStatus };
  }

  /**
   * Fetch a lead publicly by ID (for Headless CRM magic links)
   */
  async getPublicLead(id: string) {
    const [lead] = await this.databaseService.db
      .select()
      .from(leads)
      .where(eq(leads.id, id))
      .limit(1);

    if (!lead) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }

    // Fetch corresponding leadState
    const [leadState] = await this.databaseService.db
      .select()
      .from(leadStates)
      .where(eq(leadStates.leadId, lead.id))
      .limit(1);

    // We also might want to return the organization's lead stages for the dropdown
    const stages = await this.databaseService.db
      .select()
      .from(leadStages)
      .where(eq(leadStages.organizationId, lead.organizationId))
      .orderBy(leadStages.order);

    // And conversation info
    let conversation = null;
    let channel = 'Unknown';

    if (lead.conversationId) {
      const [conv] = await this.databaseService.db
        .select()
        .from(conversations)
        .where(eq(conversations.id, lead.conversationId))
        .limit(1);
      conversation = conv;

      // Attempt to determine channel

      // A simple heuristic if there's only one connected channel, or based on phone length.
      // Ideally we would trace providerInstanceId from the latest message.
      if (conv?.customerPhone) {
        if (conv.customerPhone.length > 14) channel = 'Instagram';
        else if (
          conv.customerPhone.length >= 10 &&
          conv.customerPhone.length <= 14
        )
          channel = 'WhatsApp';
        else channel = 'Instagram / Web';
      }
    }

    // And agents for re-assignment
    const agents = await this.databaseService.db
      .select({
        id: users.id,
        name: users.name,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(eq(organizationMemberships.organizationId, lead.organizationId));

    return {
      success: true,
      lead: {
        ...lead,
        leadState: leadState || null,
      },
      stages,
      conversation,
      channel,
      agents,
    };
  }

  /**
   * Process Agent Feedback from the Headless CRM UI
   */
  async processAgentFeedback(id: string, dto: AgentFeedbackDto) {
    // Note: This is a public endpoint, but the magic link contains the lead UUID
    // which acts as a secure token. We also receive the agentId for tracing.

    const existing = await this.databaseService.db
      .select({
        id: leads.id,
        organizationId: leads.organizationId,
        conversationId: leads.conversationId,
        stageId: leads.stageId,
        name: leads.name,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(eq(leads.id, id))
      .limit(1)
      .then((res) => res[0]);

    if (!existing) {
      throw new NotFoundException(`Lead with ID ${id} not found`);
    }

    const orgId = existing.organizationId;
    const conversationId = existing.conversationId;

    await this.databaseService.db.transaction(async (tx) => {
      // 1. Update Lead Stage
      if (dto.stageId && dto.stageId !== existing.stageId) {
        await tx
          .update(leads)
          .set({ stageId: dto.stageId, updatedAt: new Date() })
          .where(eq(leads.id, id));

        await tx.insert(leadActivities).values({
          organizationId: orgId,
          leadId: id,
          type: 'stage_change',
          description: `Stage updated to ${dto.stageId} via Agent Feedback`,
          metadata: { fromStageId: existing.stageId, toStageId: dto.stageId },
          performedById: dto.agentId || null,
        });
      }

      // 2. Re-assign if requested
      if (dto.reassignToUserId) {
        await writeSyncedAssignees(tx, {
          leadId: id,
          conversationId,
          assignee: dto.reassignToUserId,
          syncOpenTasks: false,
        });

        await tx.insert(leadActivities).values({
          organizationId: orgId,
          leadId: id,
          type: 'assignment',
          description: `Lead re-assigned via Agent Feedback`,
          metadata: { assignedUserId: dto.reassignToUserId },
          performedById: dto.agentId || null,
        });
      }

      // 3. Add AI Context note for humans (state fix via StateCorrection after txn)
      if (dto.aiContext?.trim()) {
        await tx.insert(leadNotes).values({
          organizationId: orgId,
          leadId: id,
          content: `Agent Context provided for AI: ${dto.aiContext}`,
          createdById: dto.agentId || null,
        });
      }
    });

    if (dto.stageId && dto.stageId !== existing.stageId)
      void this.domainEvents?.leadStageChanged({ organizationId: orgId, leadId: id, fromStageId: existing.stageId, toStageId: dto.stageId, source: 'agent_feedback', userId: dto.agentId || null });
    // Agent feedback moved the stage without picking an owner → stage_changed rules decide.
    if (dto.stageId && dto.stageId !== existing.stageId && !dto.reassignToUserId) {
      void this.leadRouting?.onStageChanged(orgId, id);
    }

    if (
      dto.reassignToUserId &&
      dto.reassignToUserId !== existing.assignedUserId
    ) {
      let newAssigneeName = 'Agent';
      let previousAssigneeName: string | null = null;
      const nameIds = [
        dto.reassignToUserId,
        ...(existing.assignedUserId ? [existing.assignedUserId] : []),
      ];
      const nameRows = await this.databaseService.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, nameIds));
      const byId = new Map(nameRows.map((r) => [r.id, r.name || 'Agent']));
      newAssigneeName = byId.get(dto.reassignToUserId) || 'Agent';
      if (existing.assignedUserId) {
        previousAssigneeName = byId.get(existing.assignedUserId) || 'Agent';
      }
      try {
        await this.escalationTasks.onLeadReassign({
          organizationId: orgId,
          leadId: id,
          conversationId,
          newAssigneeId: dto.reassignToUserId,
          previousAssigneeId: existing.assignedUserId,
          newAssigneeName,
          previousAssigneeName,
          leadName: existing.name,
        });
      } catch (err) {
        this.logger.warn(
          `Failed to sync tasks after agent-feedback reassign ${id}: ${err}`,
        );
      }
    }

    if (dto.aiContext?.trim() && !dto.resumeAi) {
      await this.agentGuidance.applyInstruction({
        organizationId: orgId,
        leadId: id,
        instruction: dto.aiContext.trim(),
        performedById: dto.agentId || null,
      });
    }

    if (dto.resumeAi && conversationId) {
      await this.inboxService.resumeAi(
        orgId,
        dto.agentId || 'system',
        conversationId,
        { hint: dto.aiContext?.trim() },
      );
    } else {
      this.realtimeGateway.emitToOrganization(orgId, 'lead:lead:updated', {
        id,
      });
      if (conversationId) {
        this.realtimeGateway.emitToOrganization(orgId, 'conversation_updated', {
          id: conversationId,
        });
      }
    }

    // 5. Dispatch success WhatsApp message to agent
    if (dto.agentId) {
      try {
        const [agent] = await this.databaseService.db
          .select({ profile: users.profile })
          .from(users)
          .where(eq(users.id, dto.agentId))
          .limit(1);

        const agentPhone = agent?.profile?.whatsappNumber;

        const [notifier] = await this.databaseService.db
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

        if (agentPhone && notifier) {
          await this.outboundQueue.add('send-message', {
            isAgentNotification: true,
            providerInstanceId: notifier.providerInstanceId,
            provider: notifier.provider,
            apiKey: notifier.metadata,
            to: agentPhone,
            type: 'text',
            text: `✅ *Success!*\nLead "${existing.name}" has been updated.\nAI Resumed: ${dto.resumeAi ? 'Yes' : 'No'}`,
            organizationId: orgId,
          });
        }

        // If reassigned to a different agent, notify the new agent
        if (
          dto.reassignToUserId &&
          dto.reassignToUserId !== dto.agentId &&
          notifier
        ) {
          const [newAgent] = await this.databaseService.db
            .select({ profile: users.profile })
            .from(users)
            .where(eq(users.id, dto.reassignToUserId))
            .limit(1);

          const newAgentPhone = newAgent?.profile?.whatsappNumber;
          if (newAgentPhone) {
            const frontendUrl = await orgAppUrl(orgId);
            const magicLink = `${frontendUrl}/f/${id}?agentId=${dto.reassignToUserId}`;

            await this.outboundQueue.add('send-message', {
              isAgentNotification: true,
              providerInstanceId: notifier.providerInstanceId,
              provider: notifier.provider,
              apiKey: notifier.metadata,
              to: newAgentPhone,
              type: 'text',
              text: `🔔 *New Lead Assigned*\n\nLead: ${existing.name || 'Unnamed'}\n\nYou have been assigned this lead. Tap below to manage in Leadhood:\n${magicLink}`,
              organizationId: orgId,
            });
          }
        }
      } catch (err) {
        this.logger.error(
          `Failed to send success confirmation to agent: ${err}`,
        );
      }
    }

    return { success: true };
  }

  async updateNurtureFields(
    organizationId: string,
    performedById: string,
    leadId: string,
    data: {
      segmentId?: string | null;
      intentIds?: string[];
      engagementStatusId?: string | null;
      nurtureDeliveryState?: string;
      /** Owner/admin: keep the type but let the AI change it again. */
      unlockSegment?: boolean;
      /** Keep the current type and drop the AI disagreement. */
      dismissConflict?: boolean;
      /** Not this type: clear it and remember the rejected guess for 30 days. */
      rejectSegment?: boolean;
    },
    scope?: RequestScope,
  ) {
    const existing = await this.findOne(organizationId, leadId, scope);
    const now = new Date();
    const nowIso = now.toISOString();
    const existingAny = existing as any;
    const meta: LeadNurtureMeta =
      existingAny.nurtureMeta && typeof existingAny.nurtureMeta === 'object' ? existingAny.nurtureMeta : {};
    const segMeta: Record<string, unknown> = { ...(meta.segment ?? {}) };
    const prevSource = (existingAny.segmentSource ?? null) as string | null;
    const prevSlug = (existingAny.segment?.slug ?? null) as string | null;
    const prevLabel = (existingAny.segment?.label ?? null) as string | null;
    const prevConfidence = typeof segMeta.confidence === 'number' ? segMeta.confidence : null;
    // A real person (web / app / MCP actor) — an API caller without a user keeps the AI source.
    const byPerson = !!performedById;
    let metaTouched = false;

    const updateData: any = {
      updatedAt: now,
    };

    if (data.unlockSegment) {
      const role = String(scope?.role ?? '');
      if (scope && !['owner', 'admin', 'super_admin'].includes(role)) {
        throw new ForbiddenException('Only an owner or admin can let the AI re-type a lead');
      }
      // The type becomes an AI guess again: no staff confidence (1) to beat, "Likely" so the next
      // run replaces it at +0.05, and the classifier re-reads the lead now (staff_edit).
      updateData.segmentSource = existing.segmentId ? 'ai' : null;
      updateData.segmentClassificationStatus = existing.segmentId ? 'provisional' : null;
      delete segMeta.humanSetAt;
      delete segMeta.humanSetBy;
      delete segMeta.confidence;
      delete segMeta.evidence;
      delete segMeta.evidenceFound;
      delete segMeta.phoneMismatchAt;
      metaTouched = true;
    }
    if (data.dismissConflict) {
      delete segMeta.conflict;
      metaTouched = true;
    }

    const rejecting = data.rejectSegment === true;
    const segmentIdProvided = rejecting || data.segmentId !== undefined;
    const requestedSegmentId = rejecting ? null : (data.segmentId ?? null);

    if (segmentIdProvided) {
      updateData.segmentId = requestedSegmentId;
      // A human explicitly setting/confirming/correcting the segment here — via the real review
      // UI or any other caller of this endpoint — resolves any pending confidence-gate review flag
      // (see orchestration-v2/resolve-segment-classification-action.util.ts), whether or not the
      // segmentId itself actually changed (re-confirming the same guess should clear it too).
      updateData.segmentClassificationStatus = null;
      delete segMeta.candidate;
      delete segMeta.conflict;
      if (rejecting) {
        updateData.segmentSource = null;
        if (prevSlug) segMeta.rejected = pushRejected(segMeta.rejected as any, prevSlug, now);
        delete segMeta.humanSetAt;
        delete segMeta.humanSetBy;
      } else if (byPerson) {
        // The type is now a staff decision: locked for the AI until unlockSegment.
        updateData.segmentSource = requestedSegmentId ? 'human' : null;
        if (requestedSegmentId) {
          Object.assign(segMeta, {
            confidence: 1,
            evidence: null,
            evidenceFound: true,
            humanSetAt: nowIso,
            humanSetBy: performedById,
            previousSegmentId: null,
          });
        } else {
          delete segMeta.humanSetAt;
          delete segMeta.humanSetBy;
        }
      }
      metaTouched = true;
    }
    if (data.intentIds !== undefined) {
      updateData.intentIds = data.intentIds;
    }
    if (data.engagementStatusId !== undefined) {
      updateData.engagementStatusId = data.engagementStatusId;
    }
    if (data.nurtureDeliveryState !== undefined) {
      updateData.nurtureDeliveryState = data.nurtureDeliveryState;
    }

    const prevSegmentId = existing.segmentId
      ? String(existing.segmentId)
      : null;
    const nextSegmentId = segmentIdProvided
      ? requestedSegmentId
        ? String(requestedSegmentId)
        : null
      : prevSegmentId;
    const segmentChanged = segmentIdProvided && prevSegmentId !== nextSegmentId;

    let nextSegmentLabel: string | null = null;
    let nextSegmentSlug: string | null = null;
    if (segmentChanged && nextSegmentId) {
      const [seg] = await this.databaseService.db
        .select({
          label: nurtureSegments.label,
          slug: nurtureSegments.slug,
          classificationCriteria: nurtureSegments.classificationCriteria,
        })
        .from(nurtureSegments)
        .where(
          and(
            eq(nurtureSegments.id, nextSegmentId),
            eq(nurtureSegments.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!seg) {
        throw new BadRequestException('Segment not found in this organization');
      }
      if (!isSegmentAllowedForPhone(existing.phone, seg.classificationCriteria?.phoneRule)) {
        throw new BadRequestException(
          `"${seg.label}" cannot be set for ${existing.phone}: this type is defined by phone country code and the number does not match it (e.g. a +91 number is always Indian).`,
        );
      }
      nextSegmentLabel = seg.label;
      nextSegmentSlug = seg.slug;
    }

    // The AI had a position (a type it set, or a candidate) and a person decided otherwise.
    const correction =
      byPerson &&
      (segmentChanged || (rejecting && !!prevSegmentId)) &&
      prevSource !== 'human' &&
      (!!prevSegmentId || !!meta.segment?.candidate);
    if (correction && prevSlug) {
      segMeta.aiGuessBeforeHuman = { slug: prevSlug, confidence: prevConfidence ?? 0 };
      metaTouched = true;
    }
    if (metaTouched) updateData.nurtureMeta = { ...meta, segment: segMeta } as LeadNurtureMeta;

    await this.databaseService.db
      .update(leads)
      .set(updateData)
      .where(
        and(eq(leads.id, leadId), eq(leads.organizationId, organizationId)),
      );

    // Inbox "Lead type" maps to nurture segment — Team Pulse counts lead_type_change.
    if (segmentChanged) {
      const prevType = String(
        (existing as any).segment?.label ||
          (existing.customerData as any)?.leadType ||
          (existing.aiMemory as any)?.lead_type ||
          '',
      ).trim();
      const toLabel = nextSegmentId
        ? String(nextSegmentLabel || 'Unknown').trim()
        : 'None';
      try {
        await this.databaseService.db.insert(leadActivities).values({
          organizationId,
          leadId,
          type: 'lead_type_change',
          description: prevType
            ? `Lead type changed from ${prevType} to ${toLabel}`
            : `Lead type set to ${toLabel}`,
          performedById,
          metadata: {
            fromType: prevType || null,
            toType: nextSegmentId ? toLabel : null,
            fromSegmentId: prevSegmentId,
            toSegmentId: nextSegmentId,
            // A person (web / app / MCP actor) or the AI classifier / auto label path.
            source: byPerson ? 'user' : 'ai_classifier',
          },
        });
      } catch (err) {
        this.logger.warn(
          `Failed to log lead_type_change for lead ${leadId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    // Vendor / Supplier type set by a person: put the lead on the vendor list (no AI reply needed).
    if (segmentChanged && nextSegmentId && this.events && (await isVendorSegment(this.databaseService, organizationId, nextSegmentId))) {
      const evt: VendorDetectedEvent = { organizationId, leadId, via: 'customer_type' };
      this.events.emit(VENDOR_DETECTED_EVENT, evt);
    }

    // Correction log: the classifier shows the newest corrections to the model, the replay scores them.
    if (correction) {
      try {
        const recent = existing.conversationId
          ? await this.databaseService.db
              .select({ content: messages.content })
              .from(messages)
              .where(
                and(
                  eq(messages.conversationId, existing.conversationId),
                  eq(messages.senderType, 'customer'),
                  isNull(messages.deletedAt),
                ),
              )
              .orderBy(desc(messages.createdAt))
              .limit(CORRECTION_MESSAGE_WINDOW)
          : [];
        await recordAiMistake(
          this.databaseService.db,
          buildSegmentCorrection({
            organizationId,
            leadId,
            conversationId: existing.conversationId ?? null,
            prevSlug: prevSlug ?? meta.segment?.candidate?.slug ?? null,
            prevLabel,
            nextSlug: nextSegmentSlug,
            nextLabel: nextSegmentLabel,
            nextSegmentId,
            aiConfidence: prevConfidence,
            aiEvidence: (meta.segment?.evidence as string | null) ?? null,
            provider: meta.segment?.provider ?? null,
            model: meta.segment?.model ?? null,
            customerMessages: recent.map((m) => String(m.content ?? '')).reverse(),
            now,
          }),
        );
      } catch (err) {
        this.logger.warn(
          `Segment correction not logged for lead ${leadId}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    // Staff edited intents / status (not the type), or let the AI re-type: the classifier re-reads
    // the lead soon.
    if (
      (!segmentIdProvided && (data.intentIds !== undefined || data.engagementStatusId !== undefined)) ||
      data.unlockSegment
    ) {
      void this.emitLeadContextChanged(organizationId, leadId, 'staff_edit', existing.conversationId).catch(
        () => undefined,
      );
    }

    return this.findOne(organizationId, leadId, scope);
  }

  /**
   * An agent sets / clears lead fields (Lead Fields keys; old names are accepted and mapped). Lead
   * column fields (name, phone, email, company) go through `update` (phone merge, name sync, …);
   * every other field is saved in lead_states.facts under the org key and marked agent-confirmed,
   * so the AI never overwrites it. Empty value = remove the field (and its confirmation).
   */
  async updateLeadFields(
    organizationId: string,
    performedById: string,
    leadId: string,
    values: Record<string, unknown>,
    scope?: RequestScope,
  ) {
    await this.getLeadCore(organizationId, leadId, scope);
    const { columns, set, clear } = await this.partitionLeadFields(organizationId, values);
    if (!Object.keys(columns).length && !Object.keys(set).length && !clear.length)
      throw new BadRequestException('No lead fields provided');
    if (Object.keys(set).length || clear.length)
      await this.saveLeadFieldFacts(leadId, set, clear, performedById);

    if (Object.keys(columns).length) {
      await this.update(organizationId, performedById, leadId, columns as UpdateLeadDto, scope);
    }

    await this.databaseService.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'lead_updated',
      description: `Lead fields updated by agent: ${[...Object.keys(columns), ...Object.keys(set), ...clear].join(', ')}`,
      metadata: { source: 'lead_fields_edit', set, clear, columns },
      performedById,
    });
    // Staff-confirmed facts change what the customer type classifier can read — re-check soon.
    void this.emitLeadContextChanged(organizationId, leadId, 'facts').catch(() => undefined);
    // A criterion an agent just filled may now let the lead move on (same as after update_lead_info).
    void this.stageProgression
      ?.reevaluateAfterLeadInfoChanged(organizationId, leadId)
      .catch((err: any) =>
        this.logger.warn(`Stage re-check after field edit failed for ${leadId}: ${err?.message || err}`),
      );

    return this.findOne(organizationId, leadId, scope);
  }

  /**
   * R7: the agent picks one side of a "Form says X, chat says Y" conflict. The pick is saved like
   * any agent edit (locked against the AI) and the conflict is cleared. `dismiss` keeps the stored
   * value as it is and only clears the conflict.
   */
  async resolveFieldConflict(
    organizationId: string,
    performedById: string,
    leadId: string,
    key: string,
    pick: 'kept' | 'proposed' | 'dismiss',
    scope?: RequestScope,
  ) {
    await this.getLeadCore(organizationId, leadId, scope);
    const [state] = await this.databaseService.db
      .select({ facts: leadStates.facts })
      .from(leadStates)
      .where(eq(leadStates.leadId, leadId))
      .limit(1);
    const conflict = getFieldConflicts(state?.facts as Record<string, unknown>).find((c) => c.key === key);
    if (!conflict) throw new NotFoundException(`No open conflict for "${key}" on this lead`);
    if (pick !== 'dismiss') {
      const value = pick === 'kept' ? conflict.kept.value : conflict.proposed.value;
      await this.updateLeadFields(organizationId, performedById, leadId, { [key]: value }, scope);
    }
    await this.databaseService.db
      .update(leadStates)
      .set({
        facts: sql`coalesce(${leadStates.facts}, '{}'::jsonb) #- ${`{${FIELD_CONFLICTS_KEY},${key}}`}::text[]`,
        updatedAt: new Date(),
      })
      .where(eq(leadStates.leadId, leadId));
    await this.databaseService.db.insert(leadActivities).values({
      organizationId,
      leadId,
      type: 'lead_updated',
      description: `Field conflict on ${key} settled by agent: ${pick === 'dismiss' ? 'dismissed' : pick === 'kept' ? `kept ${conflict.kept.source} value` : `used ${conflict.proposed.source} value`}`,
      metadata: { source: 'field_conflict', key, pick, conflict },
      performedById,
    });
    return this.findOne(organizationId, leadId, scope);
  }

  /** Splits Lead Fields values into lead columns, facts to set and facts to clear (org keys). */
  private async partitionLeadFields(
    organizationId: string,
    values: Record<string, unknown>,
  ): Promise<{
    columns: Partial<Record<'name' | 'phone' | 'email' | 'company', string | null>>;
    set: Record<string, unknown>;
    clear: string[];
  }> {
    const index = (await this.leadFieldIndex(organizationId)) ?? DEFAULT_LEAD_FIELD_INDEX;
    const columns: Partial<Record<'name' | 'phone' | 'email' | 'company', string | null>> = {};
    const set: Record<string, unknown> = {};
    const clear: string[] = [];
    const unknown: string[] = [];
    for (const [rawKey, raw] of Object.entries(values || {})) {
      const field = index.field(rawKey);
      if (!field || isLeadSignalKey(rawKey)) {
        unknown.push(rawKey);
        continue;
      }
      const empty =
        raw === null ||
        raw === undefined ||
        (typeof raw === 'string' && !raw.trim()) ||
        (Array.isArray(raw) && !raw.length);
      const value = typeof raw === 'string' ? raw.trim() : raw;
      if (field.storage !== 'facts') {
        // A lead always keeps a name and a phone; only email / company can be cleared.
        if (empty && (field.storage === 'name' || field.storage === 'phone')) continue;
        columns[field.storage] = empty ? null : String(value);
      }
      else if (empty) clear.push(field.key);
      else set[field.key] = value;
    }
    if (unknown.length)
      throw new BadRequestException(`Not in Lead Fields: ${unknown.join(', ')}`);
    return { columns, set, clear };
  }

  /**
   * Agent-entered facts: merged into lead_states.facts in SQL (the AI writes with `||` too) and
   * marked agent-confirmed so the AI never overwrites them; cleared keys lose the mark.
   */
  private async saveLeadFieldFacts(
    leadId: string,
    set: Record<string, unknown>,
    clear: string[],
    performedById: string | null,
  ): Promise<void> {
    const [state] = await this.databaseService.db
      .select({ facts: leadStates.facts })
      .from(leadStates)
      .where(eq(leadStates.leadId, leadId))
      .limit(1);
    const confirmed = getHumanConfirmedFacts(state?.facts as Record<string, unknown>);
    for (const k of Object.keys(set)) confirmed.add(k);
    for (const k of clear) confirmed.delete(k);
    const patch = {
      ...set,
      [HUMAN_CONFIRMED_FACTS_KEY]: [...confirmed],
      ...(performedById ? { human_confirmed_by: performedById } : {}),
      human_confirmed_at: new Date().toISOString(),
    };
    let next = sql`coalesce(${leadStates.facts}, '{}'::jsonb)`;
    for (const k of clear) next = sql`${next} - ${k}::text`;
    next = sql`${next} || ${JSON.stringify(patch)}::jsonb`;
    // A person set or cleared the field: an open form/chat conflict on it is settled (R7).
    for (const k of [...Object.keys(set), ...clear])
      next = sql`${next} #- ${`{${FIELD_CONFLICTS_KEY},${k}}`}::text[]`;
    await this.databaseService.db
      .insert(leadStates)
      .values({ leadId, facts: patch })
      .onConflictDoUpdate({
        target: leadStates.leadId,
        set: { facts: next, updatedAt: new Date() },
      });
  }

  /** Old "AI facts" correction (web lead page, MCP update_lead_ai_facts) — now saves Lead Fields. */
  async updateAiFacts(
    organizationId: string,
    performedById: string,
    leadId: string,
    dto: UpdateAiFactsDto,
    scope?: RequestScope,
  ) {
    const values: Record<string, unknown> = {};
    for (const key of [
      'contact_name',
      'budget',
      'location',
      'timeline',
      'property_type',
      'quantity_sqft',
    ] as const) {
      if (dto[key] !== undefined) values[key] = dto[key];
    }
    if (Object.keys(values).length === 0) {
      throw new BadRequestException('No AI facts provided to update');
    }
    return this.updateLeadFields(organizationId, performedById, leadId, values, scope);
  }

  private providerResumeJobKey(organizationId: string): string {
    return `ai-provider-waiting:resume-job:${organizationId}`;
  }

  private async getProviderResumeJob(
    organizationId: string,
  ): Promise<AiProviderResumeJob | null> {
    const raw = await this.redis.get(this.providerResumeJobKey(organizationId));
    if (!raw) return null;
    try {
      const job = JSON.parse(raw) as AiProviderResumeJob;
      if (job.status !== 'running' && job.finishedAt) {
        const finishedAt = new Date(job.finishedAt).getTime();
        // Keep completed/failed status briefly so refresh still shows the result.
        if (
          Number.isFinite(finishedAt) &&
          Date.now() - finishedAt > 2 * 60 * 1000
        ) {
          return null;
        }
      }
      return job;
    } catch {
      return null;
    }
  }

  private async saveProviderResumeJob(job: AiProviderResumeJob): Promise<void> {
    await this.redis.set(
      this.providerResumeJobKey(job.organizationId),
      JSON.stringify(job),
      LeadsService.PROVIDER_RESUME_JOB_TTL_SEC,
    );
  }

  private isProviderResumeJobActive(job: AiProviderResumeJob | null): boolean {
    if (!job || job.status !== 'running') return false;
    const updatedAt = new Date(job.updatedAt).getTime();
    if (!Number.isFinite(updatedAt)) return false;
    return Date.now() - updatedAt < LeadsService.PROVIDER_RESUME_STALE_MS;
  }

  /**
   * Drop Extract Only / disabled-channel leads — those belong to human agents,
   * not the AI provider-wait resume queue.
   */
  private async keepActiveAiChannelLeads<
    T extends { conversationId: string | null },
  >(items: T[]): Promise<T[]> {
    const conversationIds = [
      ...new Set(
        items
          .map((item) => item.conversationId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    if (conversationIds.length === 0) return [];

    const lastMessages = await this.databaseService.db.execute(sql`
      SELECT DISTINCT ON (conversation_id) conversation_id, metadata
      FROM messages
      WHERE conversation_id IN (${sql.join(
        conversationIds.map((id) => sql`${id}`),
        sql`, `,
      )})
        AND deleted_at IS NULL
      ORDER BY conversation_id, created_at DESC
    `);

    const pidByConversation = new Map<string, string | undefined>();
    for (const msg of lastMessages as any[]) {
      pidByConversation.set(
        msg.conversation_id,
        msg.metadata?.providerInstanceId,
      );
    }

    const uniquePids = [
      ...new Set(
        [...pidByConversation.values()].filter(
          (pid): pid is string => Boolean(pid),
        ),
      ),
    ];
    const modeByPid = new Map<string, 'active' | 'passive' | 'disabled'>();
    await Promise.all(
      uniquePids.map(async (pid) => {
        modeByPid.set(
          pid,
          await resolveInstanceAiMode(this.databaseService, pid),
        );
      }),
    );

    return items.filter((item) => {
      if (!item.conversationId) return false;
      const pid = pidByConversation.get(item.conversationId);
      const mode = pid ? modeByPid.get(pid) || 'active' : 'active';
      return mode === 'active';
    });
  }

  /**
   * Leads paused because the AI provider/quota was unavailable.
   * Shown on the pipeline as "waiting" — not agent escalations.
   */
  async listAiProviderWaiting(
    organizationId: string,
    scope?: RequestScope,
    limit = 50,
  ) {
    const capped = Math.min(200, Math.max(1, limit));
    const conditions = [
      eq(conversations.organizationId, organizationId),
      eq(conversations.aiStatus, 'paused_by_system' as const),
      isNull(conversations.deletedAt),
      or(
        eq(conversations.escalationCategory, 'api_failure'),
        ilike(conversations.aiPauseReason, 'AI provider unavailable%'),
      ),
    ];
    const teamScope = await resolveTeamDataScope(
      this.databaseService.db,
      organizationId,
      scope,
    );
    const teamCond = assignedUserCondition(leads.assignedUserId, teamScope);
    if (teamCond) conditions.push(teamCond);

    const whereClause = and(...conditions);

    const rows = await this.databaseService.db
      .select({
        leadId: leads.id,
        leadName: leads.name,
        conversationId: conversations.id,
        phone: leads.phone,
        stage: leadStages.name,
        assignedUserId: leads.assignedUserId,
        assignedUserName: users.name,
        aiPausedAt: conversations.aiPausedAt,
        aiPauseReason: conversations.aiPauseReason,
        escalationCategory: conversations.escalationCategory,
      })
      .from(conversations)
      .innerJoin(
        leads,
        and(
          eq(leads.conversationId, conversations.id),
          eq(leads.organizationId, organizationId),
          eq(leads.isOpen, true),
          isNull(leads.deletedAt),
        ),
      )
      .leftJoin(users, eq(users.id, leads.assignedUserId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .where(whereClause)
      .orderBy(desc(conversations.aiPausedAt))
      .limit(capped);

    const waiting = rows.filter((r) =>
      isAiProviderWaitingPause({
        escalationCategory: r.escalationCategory,
        aiPauseReason: r.aiPauseReason,
      }),
    );

    const resumable = await this.keepActiveAiChannelLeads(waiting);
    const count = resumable.length;
    let resumeJob: AiProviderResumeJob | null = null;
    try {
      resumeJob = await this.getProviderResumeJob(organizationId);
    } catch (err: any) {
      this.logger.warn(
        `Failed to read provider resume job for ${organizationId}: ${err?.message || err}`,
      );
    }

    return {
      count,
      message:
        count > 0
          ? `AI provider unavailable — ${count} lead${count === 1 ? '' : 's'} waiting. Resume after you recharge quota / provider recovers.`
          : 'No leads waiting on AI provider.',
      items: resumable.map((r) => ({
        id: r.leadId,
        name: r.leadName,
        conversationId: r.conversationId,
        phone: r.phone,
        stage: r.stage,
        assignedUserId: r.assignedUserId,
        assignedUserName: r.assignedUserName,
        aiPausedAt: r.aiPausedAt,
        aiPauseReason: r.aiPauseReason,
      })),
      resumeJob,
    };
  }

  /**
   * Starts (or returns) a background resume job for provider-waiting leads.
   * Progress is stored in Redis so refresh still shows status.
   */
  async resumeAiProviderWaiting(
    organizationId: string,
    userId: string,
    scope?: RequestScope,
    opts?: { leadIds?: string[]; limit?: number },
  ) {
    const existing = await this.getProviderResumeJob(organizationId);
    if (this.isProviderResumeJobActive(existing)) {
      return {
        accepted: true,
        alreadyRunning: true,
        job: existing,
      };
    }

    const listing = await this.listAiProviderWaiting(
      organizationId,
      scope,
      opts?.limit ?? 200,
    );

    let targets = listing.items;
    if (opts?.leadIds?.length) {
      const allow = new Set(opts.leadIds);
      targets = targets.filter((t) => allow.has(t.id));
    }

    if (targets.length === 0) {
      return {
        accepted: false,
        alreadyRunning: false,
        job: null,
        message: 'No waiting leads to resume.',
      };
    }

    const nowIso = new Date().toISOString();
    const job: AiProviderResumeJob = {
      jobId: randomUUID(),
      organizationId,
      startedByUserId: userId,
      status: 'running',
      total: targets.length,
      processed: 0,
      resumedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      currentLeadName: targets[0]?.name || null,
      startedAt: nowIso,
      updatedAt: nowIso,
      finishedAt: null,
      error: null,
    };

    const claimed = await this.redis.setIfNotExists(
      this.providerResumeJobKey(organizationId),
      JSON.stringify(job),
      LeadsService.PROVIDER_RESUME_JOB_TTL_SEC,
    );

    if (!claimed) {
      const raced = await this.getProviderResumeJob(organizationId);
      if (this.isProviderResumeJobActive(raced)) {
        return {
          accepted: true,
          alreadyRunning: true,
          job: raced,
        };
      }
      await this.saveProviderResumeJob(job);
    }

    void this.runProviderResumeJob(job, targets, scope).catch(async (err) => {
      this.logger.error(
        `Provider resume job ${job.jobId} crashed: ${err?.message || err}`,
      );
      const failedJob: AiProviderResumeJob = {
        ...job,
        status: 'failed',
        error: err?.message || String(err),
        updatedAt: new Date().toISOString(),
        finishedAt: new Date().toISOString(),
        currentLeadName: null,
      };
      await this.saveProviderResumeJob(failedJob).catch(() => undefined);
    });

    return {
      accepted: true,
      alreadyRunning: false,
      job,
    };
  }

  private async runProviderResumeJob(
    job: AiProviderResumeJob,
    targets: Array<{
      id: string;
      name: string | null;
      conversationId: string | null;
    }>,
    scope?: RequestScope,
  ): Promise<void> {
    for (const item of targets) {
      const current = await this.getProviderResumeJob(job.organizationId);
      if (current && current.jobId !== job.jobId) {
        this.logger.warn(
          `Provider resume job ${job.jobId} superseded by ${current.jobId}; stopping.`,
        );
        return;
      }

      job.currentLeadName = item.name || item.id;
      job.updatedAt = new Date().toISOString();
      await this.saveProviderResumeJob(job);

      if (!item.conversationId) {
        job.skippedCount += 1;
        job.processed += 1;
        continue;
      }

      try {
        await this.databaseService.db
          .update(messages)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(messages.conversationId, item.conversationId),
              sql`(metadata->>'isEscalationHolding') = 'true'`,
              isNull(messages.deletedAt),
            ),
          );

        await this.inboxService.resumeAi(
          job.organizationId,
          job.startedByUserId,
          item.conversationId,
          {
            force: true,
            replayLastMessage: true,
            triggerAi: true,
          },
          scope,
        );
        job.resumedCount += 1;
      } catch (err: any) {
        job.failedCount += 1;
        job.error = err?.message || String(err);
        this.logger.warn(
          `resumeAiProviderWaiting failed for lead ${item.id}: ${job.error}`,
        );
      }

      job.processed += 1;
      job.updatedAt = new Date().toISOString();
      await this.saveProviderResumeJob(job);

      // Light throttle so we don't stampede the AI provider right after recharge.
      await new Promise((resolve) => setTimeout(resolve, 400));
    }

    job.status = 'completed';
    job.currentLeadName = null;
    job.updatedAt = new Date().toISOString();
    job.finishedAt = job.updatedAt;
    await this.saveProviderResumeJob(job);

    this.realtimeGateway.emitToOrganization(
      job.organizationId,
      'lead:lead:updated',
      { source: 'ai-provider-waiting-resume', jobId: job.jobId },
    );
  }
}
