import {
  Injectable,
  Logger,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { LeadFieldsService } from '../leads/lead-fields/lead-fields.service.js';
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  conversations,
  messages,
} from '../../core/database/schema/conversations.js';
import {
  carriesEscalationData,
  notApiFailure,
  notLostAgentAutoResume,
  notOptedOut,
} from './utils/escalation-screen.util.js';
import { isHumanAgentMessage } from '../inbox/utils/human-agent-message.util.js';
import {
  leadActivities,
  leads,
  leadStages,
  leadStates,
  leadConversationStates,
} from '../../core/database/schema/leads.js';
import { users } from '../../core/database/schema/users.js';
import { organizations } from '../../core/database/schema/organizations.js';
import {
  computeSlaDetails,
  resolveEscalationSla,
  type EscalationSlaSettings,
} from './escalation-sla.util.js';
import {
  ESCALATION_CATEGORY_LABELS,
  type EscalationCategory,
} from '../ai/constants/escalation-category.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { InboxService } from '../inbox/inbox.service.js';
import { EscalationTaskService } from '../tasks/escalation-task.service.js';
import { FollowupLifecycleService } from '../followups/followup-lifecycle.service.js';
import { formatActivityTitle } from '../../shared/activity-labels.util.js';
import { buildLeadSummary } from '../../shared/lead-summary.util.js';
import { resolveDisplayPhone } from '../leads/utils/phone.util.js';
import {
  canAccessAssignedUser,
  RequestScope,
  resolveTeamDataScope,
} from '../../core/auth/rbac/scope.util.js';
import { assertCanReassign } from '../../core/auth/rbac/reassign.util.js';
import { writeSyncedAssignees } from '../../shared/utils/assignee-sync.util.js';
import {
  loadOrgTimezone,
  zonedDayStart,
} from '../../shared/utils/org-timezone.util.js';
import { parseClientBoundary } from '../../shared/utils/client-datetime.util.js';

function formatMessageContent(content: string): string {
  if (!content) return '';
  try {
    const parsed = JSON.parse(content);
    if (parsed && typeof parsed.message === 'string') {
      return parsed.message;
    }
  } catch {
    // plain text
  }
  return content;
}

export type EscalationMonitorStatus =
  | 'needs_agent'
  | 'agent_engaged'
  | 'ai_resumed'
  | 'lead_closed';

@Injectable()
export class EscalationsService {
  private readonly logger = new Logger(EscalationsService.name);
  private readonly countsCache = new Map<
    string,
    { at: number; value: unknown }
  >();
  private readonly countsInflight = new Map<string, Promise<unknown>>();
  private static readonly COUNTS_TTL_MS = 12_000;
  private static readonly COUNTS_STALE_MS = 45_000;

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => InboxService))
    private readonly inboxService: InboxService,
    private readonly escalationTasks: EscalationTaskService,
    @Inject(forwardRef(() => FollowupLifecycleService))
    private readonly followupLifecycle: FollowupLifecycleService,
    @Optional() private readonly leadFields?: LeadFieldsService,
  ) {}

  async getSummary(organizationId: string, from?: string, to?: string) {
    const now = new Date();
    const startOfToday = zonedDayStart(now, await loadOrgTimezone(this.db.db, organizationId));

    const openRows = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .innerJoin(leads, eq(leads.conversationId, conversations.id))
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          isNull(leads.deletedAt),
          inArray(conversations.aiStatus, [
            'paused_by_system',
            'paused_by_human',
          ]),
          // Exclude inbox-reply auto-pauses — not escalations.
          isNull(conversations.aiAutoResumeAt),
          notApiFailure(),
          notOptedOut(),
          carriesEscalationData(),
        ),
      );

    const todayNew = await this.db.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          isNull(conversations.aiAutoResumeAt),
          or(
            gte(conversations.escalatedAt, startOfToday),
            gte(conversations.aiPausedAt, startOfToday),
          ),
        ),
      );

    const todayAgentActed = await this.countTodayAgentTouches(
      organizationId,
      startOfToday,
    );

    const avgFirstReplyMinutes =
      await this.computeAvgAgentFirstReplyMinutes(organizationId);

    const counts = await this.getFilterCounts(organizationId);

    return {
      openNow: openRows.length,
      needsAgent: counts.needs_agent,
      todayNew: todayNew.length,
      todayFixed: todayAgentActed,
      todayAgentActed,
      avgFirstReplyMinutes,
      counts,
      from: from || null,
      to: to || null,
    };
  }

  private async countTodayAgentTouches(
    organizationId: string,
    startOfToday: Date,
  ): Promise<number> {
    const escalationConversations = await this.db.db
      .select({
        leadId: leads.id,
        conversationId: conversations.id,
        pausedAt: sql<Date>`coalesce(${conversations.aiPausedAt}, ${conversations.escalatedAt})`,
      })
      .from(conversations)
      .innerJoin(
        leads,
        and(
          eq(leads.conversationId, conversations.id),
          isNull(leads.deletedAt),
        ),
      )
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          isNull(conversations.aiAutoResumeAt),
          or(
            inArray(conversations.aiStatus, [
              'paused_by_system',
              'paused_by_human',
            ]),
            gte(conversations.escalatedAt, sql`now() - interval '30 days'`),
          ),
          notApiFailure(),
          carriesEscalationData(),
        ),
      );

    if (escalationConversations.length === 0) {
      return 0;
    }

    const conversationIds = escalationConversations.map(
      (r) => r.conversationId,
    );
    const pauseByConv = new Map(
      escalationConversations.map((r) => [r.conversationId, r.pausedAt]),
    );
    const leadByConv = new Map(
      escalationConversations.map((r) => [r.conversationId, r.leadId]),
    );

    const todaysMessages = await this.db.db
      .select({
        conversationId: messages.conversationId,
        createdAt: messages.createdAt,
        senderType: messages.senderType,
        isInternal: messages.isInternal,
        metadata: messages.metadata,
      })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, conversationIds),
          gte(messages.createdAt, startOfToday),
          isNull(messages.deletedAt),
        ),
      );

    const touchedLeads = new Set<string>();

    for (const msg of todaysMessages) {
      if (!this.isAgentCustomerFacingMessage(msg)) continue;
      const pausedAt = pauseByConv.get(msg.conversationId);
      if (pausedAt && msg.createdAt < pausedAt) continue;
      const leadId = leadByConv.get(msg.conversationId);
      if (leadId) touchedLeads.add(leadId);
    }

    return touchedLeads.size;
  }

  private async computeAvgAgentFirstReplyMinutes(
    organizationId: string,
  ): Promise<number | null> {
    const enriched = await this.buildEnrichedList(organizationId);
    const openPaused = enriched.filter(
      (r) =>
        r.aiStatus === 'paused_by_system' || r.aiStatus === 'paused_by_human',
    );

    const durations: number[] = [];

    for (const row of openPaused) {
      if (!row.pausedSince || !row.firstAgentActionAt) continue;
      const pausedMs = new Date(row.pausedSince).getTime();
      const actionMs = new Date(row.firstAgentActionAt).getTime();
      if (actionMs >= pausedMs) {
        durations.push(Math.round((actionMs - pausedMs) / 60000));
      }
    }

    if (durations.length === 0) return null;

    durations.sort((a, b) => a - b);
    const mid = Math.floor(durations.length / 2);
    return durations.length % 2 === 1
      ? durations[mid]
      : Math.round((durations[mid - 1] + durations[mid]) / 2);
  }

  async getCounts(organizationId: string, scope?: RequestScope) {
    const key = `${organizationId}:${scope?.userId || ''}:${scope?.role || ''}`;
    const hit = this.countsCache.get(key);
    const age = hit ? Date.now() - hit.at : Infinity;
    if (hit && age < EscalationsService.COUNTS_TTL_MS) {
      return hit.value;
    }
    const inflight = this.countsInflight.get(key);
    if (hit && age < EscalationsService.COUNTS_STALE_MS) {
      if (!inflight) {
        const refresh = this.getFilterCounts(organizationId, scope)
          .then((value) => {
            this.countsCache.set(key, { at: Date.now(), value });
            return value;
          })
          .catch((err) => {
            this.logger.warn(
              `background escalation counts refresh failed: ${err?.message || err}`,
            );
            return hit.value;
          })
          .finally(() => this.countsInflight.delete(key));
        this.countsInflight.set(key, refresh);
      }
      return hit.value;
    }
    if (inflight) return inflight;
    const pending = this.getFilterCounts(organizationId, scope)
      .then((value) => {
        this.countsCache.set(key, { at: Date.now(), value });
        return value;
      })
      .finally(() => this.countsInflight.delete(key));
    this.countsInflight.set(key, pending);
    return pending;
  }

  async markLost(organizationId: string, leadId: string, scope?: RequestScope) {
    await this.assertEscalationLeadAccess(organizationId, leadId, scope);
    const [lead] = await this.db.db
      .select({ id: leads.id })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const stages = await this.db.db
      .select()
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId));
    const lostStage = stages.find((s) => s.kind === 'lost');

    const updateData: {
      reviewStatus: 'resolved';
      isOpen: boolean;
      stageId?: string;
      updatedAt: Date;
    } = {
      reviewStatus: 'resolved',
      isOpen: false,
      updatedAt: new Date(),
    };
    if (lostStage) {
      updateData.stageId = lostStage.id;
    }

    await this.db.db.update(leads).set(updateData).where(eq(leads.id, leadId));

    try {
      await this.followupLifecycle.onLeadClosed(leadId, organizationId, 'lost');
    } catch {
      /* non-blocking */
    }

    try {
      await this.escalationTasks.onLeadClosed(
        organizationId,
        leadId,
        'lead_lost',
      );
    } catch {
      /* non-blocking */
    }

    return { success: true, message: 'Lead marked as Lost' };
  }

  async assignAgent(
    organizationId: string,
    performedById: string,
    leadId: string,
    assignedUserId: string,
    scope?: RequestScope,
  ) {
    // Agents can only self-assign, unless they are the default escalation
    // agent distributing to another agent.
    await assertCanReassign(this.db.db, organizationId, scope, assignedUserId);

    const [member] = await this.db.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .innerJoin(
        organizationMemberships,
        eq(organizationMemberships.userId, users.id),
      )
      .where(
        and(
          eq(users.id, assignedUserId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .limit(1);

    if (!member) {
      throw new NotFoundException('Agent not found in this organization');
    }

    const [lead] = await this.db.db
      .select({
        id: leads.id,
        conversationId: leads.conversationId,
        assignedUserId: leads.assignedUserId,
      })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    await this.db.db.transaction(async (tx) => {
      await writeSyncedAssignees(tx, {
        leadId,
        conversationId: lead.conversationId,
        assignee: assignedUserId,
        syncOpenTasks: false,
      });

      await tx.insert(leadActivities).values({
        organizationId,
        leadId,
        type: 'assignment',
        description: `Escalation assigned to ${member.name}`,
        metadata: {
          assignedUserId,
          previousAssignedUserId: lead.assignedUserId,
        },
        performedById,
      });
    });

    if (lead.assignedUserId !== assignedUserId) {
      let previousName: string | null = null;
      if (lead.assignedUserId) {
        const [prev] = await this.db.db
          .select({ name: users.name })
          .from(users)
          .where(eq(users.id, lead.assignedUserId))
          .limit(1);
        previousName = prev?.name || null;
      }
      try {
        await this.escalationTasks.onLeadReassign({
          organizationId,
          leadId,
          conversationId: lead.conversationId,
          newAssigneeId: assignedUserId,
          previousAssigneeId: lead.assignedUserId,
          newAssigneeName: member.name,
          previousAssigneeName: previousName,
          // Keep escalation follow-up open — only move ownership.
          replaceOpenTasks: false,
        });
      } catch {
        /* non-blocking */
      }
    }

    return {
      success: true,
      assignedUserId,
      assignedTo: member.name,
      message: `Assigned to ${member.name}`,
    };
  }

  async reNotifyAgent(
    organizationId: string,
    performedById: string,
    leadId: string,
    scope?: RequestScope,
  ) {
    await this.assertEscalationLeadAccess(organizationId, leadId, scope);
    return this.inboxService.renotifyEscalationAgent(
      organizationId,
      performedById,
      leadId,
    );
  }

  private async getFilterCounts(organizationId: string, scope?: RequestScope) {
    let rows = await this.fetchPausedRows(organizationId, { lite: true });
    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    if (!teamScope.unrestricted) {
      rows = rows.filter((r) =>
        canAccessAssignedUser(teamScope, r.assignedUserId),
      );
    }
    const engagedIds = await this.loadEngagedConversationIds(
      rows.map((r) => r.conversationId),
    );
    let needs_agent = 0;
    let agent_engaged = 0;
    let all_paused = 0;
    for (const row of rows) {
      if (
        row.aiStatus === 'paused_by_system' ||
        row.aiStatus === 'paused_by_human'
      ) {
        all_paused += 1;
      }
      const status = this.resolveStatus(
        row.aiStatus,
        row.stageName,
        engagedIds.has(row.conversationId) ? 'replied' : 'none',
        row.escalationCategory,
      );
      if (status === 'needs_agent') needs_agent += 1;
      if (status === 'agent_engaged') agent_engaged += 1;
    }
    return { needs_agent, agent_engaged, all_paused };
  }

  /** Badge counts only need whether an agent touched the chat after pause. */
  private async loadEngagedConversationIds(conversationIds: string[]) {
    const engaged = new Set<string>();
    if (conversationIds.length === 0) return engaged;
    const result = await this.db.db.execute(sql`
      SELECT c.id
      FROM ${conversations} c
      WHERE c.id IN (${sql.join(
        conversationIds.map((id) => sql`${id}`),
        sql`, `,
      )})
        AND EXISTS (
          SELECT 1
          FROM messages m
          WHERE m.conversation_id = c.id
            AND m.deleted_at IS NULL
            AND m.created_at >= coalesce(c.ai_paused_at, c.escalated_at)
            AND COALESCE(m.metadata->>'sentBy', '') NOT IN ('system', 'system_agent')
            AND COALESCE(m.metadata->>'isEscalationHolding', '') NOT IN ('true', 't')
            AND COALESCE(m.metadata->>'isFollowup', '') NOT IN ('true', 't')
            AND (
              (m.sender_type = 'user' AND m.is_internal = false)
              OR COALESCE(m.metadata->>'personalReply', '') IN ('true', 't')
              OR (m.is_internal = true AND m.content LIKE '%[AGENT FEEDBACK]%')
            )
        )
    `);
    for (const raw of ((result as any)?.rows || result || []) as any[]) {
      const id = String(raw.id || raw.ID || '').trim();
      if (id) engaged.add(id);
    }
    return engaged;
  }

  private async fetchPausedRows(
    organizationId: string,
    opts?: { lite?: boolean },
  ) {
    const lite = opts?.lite === true;
    return this.db.db
      .select({
        conversationId: conversations.id,
        leadId: leads.id,
        leadName: leads.name,
        leadPhone: leads.phone,
        assignedUserId: leads.assignedUserId,
        assigneeName: users.name,
        aiStatus: conversations.aiStatus,
        escalatedAt: conversations.escalatedAt,
        aiPausedAt: conversations.aiPausedAt,
        escalationCategory: conversations.escalationCategory,
        escalationReason: conversations.escalationReason,
        aiPauseReason: conversations.aiPauseReason,
        stageName: leadStages.name,
        customerPhone: conversations.customerPhone,
        extractedData: lite
          ? sql`NULL`.as('extractedData')
          : leadStates.extractedData,
        facts: lite ? sql`NULL`.as('facts') : leadStates.facts,
        conversationExtractedData: lite
          ? sql`NULL`.as('conversationExtractedData')
          : leadConversationStates.extractedData,
        customerData: lite ? sql`'{}'::jsonb`.as('customerData') : leads.customerData,
        aiMemory: lite ? sql`'{}'::jsonb`.as('aiMemory') : leads.aiMemory,
      })
      .from(conversations)
      .innerJoin(
        leads,
        and(
          eq(leads.conversationId, conversations.id),
          isNull(leads.deletedAt),
        ),
      )
      .leftJoin(users, eq(users.id, leads.assignedUserId))
      .leftJoin(leadStages, eq(leadStages.id, leads.stageId))
      .leftJoin(leadStates, eq(leadStates.leadId, leads.id))
      .leftJoin(
        leadConversationStates,
        eq(leadConversationStates.leadId, leads.id),
      )
      .where(
        and(
          eq(conversations.organizationId, organizationId),
          isNull(conversations.deletedAt),
          isNull(conversations.aiAutoResumeAt),
          // Soft agent-reply pauses are not escalations. When the auto-resume
          // marker is lost (e.g. resume failed on passive), exclude leftovers so
          // they do not show as needs-agent / SLA breach with no task.
          notLostAgentAutoResume(),
          // Provider/quota waits are pipeline "waiting" state, not agent escalations.
          notApiFailure(),
          // Opt-out / STOP pauses intentionally skip tasks — do not count as
          // "needs agent" escalations (they inflate the badge vs Tasks).
          notOptedOut(),
          carriesEscalationData(),
          or(
            inArray(conversations.aiStatus, [
              'paused_by_system',
              'paused_by_human',
            ]),
            gte(conversations.escalatedAt, sql`now() - interval '7 days'`),
          ),
          sql`NOT EXISTS (
            SELECT 1 FROM messages m
            WHERE m.conversation_id = ${conversations.id}
              AND m.metadata->>'providerInstanceId' LIKE 'playground_instance_%'
            LIMIT 1
          )`,
        ),
      )
      .orderBy(
        desc(
          sql`coalesce(${conversations.aiPausedAt}, ${conversations.escalatedAt})`,
        ),
      )
      .limit(200);
  }

  private async loadEscalationSla(
    organizationId: string,
  ): Promise<EscalationSlaSettings> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveEscalationSla(
      (org?.settings as Record<string, unknown>) || {},
    );
  }

  async getEscalationSlaSettings(
    organizationId: string,
  ): Promise<EscalationSlaSettings> {
    return this.loadEscalationSla(organizationId);
  }

  private async buildEnrichedList(
    organizationId: string,
    opts?: { lite?: boolean },
  ) {
    const rows = await this.fetchPausedRows(organizationId, opts);
    const sla = await this.loadEscalationSla(organizationId);
    const leadFieldIndex = this.leadFields
      ? await this.leadFields.index(organizationId)
      : undefined;

    const metricsInput = rows
      .map((row) => ({
        conversationId: row.conversationId,
        pausedAt: row.aiPausedAt || row.escalatedAt,
      }))
      .filter((r): r is { conversationId: string; pausedAt: Date } =>
        Boolean(r.pausedAt),
      );

    const metricsMap = await this.computePauseMetricsBatch(metricsInput);

    const taskMap = await this.escalationTasks.getOpenTasksByLeadIds(
      organizationId,
      rows.map((r) => r.leadId),
    );

    return rows.map((row) => {
      const pausedAt = row.aiPausedAt || row.escalatedAt;
      const metrics = pausedAt
        ? metricsMap.get(row.conversationId) || {
            customerMsgsSincePause: 0,
            agentMsgsSincePause: 0,
            lastCustomerPreview: null as string | null,
            lastCustomerAt: null as Date | null,
            lastAgentReplyPreview: null as string | null,
            lastAgentReplyAt: null as Date | null,
            firstAgentActionAt: null as Date | null,
            agentAction: 'none',
          }
        : {
            customerMsgsSincePause: 0,
            agentMsgsSincePause: 0,
            lastCustomerPreview: null as string | null,
            lastCustomerAt: null as Date | null,
            lastAgentReplyPreview: null as string | null,
            lastAgentReplyAt: null as Date | null,
            firstAgentActionAt: null as Date | null,
            agentAction: 'none' as string,
          };

      const category = row.escalationCategory as EscalationCategory | null;
      const why =
        row.escalationReason ||
        row.aiPauseReason ||
        (category
          ? ESCALATION_CATEGORY_LABELS[category]
          : 'AI paused — waiting for agent or customer follow-up');

      const status = this.resolveStatus(
        row.aiStatus,
        row.stageName,
        metrics.agentAction,
        row.escalationCategory,
      );

      const leadSummary = buildLeadSummary({
        facts: (row.facts as Record<string, unknown>) || {},
        leadStateData: (row.extractedData as Record<string, unknown>) || {},
        conversationStateData:
          (row.conversationExtractedData as Record<string, unknown>) || {},
        customerData: (row.customerData as Record<string, unknown>) || {},
        aiMemory: row.aiMemory || {},
        phone: row.leadPhone,
        stageName: row.stageName,
        leadName: row.leadName,
        index: leadFieldIndex,
      });

      const slaDetails = computeSlaDetails({
        sla,
        pausedSince: pausedAt,
        agentAction: metrics.agentAction,
        customerMsgsSincePause: metrics.customerMsgsSincePause,
        lastAgentReplyAt: metrics.lastAgentReplyAt,
        aiStatus: row.aiStatus,
      });

      const displayPhone = resolveDisplayPhone({
        leadPhone: row.leadPhone,
        conversationCustomerPhone: row.customerPhone,
        extractedData: {
          ...((row.conversationExtractedData as Record<string, unknown>) || {}),
          ...((row.extractedData as Record<string, unknown>) || {}),
        },
      });

      return {
        leadId: row.leadId,
        conversationId: row.conversationId,
        leadName: row.leadName,
        customerPhone: displayPhone,
        aiStatus: row.aiStatus,
        status,
        category,
        categoryLabel: category
          ? ESCALATION_CATEGORY_LABELS[category]
          : 'Escalation',
        why,
        assignedTo: row.assigneeName || 'Unassigned',
        assignedUserId: row.assignedUserId,
        pausedSince: pausedAt?.toISOString() || null,
        customerWaiting: metrics.lastCustomerPreview,
        customerWaitingAt: metrics.lastCustomerAt?.toISOString() || null,
        lastAgentReply: metrics.lastAgentReplyPreview,
        lastAgentReplyAt: metrics.lastAgentReplyAt?.toISOString() || null,
        firstAgentActionAt: metrics.firstAgentActionAt?.toISOString() || null,
        agentAction: metrics.agentAction,
        customerMsgsSincePause: metrics.customerMsgsSincePause,
        agentMsgsSincePause: metrics.agentMsgsSincePause,
        stageName: row.stageName,
        leadSummary,
        openTask: taskMap.get(row.leadId) || null,
        ...slaDetails,
      };
    });
  }

  /**
   * Ensures an agent may only act on an escalation for a lead assigned to them.
   * Owners/admins/managers and internal callers (no scope) are unrestricted.
   */
  private async assertEscalationLeadAccess(
    organizationId: string,
    leadId: string,
    scope?: RequestScope,
  ): Promise<void> {
    if (!scope) return;

    const [lead] = await this.db.db
      .select({ assignedUserId: leads.assignedUserId })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead) {
      throw new NotFoundException('Lead not found');
    }

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    if (!canAccessAssignedUser(teamScope, lead.assignedUserId)) {
      throw new ForbiddenException('You do not have access to this escalation');
    }
  }

  async listEscalations(
    organizationId: string,
    query: {
      status?: string;
      assignee?: string;
      category?: string;
      slaBreached?: boolean;
      from?: string;
      to?: string;
      sort?: string;
      page?: number;
      limit?: number;
    },
    scope?: RequestScope,
  ) {
    let enriched = await this.buildEnrichedList(organizationId);

    const teamScope = await resolveTeamDataScope(
      this.db.db,
      organizationId,
      scope,
    );
    if (!teamScope.unrestricted) {
      enriched = enriched.filter((r) =>
        canAccessAssignedUser(teamScope, r.assignedUserId),
      );
    }

    const tabCounts = this.countStatuses(enriched);

    let filtered = this.applyStatusFilter(enriched, query.status);
    const slaBreachInTab = filtered.filter(
      (r) => r.slaBreached || r.slaCritical || r.slaResumeReminder,
    ).length;

    if (query.assignee) {
      filtered = filtered.filter((r) => r.assignedUserId === query.assignee);
    }
    if (query.category) {
      filtered = filtered.filter((r) => r.category === query.category);
    }
    if (query.from) {
      const fromMs = (parseClientBoundary(query.from, 'start') ?? new Date(query.from)).getTime();
      filtered = filtered.filter(
        (r) => r.pausedSince && new Date(r.pausedSince).getTime() >= fromMs,
      );
    }
    if (query.to) {
      const toMs = (parseClientBoundary(query.to, 'end') ?? new Date(query.to)).getTime();
      filtered = filtered.filter(
        (r) => r.pausedSince && new Date(r.pausedSince).getTime() <= toMs,
      );
    }
    if (query.slaBreached) {
      filtered = filtered.filter(
        (r) => r.slaBreached || r.slaCritical || r.slaResumeReminder,
      );
    }

    filtered = this.sortEscalations(filtered, query.sort || 'worst_first');

    const page = Math.max(1, query.page ?? 1);
    const limit = Math.min(50, Math.max(1, query.limit ?? 20));
    const total = filtered.length;
    const start = (page - 1) * limit;
    const items = filtered.slice(start, start + limit);

    return {
      items,
      counts: tabCounts,
      filterMeta: {
        total,
        page,
        limit,
        hasMore: start + items.length < total,
        slaBreachInTab,
      },
    };
  }

  private applyStatusFilter(
    enriched: Awaited<ReturnType<EscalationsService['buildEnrichedList']>>,
    status?: string,
  ) {
    if (status === 'needs_agent') {
      return enriched.filter((r) => r.status === 'needs_agent');
    }
    if (status === 'agent_engaged') {
      return enriched.filter((r) => r.status === 'agent_engaged');
    }
    return enriched.filter(
      (r) =>
        r.aiStatus === 'paused_by_system' || r.aiStatus === 'paused_by_human',
    );
  }

  private sortEscalations(
    rows: Awaited<ReturnType<EscalationsService['buildEnrichedList']>>,
    sort: string,
  ) {
    const copy = [...rows];
    const worstScore = (row: (typeof rows)[0]) => {
      const customerWait = row.customerWaitingAt
        ? new Date(row.customerWaitingAt).getTime()
        : 0;
      const paused = row.pausedSince ? new Date(row.pausedSince).getTime() : 0;
      const customerMsgs = row.customerMsgsSincePause || 0;
      const slaOverdue = Math.max(
        ...(row.slaIssues?.map((i) => i.overdueMinutes) ?? [0]),
      );
      return (
        slaOverdue * 1e18 + customerMsgs * 1e15 + customerWait * 10 + paused
      );
    };

    switch (sort) {
      case 'paused_longest':
        copy.sort(
          (a, b) =>
            (a.pausedSince ? new Date(a.pausedSince).getTime() : Infinity) -
            (b.pausedSince ? new Date(b.pausedSince).getTime() : Infinity),
        );
        break;
      case 'customer_msgs':
        copy.sort(
          (a, b) =>
            (b.customerMsgsSincePause || 0) - (a.customerMsgsSincePause || 0),
        );
        break;
      case 'sla_overdue':
        copy.sort((a, b) => worstScore(b) - worstScore(a));
        break;
      case 'paused_newest':
        copy.sort(
          (a, b) =>
            (b.pausedSince ? new Date(b.pausedSince).getTime() : 0) -
            (a.pausedSince ? new Date(a.pausedSince).getTime() : 0),
        );
        break;
      default:
        copy.sort((a, b) => worstScore(b) - worstScore(a));
    }
    return copy;
  }

  private countStatuses(
    enriched: Awaited<ReturnType<EscalationsService['buildEnrichedList']>>,
  ) {
    return {
      needs_agent: enriched.filter((r) => r.status === 'needs_agent').length,
      agent_engaged: enriched.filter((r) => r.status === 'agent_engaged')
        .length,
      all_paused: enriched.filter(
        (r) =>
          r.aiStatus === 'paused_by_system' || r.aiStatus === 'paused_by_human',
      ).length,
    };
  }

  async getTimeline(
    organizationId: string,
    leadId: string,
    scope?: RequestScope,
  ) {
    await this.assertEscalationLeadAccess(organizationId, leadId, scope);
    const [lead] = await this.db.db
      .select({
        id: leads.id,
        name: leads.name,
        conversationId: leads.conversationId,
      })
      .from(leads)
      .where(
        and(
          eq(leads.id, leadId),
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
        ),
      )
      .limit(1);

    if (!lead?.conversationId) {
      throw new NotFoundException('Lead or conversation not found');
    }

    const [conversation] = await this.db.db
      .select()
      .from(conversations)
      .where(eq(conversations.id, lead.conversationId))
      .limit(1);

    const activities = await this.db.db
      .select()
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.leadId, leadId),
          eq(leadActivities.organizationId, organizationId),
        ),
      )
      .orderBy(desc(leadActivities.createdAt))
      .limit(50);

    const pausedAt = conversation?.aiPausedAt || conversation?.escalatedAt;
    const msgEvents = pausedAt
      ? await this.db.db
          .select({
            senderType: messages.senderType,
            content: messages.content,
            createdAt: messages.createdAt,
            isInternal: messages.isInternal,
          })
          .from(messages)
          .where(
            and(
              eq(messages.conversationId, lead.conversationId),
              gte(messages.createdAt, pausedAt),
              isNull(messages.deletedAt),
            ),
          )
          .orderBy(desc(messages.createdAt))
          .limit(30)
      : [];

    const timeline = [
      ...(conversation?.escalatedAt
        ? [
            {
              type: 'escalated',
              at: conversation.escalatedAt.toISOString(),
              title: 'Escalated',
              detail:
                conversation.escalationReason || conversation.aiPauseReason,
            },
          ]
        : []),
      ...activities.map((a) => ({
        type: a.type,
        at: a.createdAt.toISOString(),
        title: formatActivityTitle(a.type),
        detail: a.description,
      })),
      ...msgEvents.map((m) => ({
        type:
          m.senderType === 'customer'
            ? 'customer_message'
            : m.senderType === 'user'
              ? 'agent_reply'
              : m.isInternal
                ? 'hint'
                : 'message',
        at: m.createdAt.toISOString(),
        title:
          m.senderType === 'customer'
            ? 'Customer message'
            : m.senderType === 'user'
              ? 'Agent reply'
              : 'System',
        detail: m.content.slice(0, 200),
      })),
    ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());

    return {
      leadId,
      leadName: lead.name,
      conversationId: lead.conversationId,
      aiStatus: conversation?.aiStatus,
      timeline,
    };
  }

  private resolveStatus(
    aiStatus: string,
    stageName: string | null,
    agentAction: string,
    category: string | null,
  ): EscalationMonitorStatus {
    const stage = (stageName || '').toLowerCase();
    if (stage.includes('won') || stage.includes('lost')) {
      return 'lead_closed';
    }
    if (aiStatus === 'active') {
      return 'ai_resumed';
    }
    if (agentAction !== 'none') {
      return 'agent_engaged';
    }
    return 'needs_agent';
  }

  private isAgentCustomerFacingMessage(msg: {
    senderType: string;
    isInternal: boolean;
    metadata: unknown;
  }): boolean {
    const meta = (msg.metadata || {}) as Record<string, unknown>;
    const sentBy = typeof meta.sentBy === 'string' ? meta.sentBy : '';
    // System holding / AI / followup outbounds are not human agent engagement.
    if (
      sentBy === 'system' ||
      sentBy === 'system_agent' ||
      meta.isEscalationHolding === true ||
      meta.isFollowup === true
    ) {
      return false;
    }
    if (isHumanAgentMessage(msg)) {
      return true;
    }
    if (meta.personalReply) {
      return true;
    }
    return false;
  }

  private metricsFromMessages(
    sincePause: Array<{
      senderType: string;
      content: string;
      createdAt: Date;
      isInternal: boolean;
      metadata: unknown;
    }>,
  ) {
    let customerMsgsSincePause = 0;
    let agentMsgsSincePause = 0;
    let lastCustomerPreview: string | null = null;
    let lastCustomerAt: Date | null = null;
    let lastAgentReplyPreview: string | null = null;
    let lastAgentReplyAt: Date | null = null;
    let firstAgentActionAt: Date | null = null;
    let agentAction = 'none';

    for (const msg of sincePause) {
      if (msg.senderType === 'customer' && !msg.isInternal) {
        customerMsgsSincePause += 1;
        if (!lastCustomerPreview) {
          lastCustomerPreview = formatMessageContent(msg.content);
          lastCustomerAt = msg.createdAt;
        }
      }
      if (this.isAgentCustomerFacingMessage(msg)) {
        if (!firstAgentActionAt || msg.createdAt < firstAgentActionAt) {
          firstAgentActionAt = msg.createdAt;
        }
      }
      if (msg.senderType === 'user' && !msg.isInternal) {
        agentMsgsSincePause += 1;
        if (!lastAgentReplyPreview) {
          lastAgentReplyPreview = formatMessageContent(msg.content);
          lastAgentReplyAt = msg.createdAt;
        }
        if (agentAction === 'none') {
          agentAction = 'replied';
        }
      }
      if (
        msg.isInternal &&
        msg.content.includes('[AGENT FEEDBACK]') &&
        agentAction === 'none'
      ) {
        agentAction = 'hint';
      }
      if (
        msg.metadata &&
        (msg.metadata as Record<string, unknown>).personalReply &&
        agentAction === 'none'
      ) {
        agentAction = 'note';
      }
    }

    return {
      customerMsgsSincePause,
      agentMsgsSincePause,
      lastCustomerPreview,
      lastCustomerAt,
      lastAgentReplyPreview,
      lastAgentReplyAt,
      firstAgentActionAt,
      agentAction,
    };
  }

  private async computePauseMetricsBatch(
    rows: Array<{ conversationId: string; pausedAt: Date }>,
  ) {
    const result = new Map<
      string,
      ReturnType<EscalationsService['metricsFromMessages']>
    >();

    if (rows.length === 0) {
      return result;
    }

    const conversationIds = [...new Set(rows.map((r) => r.conversationId))];
    const minPausedAt = rows.reduce(
      (min, row) => (row.pausedAt < min ? row.pausedAt : min),
      rows[0].pausedAt,
    );

    const allMessages = await this.db.db
      .select({
        conversationId: messages.conversationId,
        senderType: messages.senderType,
        content: messages.content,
        createdAt: messages.createdAt,
        isInternal: messages.isInternal,
        metadata: messages.metadata,
      })
      .from(messages)
      .where(
        and(
          inArray(messages.conversationId, conversationIds),
          gte(messages.createdAt, minPausedAt),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt));

    const byConversation = new Map<string, typeof allMessages>();
    for (const msg of allMessages) {
      const list = byConversation.get(msg.conversationId) || [];
      list.push(msg);
      byConversation.set(msg.conversationId, list);
    }

    for (const row of rows) {
      const msgs = (byConversation.get(row.conversationId) || []).filter(
        (msg) => msg.createdAt >= row.pausedAt,
      );
      result.set(row.conversationId, this.metricsFromMessages(msgs));
    }

    return result;
  }

  private async computePauseMetrics(conversationId: string, pausedAt: Date) {
    const sincePause = await this.db.db
      .select({
        senderType: messages.senderType,
        content: messages.content,
        createdAt: messages.createdAt,
        isInternal: messages.isInternal,
        metadata: messages.metadata,
      })
      .from(messages)
      .where(
        and(
          eq(messages.conversationId, conversationId),
          gte(messages.createdAt, pausedAt),
          isNull(messages.deletedAt),
        ),
      )
      .orderBy(desc(messages.createdAt));

    return this.metricsFromMessages(sincePause);
  }
}
