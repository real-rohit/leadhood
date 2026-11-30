import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  users,
  tasks,
  leadActivities,
  messages,
  conversations,
  leads,
  leadStages,
  organizationMemberships,
  leadNotes,
  agentWorkTargets,
  agentPhoneCallEvents,
} from '../../core/database/schema/index.js';
import {
  ilike,
  eq,
  and,
  or,
  inArray,
  isNull,
  gte,
  lt,
  lte,
  isNotNull,
  sql,
  desc,
  count,
  aliasedTable,
  type SQL,
} from 'drizzle-orm';
import {
  emptyAdvancedMetrics,
  emptyActivityKpis,
  emptyHeatmapBucket,
  applyActivityTypeCounts,
  applyPhoneCallLedgerCounts,
  finalizeCallHierarchy,
  enumerateHeatmapBuckets,
  resolveHeatmapGranularity,
  istDate,
  istHour,
  istWeekMonday,
  istInclusiveDayRange,
  aggregateWorkTargetsByMetric,
  emptyWorkTargetSlice,
  applyDailyWorkTargetToHeatmap,
  goalFromWorkTargetRow,
  HUMAN_TASK_COMPLETION_REASONS,
  mergeActivityByDay,
  mergeAdvancedMetricsInto,
  mergeChannelTouches,
  mergePeakHours,
  pct,
  pctCapped,
  resolveChannel,
  taskTypeBucket,
  isHumanTaskCompletion,
  isAutoTaskClosure,
  isSystemTaskChurn,
  ACTIVITY_DASHBOARD_TYPES,
  activityOccurredAtSql,
  asTimestamptz,
  callOccurredAtSql,
  callDurationAtLeastSql,
  phoneCallOccurredAtSql,
  physicalConnectedCallSql,
  physicalCallSql,
  primaryLeadOnConversation,
  recordingLedgerOnlySql,
  type AdvancedAgentMetrics,
  type ActivityKpis,
  type HeatmapGranularity,
} from './agent-reports-advanced.metrics.js';
import { PhoneCallEventsService } from './phone-call-events.service.js';
import {
  sqlTzLiteral,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function metaString(meta: Record<string, unknown>, key: string): string | null {
  const v = meta[key];
  return typeof v === 'string' && v.trim() ? v : null;
}

function last10Digits(phone?: string | null): string | null {
  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 8) return null;
  return digits.slice(-10);
}

function resolveCallDisposition(
  direction: string | null | undefined,
  durationSeconds: number | null,
): { disposition: string; isConnected: boolean } {
  const dir = (direction || 'unknown').toLowerCase();
  const secs = durationSeconds ?? 0;
  if (dir === 'missed') return { disposition: 'missed', isConnected: false };
  if (dir === 'declined' || dir === 'rejected') {
    return { disposition: 'declined', isConnected: false };
  }
  if ((dir === 'incoming' || dir === 'outgoing') && secs >= 5) {
    return { disposition: 'connected', isConnected: true };
  }
  if (dir === 'incoming') return { disposition: 'missed', isConnected: false };
  if (dir === 'outgoing') return { disposition: 'declined', isConnected: false };
  if (secs >= 5) return { disposition: 'connected', isConnected: true };
  return { disposition: 'not_connected', isConnected: false };
}

@Injectable()
export class AgentReportsService {
  private readonly logger = new Logger(AgentReportsService.name);
  /** Synthetic id for automated system / AI sends not tied to a human agent */
  readonly SYSTEM_AGENT_ID = '__system__';
  private readonly summaryCache = new Map<
    string,
    { at: number; value: any }
  >();
  // ~4 s to compute; dashboards and MCP re-ask the same range every few seconds.
  private static readonly SUMMARY_TTL_MS = 60_000;

  constructor(
    private readonly db: DatabaseService,
    private readonly phoneCallEvents: PhoneCallEventsService,
  ) {}

  private isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private isSystemActorId(value: string | null | undefined): boolean {
    if (!value) return false;
    const normalized = value.toLowerCase();
    return normalized === 'system' || normalized === 'system_agent';
  }

  /**
   * Normalize raw actor ids (system strings, legacy ids) to a report bucket.
   */
  private normalizeReportAgentId(id: string | null | undefined): string | null {
    if (!id) return null;
    if (id === this.SYSTEM_AGENT_ID || this.isSystemActorId(id)) {
      return this.SYSTEM_AGENT_ID;
    }
    return id;
  }

  private scopeUserCol(
    col: any,
    agentId?: string,
    allowedUserIds?: string[],
  ) {
    if (agentId) return eq(col, agentId);
    if (allowedUserIds?.length) return inArray(col, allowedUserIds);
    return undefined;
  }

  private scopeMessageActor(agentId?: string, allowedUserIds?: string[]) {
    if (agentId) {
      return or(
        eq(conversations.assignedUserId, agentId),
        sql`${messages.metadata}->>'sentBy' = ${agentId}`,
      );
    }
    if (allowedUserIds?.length) {
      return or(
        inArray(conversations.assignedUserId, allowedUserIds),
        sql`${messages.metadata}->>'sentBy' IN (${sql.join(
          allowedUserIds.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      );
    }
    return undefined;
  }

  /**
   * Outbound message attribution for reports.
   * User messages without a real agent sentBy are treated as inbound/mislabeled and skipped.
   */
  private resolveMessageActorId(
    senderType: string,
    sentBy: string | null | undefined,
    assignedUserId: string | null | undefined,
  ): string | null {
    if (senderType === 'ai') {
      return this.normalizeReportAgentId(assignedUserId) ?? this.SYSTEM_AGENT_ID;
    }
    if (senderType === 'user') {
      if (this.isSystemActorId(sentBy)) {
        return this.SYSTEM_AGENT_ID;
      }
      if (sentBy && this.isUuid(sentBy)) {
        return sentBy;
      }
      return null;
    }
    return null;
  }

  private enrichSysMessages(messagesList: any[]): any[] {
    return messagesList
      .filter(
        (m) => m.senderType === 'system' || (m.metadata as any)?.personalReply,
      )
      .map((m) => ({
        ...m,
        addedByAgentId:
          m.addedByAgentId ?? (m.metadata as any)?.addedByAgentId ?? null,
      }));
  }

  private ensureAgentEntry(
    agentsMap: Record<string, any>,
    agentId: string,
    name?: string | null,
    role?: string | null,
  ) {
    if (agentsMap[agentId]) return agentsMap[agentId];

    const display =
      agentId === this.SYSTEM_AGENT_ID
        ? { agentName: 'System', role: 'system' }
        : { agentName: name || 'Unknown Agent', role: role || 'agent' };

    agentsMap[agentId] = {
      agentId,
      agentName: display.agentName,
      role: display.role,
      messagesSentCount: 0,
      messagesReceivedCount: 0,
      messageLeadsCount: 0,
      remindersCount: 0,
      reminderLeadsCount: 0,
      customerTouchesCount: 0,
      leadsInteractedCount: 0,
      updatesCount: 0,
      personalReplyLoggedCount: 0,
      personalReplyNoteCount: 0,
      personalReplyNoNoteCount: 0,
      repliedInInboxCount: 0,
      guideAndResumeCount: 0,
      aiResumedCount: 0,
      tasksAssignedCount: 0,
      tasksCompletedCount: 0,
      tasksHumanCompletedCount: 0,
      tasksAutoClosedCount: 0,
      tasksQueueClosedCount: 0,
      tasksOpenCount: 0,
      tasksOverdueOpenCount: 0,
      tasksCompletedLateCount: 0,
      avgTaskResponseMinutes: null as number | null,
      ...emptyAdvancedMetrics(),
      assignedLeadsCount: 0,
      visitsDoneCount: 0,
      readyToVisitCount: 0,
      lostLeadsCount: 0,
      recordingsAttachedCount: 0,
      internalNotesUpdatedCount: 0,
      activeTimeMinutes: 0,
      lastActivityAt: null as Date | null,
    };
    return agentsMap[agentId];
  }

  private bumpTaskStat(
    agentsMap: Record<string, any>,
    pendingTaskStats: Record<string, any>,
    agentId: string | null | undefined,
    field: string,
    amount = 1,
  ) {
    if (!agentId || agentId === this.SYSTEM_AGENT_ID) return;
    if (agentsMap[agentId]) {
      agentsMap[agentId][field] += amount;
      return;
    }
    if (!pendingTaskStats[agentId]) {
      pendingTaskStats[agentId] = {
        tasksAssignedCount: 0,
        tasksCompletedCount: 0,
        tasksHumanCompletedCount: 0,
        tasksAutoClosedCount: 0,
        tasksQueueClosedCount: 0,
        tasksOpenCount: 0,
        tasksOverdueOpenCount: 0,
        tasksCompletedLateCount: 0,
        taskResponseTotalMinutes: 0,
        taskResponseSampleCount: 0,
      };
    }
    pendingTaskStats[agentId][field] += amount;
  }

  private readonly AGENT_ACTION_REASONS = new Set([
    'personal_ack',
    'agent_replied',
    'guide_and_resume',
    'ai_resumed',
  ]);

  private mapTaskLogEventType(completedReason: string | null | undefined): string {
    if (completedReason && this.AGENT_ACTION_REASONS.has(completedReason)) {
      return completedReason;
    }
    if (isSystemTaskChurn(completedReason)) {
      return 'system_task_churn';
    }
    if (isAutoTaskClosure(completedReason)) {
      return 'auto_closed';
    }
    return 'task_completed';
  }

  private ensureAdvanced(agent: any): any {
    if (!agent.peakHours) {
      Object.assign(agent, emptyAdvancedMetrics());
    }
    return agent;
  }

  private bumpChannelTouch(agent: any, channel?: string | null) {
    const a = this.ensureAdvanced(agent);
    const key = resolveChannel(channel);
    a.channelTouches[key]++;
  }

  private bumpPeakHour(agent: any, timestamp: Date | string | null | undefined) {
    if (!timestamp) return;
    const a = this.ensureAdvanced(agent);
    a.peakHours[istHour(timestamp)]++;
    const day = istDate(timestamp);
    a.activityByDay[day] = (a.activityByDay[day] || 0) + 1;
  }

  private async applyAdvancedMetrics(
    organizationId: string,
    from: Date,
    to: Date,
    agentsMap: Record<string, any>,
    totals: Record<string, any>,
    statsUserIds: Set<string>,
    scopeAgentId?: string,
    scopeAllowedUserIds?: string[],
  ) {
    const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'] as const;
    const orgAdvanced = emptyAdvancedMetrics();
    const pendingAdvanced: Record<string, AdvancedAgentMetrics> = {};
    const actorOn = (col: any) =>
      this.scopeUserCol(col, scopeAgentId, scopeAllowedUserIds);
    const messageActor = this.scopeMessageActor(
      scopeAgentId,
      scopeAllowedUserIds,
    );

    const ensureAdv = (agentId: string | null | undefined): AdvancedAgentMetrics | null => {
      if (!agentId) return null;
      if (agentId === this.SYSTEM_AGENT_ID) {
        this.ensureAgentEntry(agentsMap, this.SYSTEM_AGENT_ID, 'System', 'system');
        return this.ensureAdvanced(agentsMap[this.SYSTEM_AGENT_ID]);
      }
      statsUserIds.add(agentId);
      if (agentsMap[agentId]) {
        return this.ensureAdvanced(agentsMap[agentId]);
      }
      if (!pendingAdvanced[agentId]) {
        pendingAdvanced[agentId] = emptyAdvancedMetrics();
      }
      return pendingAdvanced[agentId];
    };

    const taskRows = await this.db.db
      .select({
        id: tasks.id,
        assignedToId: tasks.assignedToId,
        taskType: tasks.taskType,
        source: tasks.source,
        status: tasks.status,
        createdAt: tasks.createdAt,
        completedAt: tasks.completedAt,
        dueAt: tasks.dueAt,
        metadata: tasks.metadata,
        completedReason: tasks.completedReason,
        leadId: tasks.leadId,
        conversationId: tasks.conversationId,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          isNull(tasks.deletedAt),
          actorOn(tasks.assignedToId),
        ),
      );

    const firstResponseTotals: Record<string, { sum: number; n: number }> = {};

    for (const row of taskRows) {
      const agentId = row.assignedToId;
      const adv = ensureAdv(agentId);
      const bucket = taskTypeBucket(row.taskType);
      const inCreatedRange =
        row.createdAt && row.createdAt >= from && row.createdAt < to;
      const isDone = row.status === 'done';
      const inCompletedRange =
        isDone &&
        row.completedAt &&
        row.completedAt >= from &&
        row.completedAt < to;
      const isOpen = (OPEN_TASK_STATUSES as readonly string[]).includes(row.status);

      if (adv && inCreatedRange) {
        adv.tasksByType[bucket].assigned++;
        if (row.taskType === 'escalation_follow_up') {
          adv.escalationsAssignedCount++;
        }
      }
      if (adv && inCompletedRange) {
        adv.tasksByType[bucket].completed++;
        if (
          row.taskType === 'escalation_follow_up' &&
          isHumanTaskCompletion(row.completedReason)
        ) {
          adv.escalationsCompletedCount++;
        }
        if (row.taskType === 'escalation_follow_up') {
          const pausedRaw = (row.metadata as any)?.pausedAt;
          if (pausedRaw && row.completedAt && agentId) {
            const pausedMs = new Date(pausedRaw).getTime();
            const doneMs = new Date(row.completedAt).getTime();
            const mins = (doneMs - pausedMs) / 60000;
            if (Number.isFinite(mins) && mins >= 0 && mins <= 7 * 24 * 60) {
              if (!firstResponseTotals[agentId]) {
                firstResponseTotals[agentId] = { sum: 0, n: 0 };
              }
              firstResponseTotals[agentId].sum += mins;
              firstResponseTotals[agentId].n++;
            }
          }
        }
        if (row.conversationId) {
          this.bumpChannelTouch(adv, (row.metadata as any)?.channel);
        }
        this.bumpPeakHour(adv, row.completedAt);
      }
      if (adv && isOpen) {
        adv.tasksByType[bucket].open++;
        if (row.taskType === 'escalation_follow_up') {
          adv.escalationsPendingCount++;
        }
        if (row.source === 'stale_reminder') {
          adv.staleTasksOpenCount++;
        }
      }
    }

    const assignHistory = await this.db.db
      .select({
        leadId: leadActivities.leadId,
        performedById: leadActivities.performedById,
        createdAt: leadActivities.createdAt,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          inArray(leadActivities.type, ['assignment', 'lead_assigned']),
          isNotNull(leadActivities.leadId),
          actorOn(leadActivities.performedById),
        ),
      )
      .orderBy(leadActivities.createdAt);

    const seenFirstAssignByLead = new Set<string>();
    for (const row of assignHistory) {
      if (!row.leadId) continue;
      const inRange =
        row.createdAt && row.createdAt >= from && row.createdAt < to;
      const isReassignment = seenFirstAssignByLead.has(row.leadId);
      seenFirstAssignByLead.add(row.leadId);

      if (!inRange || !isReassignment) continue;

      const adv = ensureAdv(this.normalizeReportAgentId(row.performedById));
      if (adv) {
        adv.reassignmentCount++;
        this.bumpPeakHour(adv, row.createdAt);
      }
    }

    const touchMessages = await this.db.db
      .select({
        senderType: messages.senderType,
        sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
        assignedUserId: conversations.assignedUserId,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
        conversationId: messages.conversationId,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(messages.organizationId, organizationId),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
          isNull(messages.deletedAt),
          inArray(messages.senderType, ['user', 'ai']),
          eq(messages.isInternal, false),
          messageActor,
        ),
      );

    for (const row of touchMessages) {
      const agentId = this.resolveMessageActorId(
        row.senderType,
        row.sentBy,
        row.assignedUserId,
      );
      const adv = ensureAdv(agentId);
      if (!adv) continue;
      this.bumpChannelTouch(adv, (row.metadata as any)?.channel);
      this.bumpPeakHour(adv, row.createdAt);
    }

    const activityPeakRows = await this.db.db
      .select({
        performedById: leadActivities.performedById,
        createdAt: leadActivities.createdAt,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          isNotNull(leadActivities.performedById),
          actorOn(leadActivities.performedById),
        ),
      );

    for (const row of activityPeakRows) {
      const adv = ensureAdv(this.normalizeReportAgentId(row.performedById));
      if (adv) {
        this.bumpPeakHour(adv, row.createdAt);
      }
    }

    const ackTasks = await this.db.db
      .select({
        assignedToId: tasks.assignedToId,
        leadId: tasks.leadId,
        completedAt: tasks.completedAt,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.status, 'done'),
          eq(tasks.completedReason, 'personal_ack'),
          gte(tasks.completedAt, from),
          lt(tasks.completedAt, to),
          isNull(tasks.deletedAt),
          actorOn(tasks.assignedToId),
        ),
      );

    const replyByLead = new Map<string, Date[]>();
    const replyTasks = await this.db.db
      .select({ leadId: tasks.leadId, completedAt: tasks.completedAt })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.status, 'done'),
          eq(tasks.completedReason, 'agent_replied'),
          isNull(tasks.deletedAt),
          isNotNull(tasks.leadId),
          actorOn(tasks.assignedToId),
        ),
      );

    for (const r of replyTasks) {
      if (!r.leadId || !r.completedAt) continue;
      const list = replyByLead.get(r.leadId) || [];
      list.push(r.completedAt);
      replyByLead.set(r.leadId, list);
    }

    for (const ack of ackTasks) {
      if (!ack.assignedToId || !ack.leadId || !ack.completedAt) continue;
      const adv = ensureAdv(ack.assignedToId);
      if (!adv) continue;
      const replies = replyByLead.get(ack.leadId) || [];
      const ackMs = new Date(ack.completedAt).getTime();
      const followedUp = replies.some((d) => new Date(d).getTime() >= ackMs);
      if (!followedUp) {
        adv.personalAckWithoutFollowUpCount++;
      }
      this.bumpPeakHour(adv, ack.completedAt);
    }

    for (const id of Object.keys(agentsMap)) {
      const agent = this.ensureAdvanced(agentsMap[id]);
      const pending = pendingAdvanced[id];
      if (pending) {
        agent.peakHours = mergePeakHours(agent.peakHours, pending.peakHours);
        agent.activityByDay = mergeActivityByDay(
          agent.activityByDay || {},
          pending.activityByDay,
        );
        agent.channelTouches = mergeChannelTouches(
          agent.channelTouches,
          pending.channelTouches,
        );
        agent.reassignmentCount += pending.reassignmentCount;
        agent.staleTasksOpenCount += pending.staleTasksOpenCount;
        agent.personalAckWithoutFollowUpCount +=
          pending.personalAckWithoutFollowUpCount;
        agent.escalationsAssignedCount += pending.escalationsAssignedCount;
        agent.escalationsCompletedCount += pending.escalationsCompletedCount;
        agent.escalationsPendingCount += pending.escalationsPendingCount;
        for (const key of Object.keys(agent.tasksByType) as Array<
          keyof AdvancedAgentMetrics['tasksByType']
        >) {
          agent.tasksByType[key].assigned += pending.tasksByType[key].assigned;
          agent.tasksByType[key].completed += pending.tasksByType[key].completed;
          agent.tasksByType[key].open += pending.tasksByType[key].open;
        }
      }

      if (id !== this.SYSTEM_AGENT_ID) {
        agent.taskCompletionRate = pct(
          agent.tasksHumanCompletedCount ?? agent.tasksCompletedCount,
          agent.tasksAssignedCount,
        );
        agent.slaBreachRate = pct(agent.tasksCompletedLateCount, agent.tasksHumanCompletedCount ?? agent.tasksCompletedCount);
        const fr = firstResponseTotals[id];
        agent.avgFirstResponseMinutes =
          fr && fr.n > 0 ? Math.round(fr.sum / fr.n) : null;
        const resumeActions = agent.aiResumedCount + agent.guideAndResumeCount;
        agent.aiResumeRate = pctCapped(resumeActions, agent.repliedInInboxCount);
      }

      mergeAdvancedMetricsInto(orgAdvanced, agent);
    }

    for (const id of Object.keys(pendingAdvanced)) {
      if (agentsMap[id]) continue;
      const p = pendingAdvanced[id];
      const agent = this.ensureAgentEntry(agentsMap, id);
      Object.assign(agent, p);
      agent.taskCompletionRate = pct(
        agent.tasksCompletedCount || 0,
        agent.tasksAssignedCount || 0,
      );
      agent.slaBreachRate = pct(
        agent.tasksCompletedLateCount || 0,
        agent.tasksCompletedCount || 0,
      );
      const fr = firstResponseTotals[id];
      agent.avgFirstResponseMinutes =
        fr && fr.n > 0 ? Math.round(fr.sum / fr.n) : null;
      const resumeActions = agent.aiResumedCount + agent.guideAndResumeCount;
      agent.aiResumeRate = pctCapped(resumeActions, agent.repliedInInboxCount);
      mergeAdvancedMetricsInto(orgAdvanced, p);
    }

    orgAdvanced.taskCompletionRate = pct(
      totals.tasksHumanCompletedCount ?? totals.tasksCompletedCount,
      totals.tasksAssignedCount,
    );
    orgAdvanced.slaBreachRate = pct(
      totals.tasksCompletedLateCount,
      totals.tasksHumanCompletedCount ?? totals.tasksCompletedCount,
    );
    let orgFirstSum = 0;
    let orgFirstN = 0;
    for (const fr of Object.values(firstResponseTotals)) {
      orgFirstSum += fr.sum;
      orgFirstN += fr.n;
    }
    orgAdvanced.avgFirstResponseMinutes =
      orgFirstN > 0 ? Math.round(orgFirstSum / orgFirstN) : null;
    const orgResume =
      totals.aiResumedCount + totals.guideAndResumeCount;
    orgAdvanced.aiResumeRate = pctCapped(orgResume, totals.repliedInInboxCount);

    Object.assign(totals, {
      taskCompletionRate: orgAdvanced.taskCompletionRate,
      slaBreachRate: orgAdvanced.slaBreachRate,
      avgFirstResponseMinutes: orgAdvanced.avgFirstResponseMinutes,
      aiResumeRate: orgAdvanced.aiResumeRate,
      personalAckWithoutFollowUpCount: orgAdvanced.personalAckWithoutFollowUpCount,
      reassignmentCount: orgAdvanced.reassignmentCount,
      staleTasksOpenCount: orgAdvanced.staleTasksOpenCount,
      escalationsAssignedCount: orgAdvanced.escalationsAssignedCount,
      escalationsCompletedCount: orgAdvanced.escalationsCompletedCount,
      escalationsPendingCount: orgAdvanced.escalationsPendingCount,
      channelTouches: orgAdvanced.channelTouches,
      tasksByType: orgAdvanced.tasksByType,
      peakHours: orgAdvanced.peakHours,
      activityByDay: orgAdvanced.activityByDay,
    });
  }

  /** Stage-name heuristics used when an org has no explicit "visit"/"lost" concept modelled. */
  private readonly VISIT_DONE_STAGE_RE = /visit.*done|visited|completed visit/i;
  private readonly READY_TO_VISIT_STAGE_RE = /ready.*visit|to visit|scheduled visit/i;
  private readonly LOST_STAGE_RE = /lost|dead|disqualified/i;

  /**
   * Agent accountability extensions: visit tracking, lead-stage snapshots, call
   * recordings attached, internal notes logged, and a rough active-time estimate.
   * Deliberately pragmatic — a handful of grouped SQL queries plus JS aggregation,
   * mirroring the existing patterns in this file rather than adding new schema.
   */
  private async applyAccountabilityMetrics(
    organizationId: string,
    from: Date,
    to: Date,
    agentsMap: Record<string, any>,
    totals: Record<string, any>,
    scopeAgentId?: string,
    scopeAllowedUserIds?: string[],
  ) {
    const actorOn = (col: any) =>
      this.scopeUserCol(col, scopeAgentId, scopeAllowedUserIds);
    const bump = (
      agentId: string | null | undefined,
      field:
        | 'assignedLeadsCount'
        | 'visitsDoneCount'
        | 'readyToVisitCount'
        | 'lostLeadsCount'
        | 'recordingsAttachedCount'
        | 'internalNotesUpdatedCount',
      amount: number,
    ) => {
      const normalized = this.normalizeReportAgentId(agentId);
      if (!normalized || normalized === this.SYSTEM_AGENT_ID || amount <= 0) return;
      const agent = this.ensureAgentEntry(agentsMap, normalized);
      agent[field] += amount;
      totals[field] += amount;
    };

    // 0. Current snapshot: all non-deleted leads assigned to each agent.
    const assignedLeadRows = await this.db.db
      .select({
        assignedUserId: leads.assignedUserId,
        count: sql<number>`count(*)::int`,
      })
      .from(leads)
      .where(
        and(
          eq(leads.organizationId, organizationId),
          isNull(leads.deletedAt),
          isNotNull(leads.assignedUserId),
          actorOn(leads.assignedUserId),
        ),
      )
      .groupBy(leads.assignedUserId);

    for (const row of assignedLeadRows) {
      bump(row.assignedUserId, 'assignedLeadsCount', row.count);
    }

    // 1. Stage name lookup — classify by regex once, reused for snapshot + activity queries.
    const stageRows = await this.db.db
      .select({ id: leadStages.id, name: leadStages.name })
      .from(leadStages)
      .where(eq(leadStages.organizationId, organizationId));

    const visitDoneStageIds = new Set<string>();
    const readyToVisitStageIds = new Set<string>();
    const lostStageIds = new Set<string>();
    for (const stage of stageRows) {
      const name = stage.name || '';
      if (this.VISIT_DONE_STAGE_RE.test(name)) visitDoneStageIds.add(stage.id);
      if (this.READY_TO_VISIT_STAGE_RE.test(name)) readyToVisitStageIds.add(stage.id);
      if (this.LOST_STAGE_RE.test(name)) lostStageIds.add(stage.id);
    }

    // 2. Current snapshot: leads currently sitting in a "ready to visit" / "lost" stage.
    if (readyToVisitStageIds.size > 0 || lostStageIds.size > 0) {
      const snapshotRows = await this.db.db
        .select({
          assignedUserId: leads.assignedUserId,
          stageId: leads.stageId,
          count: sql<number>`count(*)::int`,
        })
        .from(leads)
        .where(
          and(
            eq(leads.organizationId, organizationId),
            isNull(leads.deletedAt),
            isNotNull(leads.assignedUserId),
            isNotNull(leads.stageId),
            actorOn(leads.assignedUserId),
          ),
        )
        .groupBy(leads.assignedUserId, leads.stageId);

      for (const row of snapshotRows) {
        if (!row.stageId) continue;
        if (readyToVisitStageIds.has(row.stageId)) {
          bump(row.assignedUserId, 'readyToVisitCount', row.count);
        }
        if (lostStageIds.has(row.stageId)) {
          bump(row.assignedUserId, 'lostLeadsCount', row.count);
        }
      }
    }

    // 3. Visits done in range — stage_change activities landing in a "visit done" stage.
    if (visitDoneStageIds.size > 0) {
      const stageChangeCounts = await this.db.db
        .select({
          performedById: leadActivities.performedById,
          toStageId: sql<string | null>`${leadActivities.metadata}->>'toStageId'`,
          count: sql<number>`count(*)::int`,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.type, 'stage_change'),
            gte(leadActivities.createdAt, from),
            lt(leadActivities.createdAt, to),
            isNotNull(leadActivities.performedById),
            actorOn(leadActivities.performedById),
          ),
        )
        .groupBy(
          leadActivities.performedById,
          sql`${leadActivities.metadata}->>'toStageId'`,
        );

      for (const row of stageChangeCounts) {
        if (row.toStageId && visitDoneStageIds.has(row.toStageId)) {
          bump(row.performedById, 'visitsDoneCount', row.count);
        }
      }
    }

    // 4. Call recordings attached in range (importCallRecording logs a 'call' activity with mediaUrl).
    const recordingCounts = await this.db.db
      .select({
        performedById: leadActivities.performedById,
        count: sql<number>`count(*)::int`,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          eq(leadActivities.type, 'call'),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          isNotNull(leadActivities.performedById),
          actorOn(leadActivities.performedById),
          sql`${leadActivities.metadata}->>'mediaUrl' IS NOT NULL`,
        ),
      )
      .groupBy(leadActivities.performedById);

    for (const row of recordingCounts) {
      bump(row.performedById, 'recordingsAttachedCount', row.count);
    }

    // 5. Internal notes logged in range (isInternal messages authored by a human agent).
    const internalNoteCounts = await this.db.db
      .select({
        sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.organizationId, organizationId),
          eq(messages.isInternal, true),
          eq(messages.senderType, 'user'),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
          isNull(messages.deletedAt),
          scopeAgentId
            ? sql`${messages.metadata}->>'sentBy' = ${scopeAgentId}`
            : scopeAllowedUserIds?.length
              ? sql`${messages.metadata}->>'sentBy' IN (${sql.join(
                  scopeAllowedUserIds.map((id) => sql`${id}`),
                  sql`, `,
                )})`
              : undefined,
        ),
      )
      .groupBy(sql`${messages.metadata}->>'sentBy'`);

    for (const row of internalNoteCounts) {
      bump(row.sentBy, 'internalNotesUpdatedCount', row.count);
    }

    // 6. Rough active-time estimate from the peakHours histogram already computed
    // per agent (advanced metrics): each distinct active IST hour ≈ 30 active minutes.
    for (const id of Object.keys(agentsMap)) {
      if (id === this.SYSTEM_AGENT_ID) continue;
      const agent = agentsMap[id];
      const peakHours: number[] = agent.peakHours || [];
      const activeHours = peakHours.filter((v) => v > 0).length;
      agent.activeTimeMinutes = activeHours * 30;
      totals.activeTimeMinutes += agent.activeTimeMinutes;
    }
  }

  /**
   * Generic helper to locate the candidate item with the minimum absolute time difference
   * to a target completed timestamp.
   */
  private findNearestCandidate<T>(
    candidates: T[],
    getTimestamp: (item: T) => Date | null | string,
    targetTime: number,
    maxDeltaMs = 15000,
  ): T | null {
    let nearestItem: T | null = null;
    let minDelta = Infinity;

    for (const item of candidates) {
      const time = getTimestamp(item);
      if (!time) continue;
      const ms = new Date(time).getTime();
      const delta = Math.abs(ms - targetTime);
      if (delta < maxDeltaMs && delta < minDelta) {
        minDelta = delta;
        nearestItem = item;
      }
    }
    return nearestItem;
  }

  /**
   * Helper function to extract a personal reply note for a task from various sources.
   * Priority:
   * 1. leadNotes matching leadId + creator + nearest timestamp (within 15s)
   * 2. tasks.metadata candidate note fields
   * 3. messages matching conversationId + creator + nearest timestamp (within 15s)
   */
  private extractPersonalNote(
    task: {
      id: string;
      leadId: string | null;
      conversationId: string | null;
      completedAt: Date | null;
      metadata: any;
    },
    notes: any[],
    sysMessages: any[],
    actorId?: string | null,
  ): string | null {
    const completedTime = task.completedAt ? new Date(task.completedAt).getTime() : 0;
    if (!completedTime) return null;

    // 1. Check leadNotes matching leadId + actorId (if provided) + nearest time (within 15 seconds)
    if (task.leadId) {
      const matchingNotes = notes.filter(
        (n) => n.leadId === task.leadId && (!actorId || n.createdById === actorId),
      );
      const nearestNote = this.findNearestCandidate(matchingNotes, (n) => n.createdAt, completedTime);
      if (nearestNote && nearestNote.content) {
        return nearestNote.content.trim();
      }
    }

    // 2. Check task metadata candidate note fields
    if (task.metadata) {
      const noteFields = ['note', 'personalReplyNote', 'comment', 'content', 'feedback'];
      for (const field of noteFields) {
        if (
          task.metadata[field] &&
          typeof task.metadata[field] === 'string' &&
          task.metadata[field].trim()
        ) {
          return task.metadata[field].trim();
        }
      }
    }

    // 3. Check messages matching conversationId + actorId (if provided) + nearest time (within 15 seconds)
    if (task.conversationId) {
      const matchingMsgs = sysMessages.filter(
        (m) => m.conversationId === task.conversationId && (!actorId || m.addedByAgentId === actorId),
      );
      const nearestMsg = this.findNearestCandidate(matchingMsgs, (m) => m.createdAt, completedTime);
      if (nearestMsg && nearestMsg.content) {
        let content = nearestMsg.content;
        if (content.startsWith('[AGENT PERSONAL REPLY]:')) {
          content = content.replace('[AGENT PERSONAL REPLY]:', '').trim();
        }
        return content;
      }
    }

    return null;
  }

  /**
   * Helper to resolve the actor (agentId) who actually completed a task based on the Precedence Matrix.
   */
  private resolveTaskActor(
    task: {
      id: string;
      leadId: string | null;
      conversationId: string | null;
      completedAt: Date | null;
      completedReason: string | null;
      assignedToId: string | null;
    },
    notes: any[],
    sysMessages: any[],
    activities: any[],
    userMessages: any[],
  ): string | null {
    const completedTime = task.completedAt ? new Date(task.completedAt).getTime() : 0;
    if (!completedTime) {
      return task.assignedToId
        ? this.normalizeReportAgentId(task.assignedToId)
        : null;
    }

    if (task.completedReason === 'personal_ack') {
      // 1. Nearest matched note creator within 15 seconds
      if (task.leadId) {
        const matchingNotes = notes.filter((n) => n.leadId === task.leadId);
        const nearestNote = this.findNearestCandidate(matchingNotes, (n) => n.createdAt, completedTime);
        if (nearestNote?.createdById) {
          return this.normalizeReportAgentId(nearestNote.createdById);
        }
      }
      // 2. Nearest matched message with personalReply: true within 15 seconds
      if (task.conversationId) {
        const matchingMsgs = sysMessages.filter((m) => m.conversationId === task.conversationId);
        const nearestMsg = this.findNearestCandidate(matchingMsgs, (m) => m.createdAt, completedTime);
        if (nearestMsg?.addedByAgentId) {
          return this.normalizeReportAgentId(nearestMsg.addedByAgentId);
        }
      }
    } else if (task.completedReason === 'agent_replied') {
      // 1. Nearest sender of user message within 15 seconds
      if (task.conversationId) {
        const matchingUserMsgs = userMessages.filter((m) => m.conversationId === task.conversationId);
        const nearestMsg = this.findNearestCandidate(matchingUserMsgs, (m) => m.createdAt, completedTime);
        if (nearestMsg?.metadata?.sentBy) {
          return this.normalizeReportAgentId(nearestMsg.metadata.sentBy);
        }
      }
    } else if (task.completedReason === 'guide_and_resume') {
      // 1. Nearest creator of system message with source: 'agent_guidance' within 15 seconds
      if (task.conversationId) {
        const matchingSysMsgs = sysMessages.filter(
          (m) =>
            m.conversationId === task.conversationId &&
            m.senderType === 'system' &&
            m.metadata?.source === 'agent_guidance',
        );
        const nearestMsg = this.findNearestCandidate(matchingSysMsgs, (m) => m.createdAt, completedTime);
        if (nearestMsg?.metadata?.addedByUserId) {
          return this.normalizeReportAgentId(nearestMsg.metadata.addedByUserId);
        }
      }
    } else if (task.completedReason === 'ai_resumed') {
      // 1. Nearest performer of matched activity of type 'ai_resumed' within 15 seconds
      if (task.leadId) {
        const matchingActs = activities.filter((a) => a.leadId === task.leadId && a.type === 'ai_resumed');
        const nearestAct = this.findNearestCandidate(matchingActs, (a) => a.createdAt, completedTime);
        if (nearestAct?.performedById) {
          return this.normalizeReportAgentId(nearestAct.performedById);
        }
      }
    }

    // Fallback to assignedToId
    const fallback = task.assignedToId;
    return fallback ? this.normalizeReportAgentId(fallback) : null;
  }

  async getSummary(
    organizationId: string,
    from: Date,
    to: Date,
    agentId?: string,
    allowedUserIds?: string[],
    opts?: { metrics?: 'full' | 'targets' },
  ) {
    const cacheKey = [
      organizationId,
      from.toISOString(),
      to.toISOString(),
      agentId || '',
      (allowedUserIds || []).join(','),
      opts?.metrics || 'full',
    ].join(':');
    const hit = this.summaryCache.get(cacheKey);
    if (hit && Date.now() - hit.at < AgentReportsService.SUMMARY_TTL_MS) {
      return hit.value;
    }
    const value = await this.computeSummary(
      organizationId,
      from,
      to,
      agentId,
      allowedUserIds,
      opts,
    );
    this.summaryCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }

  private async computeSummary(
    organizationId: string,
    from: Date,
    to: Date,
    agentId?: string,
    allowedUserIds?: string[],
    opts?: { metrics?: 'full' | 'targets' },
  ) {
    const bufferFrom = new Date(from.getTime() - 15000);
    const bufferTo = new Date(to.getTime() + 15000);
    const targetsOnly = opts?.metrics === 'targets';
    const actorOn = (col: any) =>
      this.scopeUserCol(col, agentId, allowedUserIds);
    const messageActor = this.scopeMessageActor(agentId, allowedUserIds);

    // 1. Get active members of the organization
    const activeMembers = await this.db.db
      .select({
        userId: users.id,
        name: users.name,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          isNull(users.deletedAt),
          actorOn(organizationMemberships.userId),
        ),
      );

    // 2. Completed tasks in range — single source of truth for task metrics (assignedToId)
    const tasksCompletedInRange = await this.db.db
      .select({
        id: tasks.id,
        assignedToId: tasks.assignedToId,
        leadId: tasks.leadId,
        conversationId: tasks.conversationId,
        completedReason: tasks.completedReason,
        completedAt: tasks.completedAt,
        createdAt: tasks.createdAt,
        dueAt: tasks.dueAt,
        metadata: tasks.metadata,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.status, 'done'),
          gte(tasks.completedAt, from),
          lt(tasks.completedAt, to),
          isNull(tasks.deletedAt),
          actorOn(tasks.assignedToId),
        ),
      );

    const personalAckLeadIds = [
      ...new Set(
        tasksCompletedInRange
          .filter((t) => t.completedReason === 'personal_ack' && t.leadId)
          .map((t) => t.leadId as string),
      ),
    ];
    const personalAckConvIds = [
      ...new Set(
        tasksCompletedInRange
          .filter((t) => t.completedReason === 'personal_ack' && t.conversationId)
          .map((t) => t.conversationId as string),
      ),
    ];

    let notes: any[] = [];
    let sysMessages: any[] = [];

    if (personalAckLeadIds.length > 0) {
      notes = await this.db.db
        .select({
          leadId: leadNotes.leadId,
          createdById: leadNotes.createdById,
          content: leadNotes.content,
          createdAt: leadNotes.createdAt,
        })
        .from(leadNotes)
        .where(
          and(
            eq(leadNotes.organizationId, organizationId),
            inArray(leadNotes.leadId, personalAckLeadIds),
            gte(leadNotes.createdAt, bufferFrom),
            lt(leadNotes.createdAt, bufferTo),
          ),
        );
    }

    if (personalAckConvIds.length > 0) {
      const matchingMessages = await this.db.db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          senderType: messages.senderType,
          content: messages.content,
          isInternal: messages.isInternal,
          createdAt: messages.createdAt,
          metadata: messages.metadata,
          assignedUserId: conversations.assignedUserId,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .where(
          and(
            eq(messages.organizationId, organizationId),
            inArray(messages.conversationId, personalAckConvIds),
            gte(messages.createdAt, bufferFrom),
            lt(messages.createdAt, bufferTo),
            isNull(messages.deletedAt),
          ),
        );
      sysMessages = this.enrichSysMessages(matchingMessages);
    }

    let messagesList: any[] = [];
    let activitiesList: any[] = [];

    // 3. Build the agents map in memory
    const agentsMap: Record<string, any> = {};
    const pendingAgentStats: Record<
      string,
      {
        messagesSentCount: number;
        messagesReceivedCount: number;
        updatesCount: number;
        personalReplyLoggedCount: number;
        personalReplyNoteCount: number;
        personalReplyNoNoteCount: number;
        repliedInInboxCount: number;
        guideAndResumeCount: number;
        aiResumedCount: number;
        remindersCount: number;
      }
    > = {};
    const pendingTaskStats: Record<string, any> = {};
    const leadsByAgent: Record<string, Set<string>> = {};
    const messageLeadsByAgent: Record<string, Set<string>> = {};
    const reminderLeadsByAgent: Record<string, Set<string>> = {};
    const orgMessageLeadIds = new Set<string>();
    const orgReminderLeadIds = new Set<string>();
    const touchLead = (agentId: string | null | undefined, leadId: string | null | undefined) => {
      if (!agentId || !leadId || agentId === this.SYSTEM_AGENT_ID) return;
      if (!leadsByAgent[agentId]) leadsByAgent[agentId] = new Set();
      leadsByAgent[agentId].add(leadId);
    };
    const touchMessageLead = (
      agentId: string | null | undefined,
      leadId: string | null | undefined,
    ) => {
      if (!leadId) return;
      orgMessageLeadIds.add(leadId);
      if (!agentId || agentId === this.SYSTEM_AGENT_ID) return;
      if (!messageLeadsByAgent[agentId]) messageLeadsByAgent[agentId] = new Set();
      messageLeadsByAgent[agentId].add(leadId);
    };
    const touchReminderLead = (
      agentId: string | null | undefined,
      leadId: string | null | undefined,
    ) => {
      if (!leadId) return;
      orgReminderLeadIds.add(leadId);
      if (!agentId || agentId === this.SYSTEM_AGENT_ID) return;
      if (!reminderLeadsByAgent[agentId]) reminderLeadsByAgent[agentId] = new Set();
      reminderLeadsByAgent[agentId].add(leadId);
    };

    const ensurePendingStats = (id: string) => {
      if (!pendingAgentStats[id]) {
        pendingAgentStats[id] = {
          messagesSentCount: 0,
          messagesReceivedCount: 0,
          updatesCount: 0,
          personalReplyLoggedCount: 0,
          personalReplyNoteCount: 0,
          personalReplyNoNoteCount: 0,
          repliedInInboxCount: 0,
          guideAndResumeCount: 0,
          aiResumedCount: 0,
          remindersCount: 0,
        };
      }
      return pendingAgentStats[id];
    };

    for (const m of activeMembers) {
      this.ensureAgentEntry(agentsMap, m.userId, m.name, m.role);
    }

    // 4. Resolve task actor attributions & calculate stats
    const totals = {
      agents: 0,
      messagesSentCount: 0,
      messagesReceivedCount: 0,
      messageLeadsCount: 0,
      remindersCount: 0,
      reminderLeadsCount: 0,
      escalationsAssignedCount: 0,
      escalationsCompletedCount: 0,
      escalationsPendingCount: 0,
      customerTouchesCount: 0,
      leadsInteractedCount: 0,
      updatesCount: 0,
      personalReplyLoggedCount: 0,
      personalReplyNoteCount: 0,
      personalReplyNoNoteCount: 0,
      repliedInInboxCount: 0,
      guideAndResumeCount: 0,
      aiResumedCount: 0,
      tasksAssignedCount: 0,
      tasksCompletedCount: 0,
      tasksHumanCompletedCount: 0,
      tasksAutoClosedCount: 0,
      tasksQueueClosedCount: 0,
      tasksOpenCount: 0,
      tasksOverdueOpenCount: 0,
      tasksCompletedLateCount: 0,
      avgTaskResponseMinutes: null as number | null,
      assignedLeadsCount: 0,
      visitsDoneCount: 0,
      readyToVisitCount: 0,
      lostLeadsCount: 0,
      recordingsAttachedCount: 0,
      internalNotesUpdatedCount: 0,
      activeTimeMinutes: 0,
    };
    let orgTaskResponseTotalMinutes = 0;
    let orgTaskResponseSampleCount = 0;
    const orgLeadIds = new Set<string>();

    const lastActivityMap: Record<string, number> = {};
    const updateLastActivity = (id: string | null, time: Date | null | string) => {
      if (!id || !time) return;
      const ms = new Date(time).getTime();
      const current = lastActivityMap[id] || 0;
      if (ms > current) {
        lastActivityMap[id] = ms;
      }
    };

    const statsUserIds = new Set<string>();

    const bumpAgentStat = (
      agentId: string,
      field: keyof ReturnType<typeof ensurePendingStats>,
      amount = 1,
    ) => {
      statsUserIds.add(agentId);
      if (agentsMap[agentId]) {
        agentsMap[agentId][field] += amount;
      } else {
        ensurePendingStats(agentId)[field] += amount;
      }
    };

    for (const row of tasksCompletedInRange) {
      if (!row.assignedToId || row.assignedToId === this.SYSTEM_AGENT_ID) continue;
      const agentId = row.assignedToId;
      statsUserIds.add(agentId);
      updateLastActivity(agentId, row.completedAt);
      touchLead(agentId, row.leadId);
      if (row.leadId) orgLeadIds.add(row.leadId);

      totals.tasksQueueClosedCount++;
      this.bumpTaskStat(agentsMap, pendingTaskStats, agentId, 'tasksQueueClosedCount');

      const reason = row.completedReason;
      if (isHumanTaskCompletion(reason)) {
        totals.tasksHumanCompletedCount++;
        totals.tasksCompletedCount++;
        this.bumpTaskStat(agentsMap, pendingTaskStats, agentId, 'tasksHumanCompletedCount');
        this.bumpTaskStat(agentsMap, pendingTaskStats, agentId, 'tasksCompletedCount');
      } else if (isAutoTaskClosure(reason)) {
        totals.tasksAutoClosedCount++;
        this.bumpTaskStat(agentsMap, pendingTaskStats, agentId, 'tasksAutoClosedCount');
      }

      if (reason === 'personal_ack') {
        const note = this.extractPersonalNote(row, notes, sysMessages, agentId);
        totals.personalReplyLoggedCount++;
        bumpAgentStat(agentId, 'personalReplyLoggedCount');
        if (note) {
          totals.personalReplyNoteCount++;
          bumpAgentStat(agentId, 'personalReplyNoteCount');
        } else {
          totals.personalReplyNoNoteCount++;
          bumpAgentStat(agentId, 'personalReplyNoNoteCount');
        }
      } else if (reason === 'agent_replied') {
        totals.repliedInInboxCount++;
        bumpAgentStat(agentId, 'repliedInInboxCount');
      } else if (reason === 'guide_and_resume') {
        totals.guideAndResumeCount++;
        bumpAgentStat(agentId, 'guideAndResumeCount');
      } else if (reason === 'ai_resumed') {
        totals.aiResumedCount++;
        bumpAgentStat(agentId, 'aiResumedCount');
      }

      if (isHumanTaskCompletion(reason) && row.completedAt && row.createdAt) {
        const responseMinutes =
          (new Date(row.completedAt).getTime() - new Date(row.createdAt).getTime()) / 60000;
        if (responseMinutes >= 0) {
          orgTaskResponseTotalMinutes += responseMinutes;
          orgTaskResponseSampleCount++;
          const agent = agentsMap[agentId];
          if (agent) {
            if (agent.taskResponseTotalMinutes === undefined) {
              agent.taskResponseTotalMinutes = 0;
              agent.taskResponseSampleCount = 0;
            }
            agent.taskResponseTotalMinutes += responseMinutes;
            agent.taskResponseSampleCount++;
          } else {
            if (!pendingTaskStats[agentId]) {
              pendingTaskStats[agentId] = {
                tasksAssignedCount: 0,
                tasksCompletedCount: 0,
                tasksHumanCompletedCount: 0,
                tasksAutoClosedCount: 0,
                tasksQueueClosedCount: 0,
                tasksOpenCount: 0,
                tasksOverdueOpenCount: 0,
                tasksCompletedLateCount: 0,
                taskResponseTotalMinutes: 0,
                taskResponseSampleCount: 0,
              };
            }
            pendingTaskStats[agentId].taskResponseTotalMinutes += responseMinutes;
            pendingTaskStats[agentId].taskResponseSampleCount++;
          }
        }
      }

      if (
        isHumanTaskCompletion(reason) &&
        row.dueAt &&
        row.completedAt &&
        new Date(row.completedAt) > new Date(row.dueAt)
      ) {
        totals.tasksCompletedLateCount++;
        this.bumpTaskStat(
          agentsMap,
          pendingTaskStats,
          agentId,
          'tasksCompletedLateCount',
        );
      }
    }

    // 5. Aggregate message counts (using database group-by logic for speed)
    const msgCounts = await this.db.db
      .select({
        senderType: messages.senderType,
        sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
        assignedUserId: conversations.assignedUserId,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(messages.organizationId, organizationId),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
          isNull(messages.deletedAt),
          inArray(messages.senderType, ['user', 'ai']),
          eq(messages.isInternal, false),
          messageActor,
        ),
      )
      .groupBy(
        messages.senderType,
        sql`${messages.metadata}->>'sentBy'`,
        conversations.assignedUserId,
      );

    for (const row of msgCounts) {
      const resolvedAgentId = this.resolveMessageActorId(
        row.senderType,
        row.sentBy,
        row.assignedUserId,
      );
      if (!resolvedAgentId) continue;

      totals.messagesSentCount += row.count;
      statsUserIds.add(resolvedAgentId);
      if (agentsMap[resolvedAgentId]) {
        agentsMap[resolvedAgentId].messagesSentCount += row.count;
      } else {
        ensurePendingStats(resolvedAgentId).messagesSentCount += row.count;
      }
    }

    if (!targetsOnly) {
    // 5b. Inbound customer messages — attributed to conversation assignee
    const inboundMsgCounts = await this.db.db
      .select({
        assignedUserId: conversations.assignedUserId,
        count: sql<number>`count(*)::int`,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(messages.organizationId, organizationId),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
          isNull(messages.deletedAt),
          eq(messages.senderType, 'customer'),
          eq(messages.isInternal, false),
          actorOn(conversations.assignedUserId),
        ),
      )
      .groupBy(conversations.assignedUserId);

    for (const row of inboundMsgCounts) {
      totals.messagesReceivedCount += row.count;
      const agentId = this.normalizeReportAgentId(row.assignedUserId);
      if (!agentId || agentId === this.SYSTEM_AGENT_ID) continue;
      statsUserIds.add(agentId);
      if (agentsMap[agentId]) {
        agentsMap[agentId].messagesReceivedCount += row.count;
      } else {
        ensurePendingStats(agentId).messagesReceivedCount += row.count;
      }
    }

    // 5c. Escalation reminders (activities) — attributed via lead → conversation assignee
    const reminderRows = await this.db.db
      .select({
        leadId: leadActivities.leadId,
        assignedUserId: conversations.assignedUserId,
      })
      .from(leadActivities)
      .innerJoin(leads, eq(leadActivities.leadId, leads.id))
      .leftJoin(conversations, eq(leads.conversationId, conversations.id))
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          inArray(leadActivities.type, [
            'escalation_reminder_urgent',
            'escalation_reminder_stale',
          ]),
          isNotNull(leadActivities.leadId),
          actorOn(conversations.assignedUserId),
        ),
      );

    for (const row of reminderRows) {
      totals.remindersCount++;
      const agentId = this.normalizeReportAgentId(row.assignedUserId);
      touchReminderLead(agentId, row.leadId);
      if (agentId && agentId !== this.SYSTEM_AGENT_ID) {
        statsUserIds.add(agentId);
        if (agentsMap[agentId]) {
          agentsMap[agentId].remindersCount++;
        } else {
          ensurePendingStats(agentId).remindersCount++;
        }
      }
    }
    totals.reminderLeadsCount = orgReminderLeadIds.size;

    // 6. Aggregate activity counts (using database group-by logic for speed)
    const actCounts = await this.db.db
      .select({
        performedById: leadActivities.performedById,
        count: sql<number>`count(*)::int`,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          isNotNull(leadActivities.performedById),
          actorOn(leadActivities.performedById),
          inArray(leadActivities.type, [
            'lead_created',
            'stage_change',
            'lead_updated',
            'assignment',
            'note_added',
            'product_interest_updated',
            'lead_deleted',
            'lead_blocked',
            'ai_status_change',
            'call',
            'email',
            'meeting',
            'other',
          ]),
        ),
      )
      .groupBy(leadActivities.performedById);

    for (const row of actCounts) {
      totals.updatesCount += row.count;
      if (row.performedById) {
        const normalizedId = this.normalizeReportAgentId(row.performedById);
        if (!normalizedId) continue;
        statsUserIds.add(normalizedId);
        if (agentsMap[normalizedId]) {
          agentsMap[normalizedId].updatesCount += row.count;
        } else {
          ensurePendingStats(normalizedId).updatesCount += row.count;
        }
      }
    }

    const actLeadRows = await this.db.db
      .select({
        performedById: leadActivities.performedById,
        leadId: leadActivities.leadId,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          isNotNull(leadActivities.performedById),
          isNotNull(leadActivities.leadId),
          actorOn(leadActivities.performedById),
          inArray(leadActivities.type, [
            'lead_created',
            'stage_change',
            'lead_updated',
            'assignment',
            'note_added',
            'product_interest_updated',
            'lead_deleted',
            'lead_blocked',
            'ai_status_change',
            'call',
            'email',
            'meeting',
            'other',
          ]),
        ),
      );

    for (const row of actLeadRows) {
      const normalizedId = this.normalizeReportAgentId(row.performedById);
      touchLead(normalizedId, row.leadId);
      if (row.leadId) orgLeadIds.add(row.leadId);
    }

    const msgLeadRows = await this.db.db
      .select({
        senderType: messages.senderType,
        sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
        assignedUserId: conversations.assignedUserId,
        leadId: leads.id,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .leftJoin(leads, primaryLeadOnConversation())
      .where(
        and(
          eq(messages.organizationId, organizationId),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
          isNull(messages.deletedAt),
          inArray(messages.senderType, ['user', 'ai', 'customer']),
          eq(messages.isInternal, false),
          isNotNull(leads.id),
          messageActor,
        ),
      );

    for (const row of msgLeadRows) {
      if (row.senderType === 'customer') {
        const agentId = this.normalizeReportAgentId(row.assignedUserId);
        touchLead(agentId, row.leadId);
        touchMessageLead(agentId, row.leadId);
        if (row.leadId) orgLeadIds.add(row.leadId);
        continue;
      }
      const resolvedAgentId = this.resolveMessageActorId(
        row.senderType,
        row.sentBy,
        row.assignedUserId,
      );
      touchLead(resolvedAgentId, row.leadId);
      touchMessageLead(resolvedAgentId, row.leadId);
      if (row.leadId) orgLeadIds.add(row.leadId);
    }

    const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'] as const;
    const nowMs = Date.now();

    const tasksCreatedInRange = await this.db.db
      .select({
        assignedToId: tasks.assignedToId,
        count: sql<number>`count(*)::int`,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          gte(tasks.createdAt, from),
          lt(tasks.createdAt, to),
          isNull(tasks.deletedAt),
          actorOn(tasks.assignedToId),
        ),
      )
      .groupBy(tasks.assignedToId);

    for (const row of tasksCreatedInRange) {
      if (!row.assignedToId) continue;
      statsUserIds.add(row.assignedToId);
      totals.tasksAssignedCount += row.count;
      this.bumpTaskStat(agentsMap, pendingTaskStats, row.assignedToId, 'tasksAssignedCount', row.count);
    }

    const openTasks = await this.db.db
      .select({
        assignedToId: tasks.assignedToId,
        dueAt: tasks.dueAt,
      })
      .from(tasks)
      .where(
        and(
          eq(tasks.organizationId, organizationId),
          inArray(tasks.status, [...OPEN_TASK_STATUSES]),
          isNull(tasks.deletedAt),
          actorOn(tasks.assignedToId),
        ),
      );

    for (const row of openTasks) {
      if (!row.assignedToId) continue;
      statsUserIds.add(row.assignedToId);
      totals.tasksOpenCount++;
      this.bumpTaskStat(agentsMap, pendingTaskStats, row.assignedToId, 'tasksOpenCount');
      if (row.dueAt && row.dueAt.getTime() < nowMs) {
        totals.tasksOverdueOpenCount++;
        this.bumpTaskStat(agentsMap, pendingTaskStats, row.assignedToId, 'tasksOverdueOpenCount');
      }
    }

    if (orgTaskResponseSampleCount > 0) {
      totals.avgTaskResponseMinutes = Math.round(
        orgTaskResponseTotalMinutes / orgTaskResponseSampleCount,
      );
    }
    totals.leadsInteractedCount = orgLeadIds.size;
    totals.messageLeadsCount = orgMessageLeadIds.size;

    // Get last activity times to display (using database max timestamps)
    const lastActTimes = await this.db.db
      .select({
        performedById: leadActivities.performedById,
        maxTime: sql<Date>`max(${leadActivities.createdAt})`,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          actorOn(leadActivities.performedById),
        ),
      )
      .groupBy(leadActivities.performedById);

    const lastMsgTimes = await this.db.db
      .select({
        senderType: messages.senderType,
        sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
        assignedUserId: conversations.assignedUserId,
        maxTime: sql<Date>`max(${messages.createdAt})`,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(
        and(
          eq(messages.organizationId, organizationId),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
          isNull(messages.deletedAt),
          inArray(messages.senderType, ['user', 'ai']),
          eq(messages.isInternal, false),
          messageActor,
        ),
      )
      .groupBy(
        messages.senderType,
        sql`${messages.metadata}->>'sentBy'`,
        conversations.assignedUserId,
      );

    lastActTimes.forEach((a) => {
      const id = this.normalizeReportAgentId(a.performedById);
      updateLastActivity(id, a.maxTime);
    });
    lastMsgTimes.forEach((m) => {
      const id = this.resolveMessageActorId(
        m.senderType,
        m.sentBy,
        m.assignedUserId,
      );
      updateLastActivity(id, m.maxTime);
    });
    }

    // Resolve details for deactivated/deleted users (skip system buckets)
    const unknownIds = [...statsUserIds].filter(
      (id) => !agentsMap[id] && id !== this.SYSTEM_AGENT_ID,
    );
    if (unknownIds.length > 0) {
      const validUuidUnknownIds = unknownIds.filter((id) => this.isUuid(id));
      const unknownUsers = await this.db.db
        .select({
          id: users.id,
          name: users.name,
        })
        .from(users)
        .where(
          validUuidUnknownIds.length > 0
            ? inArray(users.id, validUuidUnknownIds)
            : sql`false`,
        );

      for (const u of unknownUsers) {
        this.ensureAgentEntry(agentsMap, u.id, u.name, 'agent');
      }

      for (const id of unknownIds) {
        if (!agentsMap[id]) {
          this.ensureAgentEntry(agentsMap, id);
        }
      }
    }

    if (statsUserIds.has(this.SYSTEM_AGENT_ID) || pendingAgentStats[this.SYSTEM_AGENT_ID]) {
      this.ensureAgentEntry(agentsMap, this.SYSTEM_AGENT_ID, 'System', 'system');
    }

    Object.keys(agentsMap).forEach((id) => {
      const pending = pendingAgentStats[id];
      if (pending) {
        agentsMap[id].messagesSentCount += pending.messagesSentCount;
        agentsMap[id].messagesReceivedCount += pending.messagesReceivedCount;
        agentsMap[id].updatesCount += pending.updatesCount;
        agentsMap[id].personalReplyLoggedCount += pending.personalReplyLoggedCount;
        agentsMap[id].personalReplyNoteCount += pending.personalReplyNoteCount;
        agentsMap[id].personalReplyNoNoteCount += pending.personalReplyNoNoteCount;
        agentsMap[id].repliedInInboxCount += pending.repliedInInboxCount;
        agentsMap[id].guideAndResumeCount += pending.guideAndResumeCount;
        agentsMap[id].aiResumedCount += pending.aiResumedCount;
        agentsMap[id].remindersCount += pending.remindersCount;
      }

      const pendingTasks = pendingTaskStats[id];
      if (pendingTasks) {
        agentsMap[id].tasksAssignedCount += pendingTasks.tasksAssignedCount;
        agentsMap[id].tasksCompletedCount += pendingTasks.tasksCompletedCount;
        agentsMap[id].tasksHumanCompletedCount += pendingTasks.tasksHumanCompletedCount || 0;
        agentsMap[id].tasksAutoClosedCount += pendingTasks.tasksAutoClosedCount || 0;
        agentsMap[id].tasksQueueClosedCount += pendingTasks.tasksQueueClosedCount || 0;
        agentsMap[id].tasksOpenCount += pendingTasks.tasksOpenCount;
        agentsMap[id].tasksOverdueOpenCount += pendingTasks.tasksOverdueOpenCount;
        agentsMap[id].tasksCompletedLateCount += pendingTasks.tasksCompletedLateCount;
        if (pendingTasks.taskResponseSampleCount > 0) {
          const existingSamples = agentsMap[id].taskResponseSampleCount || 0;
          const existingTotal = agentsMap[id].taskResponseTotalMinutes || 0;
          const totalMinutes = existingTotal + pendingTasks.taskResponseTotalMinutes;
          const totalSamples = existingSamples + pendingTasks.taskResponseSampleCount;
          agentsMap[id].taskResponseTotalMinutes = totalMinutes;
          agentsMap[id].taskResponseSampleCount = totalSamples;
        }
      }

      if (agentsMap[id].taskResponseSampleCount > 0) {
        agentsMap[id].avgTaskResponseMinutes = Math.round(
          agentsMap[id].taskResponseTotalMinutes / agentsMap[id].taskResponseSampleCount,
        );
      }
      delete agentsMap[id].taskResponseTotalMinutes;
      delete agentsMap[id].taskResponseSampleCount;

      agentsMap[id].customerTouchesCount =
        agentsMap[id].messagesSentCount +
        agentsMap[id].repliedInInboxCount +
        agentsMap[id].personalReplyLoggedCount;
      agentsMap[id].leadsInteractedCount = leadsByAgent[id]?.size ?? 0;
      agentsMap[id].messageLeadsCount = messageLeadsByAgent[id]?.size ?? 0;
      agentsMap[id].reminderLeadsCount = reminderLeadsByAgent[id]?.size ?? 0;

      const ms = lastActivityMap[id];
      agentsMap[id].lastActivityAt = ms ? new Date(ms) : null;
    });

    totals.customerTouchesCount =
      totals.messagesSentCount +
      totals.repliedInInboxCount +
      totals.personalReplyLoggedCount;

    if (!targetsOnly) {
    await this.applyAdvancedMetrics(
      organizationId,
      from,
      to,
      agentsMap,
      totals,
      statsUserIds,
      agentId,
      allowedUserIds,
    ).catch((err) => {
      this.logger.error(
        `applyAdvancedMetrics failed for org ${organizationId}: ${err?.message || err}`,
        err?.stack,
      );
      const fallback = emptyAdvancedMetrics();
      Object.assign(totals, {
        taskCompletionRate: pct(
          totals.tasksHumanCompletedCount ?? totals.tasksCompletedCount,
          totals.tasksAssignedCount,
        ),
        slaBreachRate: pct(
          totals.tasksCompletedLateCount,
          totals.tasksHumanCompletedCount ?? totals.tasksCompletedCount,
        ),
        avgFirstResponseMinutes: null,
        aiResumeRate: pctCapped(
          totals.aiResumedCount + totals.guideAndResumeCount,
          totals.repliedInInboxCount,
        ),
        personalAckWithoutFollowUpCount: fallback.personalAckWithoutFollowUpCount,
        reassignmentCount: fallback.reassignmentCount,
        staleTasksOpenCount: fallback.staleTasksOpenCount,
        escalationsAssignedCount: fallback.escalationsAssignedCount,
        escalationsCompletedCount: fallback.escalationsCompletedCount,
        escalationsPendingCount: fallback.escalationsPendingCount,
        channelTouches: fallback.channelTouches,
        tasksByType: fallback.tasksByType,
        peakHours: fallback.peakHours,
        activityByDay: fallback.activityByDay,
      });
      for (const agent of Object.values(agentsMap)) {
        if (!agent.peakHours) {
          Object.assign(agent, emptyAdvancedMetrics());
        }
        agent.taskCompletionRate = pct(
          agent.tasksHumanCompletedCount ?? agent.tasksCompletedCount,
          agent.tasksAssignedCount,
        );
        agent.slaBreachRate = pct(
          agent.tasksCompletedLateCount,
          agent.tasksHumanCompletedCount ?? agent.tasksCompletedCount,
        );
        agent.aiResumeRate = pctCapped(
          agent.aiResumedCount + agent.guideAndResumeCount,
          agent.repliedInInboxCount,
        );
      }
    });

    await this.applyAccountabilityMetrics(
      organizationId,
      from,
      to,
      agentsMap,
      totals,
      agentId,
      allowedUserIds,
    ).catch((err) => {
      this.logger.error(
        `applyAccountabilityMetrics failed for org ${organizationId}: ${err?.message || err}`,
        err?.stack,
      );
    });
    }

    totals.agents = Object.keys(agentsMap).length;

    let agentsList = Object.values(agentsMap).filter((agent) => {
      const hasActivity =
        agent.customerTouchesCount > 0 ||
        agent.messagesSentCount > 0 ||
        agent.messagesReceivedCount > 0 ||
        agent.remindersCount > 0 ||
        agent.updatesCount > 0 ||
        agent.personalReplyLoggedCount > 0 ||
        agent.repliedInInboxCount > 0 ||
        agent.guideAndResumeCount > 0 ||
        agent.aiResumedCount > 0 ||
        agent.tasksAssignedCount > 0 ||
        agent.tasksCompletedCount > 0 ||
        agent.tasksHumanCompletedCount > 0 ||
        agent.tasksAutoClosedCount > 0 ||
        agent.tasksQueueClosedCount > 0 ||
        agent.tasksOpenCount > 0 ||
        agent.leadsInteractedCount > 0 ||
        agent.escalationsAssignedCount > 0 ||
        agent.escalationsCompletedCount > 0 ||
        agent.escalationsPendingCount > 0 ||
        agent.reassignmentCount > 0 ||
        agent.staleTasksOpenCount > 0 ||
        agent.personalAckWithoutFollowUpCount > 0 ||
        !!agent.lastActivityAt;
      if (agent.agentId === this.SYSTEM_AGENT_ID) {
        return hasActivity;
      }
      return true;
    });

    agentsList.sort((a, b) => {
      if (a.agentId === this.SYSTEM_AGENT_ID) return 1;
      if (b.agentId === this.SYSTEM_AGENT_ID) return -1;
      const aTime = a.lastActivityAt ? new Date(a.lastActivityAt).getTime() : 0;
      const bTime = b.lastActivityAt ? new Date(b.lastActivityAt).getTime() : 0;
      return bTime - aTime;
    });
    if (agentId) {
      agentsList = agentsList.filter((a) => a.agentId === agentId);
    } else if (allowedUserIds?.length) {
      const allow = new Set(allowedUserIds);
      agentsList = agentsList.filter(
        (a) => a.agentId === this.SYSTEM_AGENT_ID || allow.has(a.agentId),
      );
    }

    return {
      range: { from, to },
      totals,
      agents: agentsList,
    };
  }

  /**
   * Lightweight unique-count pulse for Dashboard / team accountability.
   * Counts distinct people/leads — tagging the same chat 100 times still counts as 1.
   */
  async getTeamPulse(
    organizationId: string,
    from: Date,
    to: Date,
    agentId?: string,
    allowedUserIds?: string[],
  ) {
    const IMAGE_FILTER = sql`(
      ${messages.metadata}->>'mediaType' = 'image'
      OR COALESCE(${messages.metadata}->>'mimeType', '') LIKE 'image/%'
      OR COALESCE(${messages.metadata}->>'storageKey', '') ~* '\\.(jpe?g|png|webp|gif)$'
      OR lower(trim(${messages.content})) IN ('[image]', '[photo]', '[pic]')
    )`;

    const memberFilter =
      agentId
        ? eq(organizationMemberships.userId, agentId)
        : allowedUserIds?.length
          ? inArray(organizationMemberships.userId, allowedUserIds)
          : undefined;

    const members = await this.db.db
      .select({
        userId: users.id,
        name: users.name,
        role: organizationMemberships.role,
      })
      .from(organizationMemberships)
      .innerJoin(users, eq(organizationMemberships.userId, users.id))
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          isNull(users.deletedAt),
          memberFilter,
        ),
      );

    const actorFilter = (col: any) =>
      agentId
        ? eq(col, agentId)
        : allowedUserIds?.length
          ? inArray(col, allowedUserIds)
          : undefined;

    const photoActorFilter = agentId
      ? sql`${messages.metadata}->>'sentBy' = ${agentId}`
      : allowedUserIds?.length
        ? sql`${messages.metadata}->>'sentBy' IN (${sql.join(
            allowedUserIds.map((id) => sql`${id}`),
            sql`, `,
          )})`
        : undefined;

    const [stageRows, photoRows, taggedRows, typeRows, callRows, leadRows] =
      await Promise.all([
      this.db.db
        .select({
          agentId: leadActivities.performedById,
          count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.type, 'stage_change'),
            gte(leadActivities.createdAt, from),
            lt(leadActivities.createdAt, to),
            isNotNull(leadActivities.performedById),
            actorFilter(leadActivities.performedById),
          ),
        )
        .groupBy(leadActivities.performedById),
      this.db.db
        .select({
          agentId: sql<string | null>`${messages.metadata}->>'sentBy'`,
          people: sql<number>`count(distinct ${messages.conversationId})::int`,
          photos: sql<number>`count(distinct ${messages.id})::int`,
        })
        .from(messages)
        .where(
          and(
            eq(messages.organizationId, organizationId),
            eq(messages.senderType, 'user'),
            eq(messages.isInternal, false),
            isNull(messages.deletedAt),
            gte(messages.createdAt, from),
            lt(messages.createdAt, to),
            IMAGE_FILTER,
            photoActorFilter,
          ),
        )
        .groupBy(sql`${messages.metadata}->>'sentBy'`),
      this.db.db
        .select({
          agentId: leadActivities.performedById,
          count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.type, 'label_change'),
            gte(leadActivities.createdAt, from),
            lt(leadActivities.createdAt, to),
            isNotNull(leadActivities.performedById),
            sql`jsonb_array_length(COALESCE(${leadActivities.metadata}->'added', '[]'::jsonb)) > 0`,
            actorFilter(leadActivities.performedById),
          ),
        )
        .groupBy(leadActivities.performedById),
      this.db.db
        .select({
          agentId: leadActivities.performedById,
          count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            sql`(
              ${leadActivities.type} = 'lead_type_change'
              OR (${leadActivities.metadata} ? 'toSegmentId')
              OR (${leadActivities.metadata} ? 'fromSegmentId')
              OR ${leadActivities.description} ILIKE 'Lead type%'
            )`,
            gte(leadActivities.createdAt, from),
            lt(leadActivities.createdAt, to),
            isNotNull(leadActivities.performedById),
            actorFilter(leadActivities.performedById),
          ),
        )
        .groupBy(leadActivities.performedById),
      this.db.db
        .select({
          agentId: leadActivities.performedById,
          count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.type, 'call'),
            gte(callOccurredAtSql(), asTimestamptz(from)),
            lt(callOccurredAtSql(), asTimestamptz(to)),
            isNotNull(leadActivities.performedById),
            actorFilter(leadActivities.performedById),
          ),
        )
        .groupBy(leadActivities.performedById),
      this.db.db
        .select({
          agentId: leadActivities.performedById,
          count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            gte(leadActivities.createdAt, from),
            lt(leadActivities.createdAt, to),
            isNotNull(leadActivities.performedById),
            isNotNull(leadActivities.leadId),
            // Human activity only — exclude AI/system activity types
            sql`${leadActivities.type} NOT IN ('ai_status_change')`,
            sql`${leadActivities.type} NOT LIKE 'ai_%'`,
            actorFilter(leadActivities.performedById),
          ),
        )
        .groupBy(leadActivities.performedById),
    ]);

    const toMap = (rows: { agentId: string | null; count: number }[]) => {
      const map = new Map<string, number>();
      for (const row of rows) {
        const id = this.normalizeReportAgentId(row.agentId);
        if (!id || id === this.SYSTEM_AGENT_ID) continue;
        map.set(id, Number(row.count) || 0);
      }
      return map;
    };

    const stages = toMap(stageRows);
    const tagged = toMap(taggedRows);
    const types = toMap(typeRows);
    const calls = toMap(callRows);
    const leadsTouched = toMap(leadRows);
    const photoPeople = new Map<string, number>();
    const photoCount = new Map<string, number>();
    for (const row of photoRows) {
      const id = this.normalizeReportAgentId(row.agentId);
      if (!id || id === this.SYSTEM_AGENT_ID) continue;
      photoPeople.set(id, Number(row.people) || 0);
      photoCount.set(id, Number(row.photos) || 0);
    }

    const empty = {
      stagesChanged: 0,
      photosSent: 0,
      peopleSentPhotos: 0,
      peopleTagged: 0,
      leadTypeChanged: 0,
      calls: 0,
      totalLeads: 0,
    };

    const agents = members.map((m) => {
      const metrics = {
        stagesChanged: stages.get(m.userId) || 0,
        photosSent: photoCount.get(m.userId) || 0,
        peopleSentPhotos: photoPeople.get(m.userId) || 0,
        peopleTagged: tagged.get(m.userId) || 0,
        leadTypeChanged: types.get(m.userId) || 0,
        calls: calls.get(m.userId) || 0,
        totalLeads: leadsTouched.get(m.userId) || 0,
      };
      return {
        agentId: m.userId,
        agentName: m.name,
        role: m.role,
        ...metrics,
        score:
          metrics.stagesChanged * 3 +
          metrics.peopleTagged * 2 +
          metrics.calls * 2 +
          metrics.peopleSentPhotos +
          metrics.leadTypeChanged +
          metrics.totalLeads,
      };
    });

    agents.sort((a, b) => b.score - a.score);

    const orgTotals = { ...empty };
    for (const a of agents) {
      orgTotals.stagesChanged += a.stagesChanged;
      orgTotals.photosSent += a.photosSent;
      orgTotals.peopleSentPhotos += a.peopleSentPhotos;
      orgTotals.peopleTagged += a.peopleTagged;
      orgTotals.leadTypeChanged += a.leadTypeChanged;
      orgTotals.calls += a.calls;
      orgTotals.totalLeads += a.totalLeads;
    }

    if (agentId) {
      const one = agents[0];
      return {
        unique: true,
        range: { from, to },
        totals: one
          ? {
              stagesChanged: one.stagesChanged,
              photosSent: one.photosSent,
              peopleSentPhotos: one.peopleSentPhotos,
              peopleTagged: one.peopleTagged,
              leadTypeChanged: one.leadTypeChanged,
              calls: one.calls,
              totalLeads: one.totalLeads,
            }
          : empty,
        agents,
        agentSum: orgTotals,
      };
    }

    // Org unique is not the sum of per-agent unique (a lead can be worked by
    // two agents). Recompute org-wide DISTINCT for honest team totals.
    const [orgStage, orgTagged, orgType, orgCall, orgLead, orgPhoto] =
      await Promise.all([
        this.db.db
          .select({
            count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
          })
          .from(leadActivities)
          .where(
            and(
              eq(leadActivities.organizationId, organizationId),
              eq(leadActivities.type, 'stage_change'),
              gte(leadActivities.createdAt, from),
              lt(leadActivities.createdAt, to),
              actorFilter(leadActivities.performedById),
            ),
          ),
        this.db.db
          .select({
            count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
          })
          .from(leadActivities)
          .where(
            and(
              eq(leadActivities.organizationId, organizationId),
              eq(leadActivities.type, 'label_change'),
              gte(leadActivities.createdAt, from),
              lt(leadActivities.createdAt, to),
              sql`jsonb_array_length(COALESCE(${leadActivities.metadata}->'added', '[]'::jsonb)) > 0`,
              actorFilter(leadActivities.performedById),
            ),
          ),
        this.db.db
          .select({
            count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
          })
          .from(leadActivities)
          .where(
            and(
              eq(leadActivities.organizationId, organizationId),
              sql`(
                ${leadActivities.type} = 'lead_type_change'
                OR (${leadActivities.metadata} ? 'toSegmentId')
                OR (${leadActivities.metadata} ? 'fromSegmentId')
                OR ${leadActivities.description} ILIKE 'Lead type%'
              )`,
              gte(leadActivities.createdAt, from),
              lt(leadActivities.createdAt, to),
              isNotNull(leadActivities.performedById),
              actorFilter(leadActivities.performedById),
            ),
          ),
        this.db.db
          .select({
            count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
          })
          .from(leadActivities)
          .where(
            and(
              eq(leadActivities.organizationId, organizationId),
              eq(leadActivities.type, 'call'),
              gte(callOccurredAtSql(), asTimestamptz(from)),
              lt(callOccurredAtSql(), asTimestamptz(to)),
              isNotNull(leadActivities.performedById),
              actorFilter(leadActivities.performedById),
            ),
          ),
        this.db.db
          .select({
            count: sql<number>`count(distinct ${leadActivities.leadId})::int`,
          })
          .from(leadActivities)
          .where(
            and(
              eq(leadActivities.organizationId, organizationId),
              gte(leadActivities.createdAt, from),
              lt(leadActivities.createdAt, to),
              isNotNull(leadActivities.leadId),
              isNotNull(leadActivities.performedById),
              sql`${leadActivities.type} NOT IN ('ai_status_change')`,
              sql`${leadActivities.type} NOT LIKE 'ai_%'`,
              actorFilter(leadActivities.performedById),
            ),
          ),
        this.db.db
          .select({
            people: sql<number>`count(distinct ${messages.conversationId})::int`,
            photos: sql<number>`count(distinct ${messages.id})::int`,
          })
          .from(messages)
          .where(
            and(
              eq(messages.organizationId, organizationId),
              eq(messages.senderType, 'user'),
              eq(messages.isInternal, false),
              isNull(messages.deletedAt),
              gte(messages.createdAt, from),
              lt(messages.createdAt, to),
              IMAGE_FILTER,
              photoActorFilter,
            ),
          ),
      ]);

    const totals = {
      stagesChanged: Number(orgStage[0]?.count) || 0,
      photosSent: Number(orgPhoto[0]?.photos) || 0,
      peopleSentPhotos: Number(orgPhoto[0]?.people) || 0,
      peopleTagged: Number(orgTagged[0]?.count) || 0,
      leadTypeChanged: Number(orgType[0]?.count) || 0,
      calls: Number(orgCall[0]?.count) || 0,
      totalLeads: Number(orgLead[0]?.count) || 0,
    };

    return {
      unique: true,
      range: { from, to },
      totals,
      agents,
      agentSum: orgTotals,
    };
  }

  private countLogEvents(items: { eventType: string }[]) {
    const counts = {
      all: items.length,
      personal_ack: 0,
      agent_replied: 0,
      guide_and_resume: 0,
      ai_resumed: 0,
      message_sent: 0,
      update: 0,
      task_completed: 0,
      system_task_churn: 0,
      auto_closed: 0,
    };
    for (const item of items) {
      if (item.eventType in counts && item.eventType !== 'all') {
        counts[item.eventType as keyof Omit<typeof counts, 'all'>]++;
      }
    }
    return counts;
  }

  async getAgentLogs(
    organizationId: string,
    agentId: string,
    from: Date,
    to: Date,
    page: number = 1,
    limit: number = 25,
    eventType?: string,
  ) {
    const bufferFrom = new Date(from.getTime() - 15000);
    const bufferTo = new Date(to.getTime() + 15000);
    const isSystemAgent = agentId === this.SYSTEM_AGENT_ID;

    let agentName = 'System';
    if (!isSystemAgent) {
      const [agent] = await this.db.db
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, agentId))
        .limit(1);
      agentName = agent?.name || 'Unknown Agent';
    }

    const mappedTasks: any[] = [];
    const mappedActivities: any[] = [];
    const mappedMessages: any[] = [];

    // 1. All completed tasks assigned to this agent in range — matches summary tasksCompletedCount
    const taskWhere = isSystemAgent
      ? and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.status, 'done'),
          gte(tasks.completedAt, from),
          lt(tasks.completedAt, to),
          isNull(tasks.deletedAt),
          sql`${tasks.assignedToId} IS NULL`,
        )
      : and(
          eq(tasks.organizationId, organizationId),
          eq(tasks.status, 'done'),
          eq(tasks.assignedToId, agentId),
          gte(tasks.completedAt, from),
          lt(tasks.completedAt, to),
          isNull(tasks.deletedAt),
        );

    const tasksRows = await this.db.db
      .select({
        id: tasks.id,
        completedReason: tasks.completedReason,
        completedAt: tasks.completedAt,
        leadId: tasks.leadId,
        conversationId: tasks.conversationId,
        taskType: tasks.taskType,
        metadata: tasks.metadata,
        assignedToId: tasks.assignedToId,
        leadName: leads.name,
        customerPhone: leads.phone,
      })
      .from(tasks)
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .where(taskWhere);

    const allLeadIds = [...new Set(tasksRows.map((t) => t.leadId).filter(Boolean))] as string[];
    const allConvIds = [...new Set(tasksRows.map((t) => t.conversationId).filter(Boolean))] as string[];

    let notes: any[] = [];
    let sysMessages: any[] = [];

    if (allLeadIds.length > 0) {
      notes = await this.db.db
        .select({
          leadId: leadNotes.leadId,
          createdById: leadNotes.createdById,
          content: leadNotes.content,
          createdAt: leadNotes.createdAt,
        })
        .from(leadNotes)
        .where(
          and(
            eq(leadNotes.organizationId, organizationId),
            inArray(leadNotes.leadId, allLeadIds),
            gte(leadNotes.createdAt, bufferFrom),
            lt(leadNotes.createdAt, bufferTo),
          ),
        );
    }

    if (allConvIds.length > 0) {
      const matchingMessages = await this.db.db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          senderType: messages.senderType,
          content: messages.content,
          isInternal: messages.isInternal,
          createdAt: messages.createdAt,
          metadata: messages.metadata,
          assignedUserId: conversations.assignedUserId,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .where(
          and(
            eq(messages.organizationId, organizationId),
            inArray(messages.conversationId, allConvIds),
            gte(messages.createdAt, bufferFrom),
            lt(messages.createdAt, bufferTo),
            isNull(messages.deletedAt),
          ),
        );

      sysMessages = this.enrichSysMessages(matchingMessages);
    }

    for (const row of tasksRows) {
      const logEventType = this.mapTaskLogEventType(row.completedReason);
      let personalReplyNote = null;
      if (row.completedReason === 'personal_ack') {
        personalReplyNote = this.extractPersonalNote(
          row,
          notes,
          sysMessages,
          row.assignedToId,
        );
      }

      mappedTasks.push({
        eventId: `task:${row.id}`,
        eventType: logEventType,
        timestamp: row.completedAt,
        leadId: row.leadId,
        leadName: row.leadName || 'Unknown Lead',
        conversationId: row.conversationId,
        customerPhone: row.customerPhone || '',
        taskId: row.id,
        taskType: row.taskType,
        completedReason: row.completedReason,
        personalReplyNote,
        metadata: row.metadata || {},
      });
    }

    // 2. Lead activities — matches summary updatesCount
    if (!isSystemAgent) {
      const actRows = await this.db.db
        .select({
          id: leadActivities.id,
          type: leadActivities.type,
          description: leadActivities.description,
          createdAt: leadActivities.createdAt,
          leadId: leadActivities.leadId,
          metadata: leadActivities.metadata,
          leadName: leads.name,
          customerPhone: leads.phone,
          conversationId: leads.conversationId,
        })
        .from(leadActivities)
        .leftJoin(leads, eq(leadActivities.leadId, leads.id))
        .where(
          and(
            eq(leadActivities.organizationId, organizationId),
            eq(leadActivities.performedById, agentId),
            gte(leadActivities.createdAt, from),
            lt(leadActivities.createdAt, to),
            inArray(leadActivities.type, [
              'lead_created',
              'stage_change',
              'lead_updated',
              'assignment',
              'note_added',
              'product_interest_updated',
              'lead_deleted',
              'lead_blocked',
              'ai_status_change',
              'call',
              'email',
              'meeting',
              'other',
            ]),
          ),
        );

      for (const row of actRows) {
        mappedActivities.push({
          eventId: `activity:${row.id}`,
          eventType: 'update',
          timestamp: row.createdAt,
          leadId: row.leadId,
          leadName: row.leadName || 'Unknown Lead',
          conversationId: row.conversationId,
          customerPhone: row.customerPhone || '',
          taskId: null,
          taskType: null,
          completedReason: null,
          personalReplyNote: null,
          metadata: {
            activityType: row.type,
            description: row.description,
            ...(row.metadata || {}),
          },
        });
      }
    }

    // 3. Outbound messages — same resolveMessageActorId attribution as summary
    const outboundRows = await this.db.db
      .select({
        id: messages.id,
        senderType: messages.senderType,
        createdAt: messages.createdAt,
        content: messages.content,
        metadata: messages.metadata,
        conversationId: messages.conversationId,
        assignedUserId: conversations.assignedUserId,
        customerPhone: conversations.customerPhone,
        leadId: leads.id,
        leadName: leads.name,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .leftJoin(leads, primaryLeadOnConversation())
      .where(
        and(
          eq(messages.organizationId, organizationId),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
          isNull(messages.deletedAt),
          eq(messages.isInternal, false),
          inArray(messages.senderType, ['user', 'ai']),
        ),
      );

    for (const row of outboundRows) {
      const sentBy = (row.metadata as any)?.sentBy as string | null | undefined;
      const resolvedAgentId = this.resolveMessageActorId(
        row.senderType,
        sentBy,
        row.assignedUserId,
      );
      const normalizedActorId = resolvedAgentId
        ? this.normalizeReportAgentId(resolvedAgentId)
        : null;
      if (normalizedActorId !== agentId) continue;

      mappedMessages.push({
        eventId: `message:${row.id}`,
        eventType: 'message_sent',
        timestamp: row.createdAt,
        leadId: row.leadId,
        leadName: row.leadName || 'Unknown Lead',
        conversationId: row.conversationId,
        customerPhone: row.customerPhone || '',
        taskId: null,
        taskType: null,
        completedReason: null,
        personalReplyNote: null,
        metadata: {
          senderType: row.senderType,
          content: row.content,
          sentBy,
          ...(row.metadata || {}),
        },
      });
    }

    // Merge and stable sort
    const allItems = [...mappedTasks, ...mappedActivities, ...mappedMessages];
    allItems.sort((a, b) => {
      const timeA = a.timestamp ? new Date(a.timestamp).getTime() : 0;
      const timeB = b.timestamp ? new Date(b.timestamp).getTime() : 0;
      const safeA = Number.isFinite(timeA) ? timeA : 0;
      const safeB = Number.isFinite(timeB) ? timeB : 0;
      if (safeB !== safeA) {
        return safeB - safeA;
      }
      return b.eventId.localeCompare(a.eventId);
    });

    const eventCounts = this.countLogEvents(allItems);
    const filteredItems =
      eventType && eventType !== 'all'
        ? allItems.filter((item) => item.eventType === eventType)
        : allItems;

    const total = filteredItems.length;
    const start = (page - 1) * limit;
    const end = start + limit;
    const items = filteredItems.slice(start, end);

    return {
      agent: { id: agentId, name: agentName },
      pagination: { page, limit, total },
      eventCounts,
      items,
    };
  }

  private heatmapBucketExpr(
    timestamp:
      | SQL
      | typeof leadActivities.createdAt
      | typeof messages.createdAt
      | typeof tasks.completedAt,
    granularity: HeatmapGranularity,
  ) {
    // Inline literal: this expression is used in SELECT and GROUP BY (a bound param would differ).
    const istWall = sql`(${timestamp} AT TIME ZONE ${sqlTzLiteral(currentOrgTimezone())})`;
    switch (granularity) {
      case 'hourly':
        return sql<string>`to_char(date_trunc('hour', ${istWall}), 'YYYY-MM-DD"T"HH24:00')`;
      case 'daily':
        return sql<string>`to_char(date_trunc('day', ${istWall}), 'YYYY-MM-DD')`;
      case 'weekly':
        return sql<string>`to_char(date_trunc('week', ${istWall}), 'YYYY-MM-DD')`;
      case 'monthly':
        return sql<string>`to_char(date_trunc('month', ${istWall}), 'YYYY-MM')`;
    }
  }

  private actorFilter(
    column:
      | typeof leadActivities.performedById
      | typeof agentPhoneCallEvents.userId
      | typeof tasks.assignedToId,
    agentId?: string,
    allowedUserIds?: string[],
  ) {
    if (agentId) return eq(column, agentId);
    if (allowedUserIds?.length) return inArray(column, allowedUserIds);
    return undefined;
  }

  /**
   * Calls / stage / type / notes / messages KPIs + a time heatmap.
   * CRM calls = lead_activities type=call. Non-CRM = phone ledger.
   * Calls = CRM + Non-CRM. Incoming comes from the ledger; the rest
   * of each parent is outgoing so the rows always add up.
   */
  async getActivityDashboard(
    organizationId: string,
    from: Date,
    to: Date,
    opts?: {
      agentId?: string;
      allowedUserIds?: string[];
      granularity?: string;
      minDurationSeconds?: number | null;
    },
  ) {
    const agentId = opts?.agentId;
    const allowedUserIds = opts?.allowedUserIds;
    const minDurationSeconds =
      opts?.minDurationSeconds != null && opts.minDurationSeconds > 0
        ? opts.minDurationSeconds
        : null;
    const autoGranularity = resolveHeatmapGranularity(from, to);
    const granularity = resolveHeatmapGranularity(from, to, opts?.granularity);
    const activityActor = this.actorFilter(
      leadActivities.performedById,
      agentId,
      allowedUserIds,
    );
    const activityOccurredAt = activityOccurredAtSql();
    const activityBucket = this.heatmapBucketExpr(
      activityOccurredAt,
      granularity,
    );
    const phoneCallOccurredAt = phoneCallOccurredAtSql();
    const phoneCallBucket = this.heatmapBucketExpr(
      phoneCallOccurredAt,
      granularity,
    );
    const messageBucket = this.heatmapBucketExpr(messages.createdAt, granularity);
    const taskBucket = this.heatmapBucketExpr(tasks.completedAt, granularity);

    const activityWhere = and(
      eq(leadActivities.organizationId, organizationId),
      inArray(leadActivities.type, [...ACTIVITY_DASHBOARD_TYPES]),
      gte(activityOccurredAt, asTimestamptz(from)),
      lt(activityOccurredAt, asTimestamptz(to)),
      isNotNull(leadActivities.performedById),
      activityActor,
      minDurationSeconds
        ? or(
            sql`${leadActivities.type} is distinct from 'call'`,
            callDurationAtLeastSql(minDurationSeconds),
          )
        : undefined,
    );

    const phoneCallActor = this.actorFilter(
      agentPhoneCallEvents.userId,
      agentId,
      allowedUserIds,
    );
    const phoneCallWhere = and(
      eq(agentPhoneCallEvents.organizationId, organizationId),
      gte(phoneCallOccurredAt, asTimestamptz(from)),
      lt(phoneCallOccurredAt, asTimestamptz(to)),
      phoneCallActor,
      minDurationSeconds
        ? gte(agentPhoneCallEvents.durationSeconds, minDurationSeconds)
        : undefined,
      recordingLedgerOnlySql(),
    );

    const messageWhere = and(
      eq(messages.organizationId, organizationId),
      gte(messages.createdAt, from),
      lt(messages.createdAt, to),
      isNull(messages.deletedAt),
      eq(messages.senderType, 'user'),
      eq(messages.isInternal, false),
    );

    const allowedIdSql = allowedUserIds?.length
      ? sql.join(
          allowedUserIds.map((id) => sql`${id}`),
          sql`, `,
        )
      : null;

    const messageActorSql = agentId
      ? sql`${messages.metadata}->>'sentBy' = ${agentId}`
      : allowedIdSql
        ? sql`${messages.metadata}->>'sentBy' IN (${allowedIdSql})`
        : undefined;

    const messageWhereScoped = and(messageWhere, messageActorSql);
    const skipOrgMessageCount = Boolean(agentId || allowedUserIds?.length);

    // Inbox "internal notes" are messages (isInternal), not lead_activities.note_added.
    // Agents add notes from chat — counting only note_added made Priyanka look like 0.
    const internalNoteWhere = and(
      eq(messages.organizationId, organizationId),
      gte(messages.createdAt, from),
      lt(messages.createdAt, to),
      isNull(messages.deletedAt),
      eq(messages.senderType, 'user'),
      eq(messages.isInternal, true),
      sql`coalesce(${messages.metadata}->>'isCallRecording', 'false') <> 'true'`,
    );
    const internalNoteActorSql = agentId
      ? sql`${messages.metadata}->>'sentBy' = ${agentId}`
      : allowedIdSql
        ? sql`${messages.metadata}->>'sentBy' IN (${allowedIdSql})`
        : undefined;
    const internalNoteWhereScoped = and(internalNoteWhere, internalNoteActorSql);

    const [
      perAgentActivity,
      orgActivity,
      activityHeatmapRows,
      perAgentMessages,
      orgMessages,
      members,
      messageUniqueByBucket,
      filteredMessageTotals,
      perAgentInternalNotes,
      orgInternalNotes,
      internalNoteHeatmapRows,
      phoneCallLedgerRows,
    ] = await Promise.all([
      this.db.db
        .select({
          type: leadActivities.type,
          agentId: leadActivities.performedById,
          total: sql<number>`count(*)::int`,
          uniqueLeads: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(activityWhere)
        .groupBy(leadActivities.type, leadActivities.performedById),
      this.db.db
        .select({
          type: leadActivities.type,
          total: sql<number>`count(*)::int`,
          uniqueLeads: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(activityWhere)
        .groupBy(leadActivities.type),
      this.db.db
        .select({
          type: leadActivities.type,
          bucket: activityBucket,
          total: sql<number>`count(*)::int`,
          uniqueLeads: sql<number>`count(distinct ${leadActivities.leadId})::int`,
        })
        .from(leadActivities)
        .where(activityWhere)
        .groupBy(leadActivities.type, activityBucket),
      this.db.db
        .select({
          senderType: messages.senderType,
          sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
          assignedUserId: conversations.assignedUserId,
          total: sql<number>`count(distinct ${messages.id})::int`,
          uniqueLeads: sql<number>`count(distinct ${leads.id})::int`,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .leftJoin(leads, primaryLeadOnConversation())
        .where(messageWhereScoped)
        .groupBy(
          messages.senderType,
          sql`${messages.metadata}->>'sentBy'`,
          conversations.assignedUserId,
        ),
      skipOrgMessageCount
        ? Promise.resolve([] as { total: number; uniqueLeads: number }[])
        : this.db.db
            .select({
              total: sql<number>`count(distinct ${messages.id})::int`,
              uniqueLeads: sql<number>`count(distinct ${leads.id})::int`,
            })
            .from(messages)
            .innerJoin(conversations, eq(messages.conversationId, conversations.id))
            .leftJoin(leads, primaryLeadOnConversation())
            .where(messageWhere),
      this.db.db
        .select({
          userId: users.id,
          name: users.name,
          role: organizationMemberships.role,
        })
        .from(organizationMemberships)
        .innerJoin(users, eq(organizationMemberships.userId, users.id))
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            isNull(users.deletedAt),
            agentId
              ? eq(organizationMemberships.userId, agentId)
              : allowedUserIds?.length
                ? inArray(organizationMemberships.userId, allowedUserIds)
                : undefined,
          ),
        ),
      this.db.db
        .select({
          bucket: messageBucket,
          uniqueLeads: sql<number>`count(distinct ${leads.id})::int`,
          total: sql<number>`count(distinct ${messages.id})::int`,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .leftJoin(leads, primaryLeadOnConversation())
        .where(messageWhereScoped)
        .groupBy(messageBucket),
      skipOrgMessageCount
        ? this.db.db
            .select({
              total: sql<number>`count(distinct ${messages.id})::int`,
              uniqueLeads: sql<number>`count(distinct ${leads.id})::int`,
            })
            .from(messages)
            .innerJoin(
              conversations,
              eq(messages.conversationId, conversations.id),
            )
            .leftJoin(leads, primaryLeadOnConversation())
            .where(messageWhereScoped)
        : Promise.resolve([] as { total: number; uniqueLeads: number }[]),
      this.db.db
        .select({
          sentBy: sql<string | null>`${messages.metadata}->>'sentBy'`,
          total: sql<number>`count(distinct ${messages.id})::int`,
          uniqueLeads: sql<number>`count(distinct ${leads.id})::int`,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .leftJoin(leads, primaryLeadOnConversation())
        .where(internalNoteWhereScoped)
        .groupBy(sql`${messages.metadata}->>'sentBy'`),
      this.db.db
        .select({
          total: sql<number>`count(distinct ${messages.id})::int`,
          uniqueLeads: sql<number>`count(distinct ${leads.id})::int`,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .leftJoin(leads, primaryLeadOnConversation())
        .where(internalNoteWhereScoped),
      this.db.db
        .select({
          bucket: messageBucket,
          total: sql<number>`count(distinct ${messages.id})::int`,
          uniqueLeads: sql<number>`count(distinct ${leads.id})::int`,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .leftJoin(leads, primaryLeadOnConversation())
        .where(internalNoteWhereScoped)
        .groupBy(messageBucket),
      this.db.db
        .select({
          userId: agentPhoneCallEvents.userId,
          bucket: phoneCallBucket,
          isCrm: agentPhoneCallEvents.isCrm,
          direction: agentPhoneCallEvents.direction,
          total: sql<number>`count(*)::int`,
        })
        .from(agentPhoneCallEvents)
        .where(phoneCallWhere)
        .groupBy(
          agentPhoneCallEvents.userId,
          phoneCallBucket,
          agentPhoneCallEvents.isCrm,
          agentPhoneCallEvents.direction,
        ),
    ]);

    const agentsMap: Record<
      string,
      ActivityKpis & { agentId: string; agentName: string; role: string }
    > = {};
    const ensure = (id: string, name?: string | null, role?: string | null) => {
      if (!id || id === this.SYSTEM_AGENT_ID) return null;
      if (!agentsMap[id]) {
        const member = members.find((m) => m.userId === id);
        agentsMap[id] = {
          agentId: id,
          agentName: name || member?.name || 'Unknown Agent',
          role: role || member?.role || 'agent',
          ...emptyActivityKpis(),
        };
      } else if (name && agentsMap[id].agentName === 'Unknown Agent') {
        agentsMap[id].agentName = name;
      }
      return agentsMap[id];
    };

    for (const m of members) {
      ensure(m.userId, m.name, m.role);
    }

    for (const row of perAgentActivity) {
      const id = this.normalizeReportAgentId(row.agentId);
      if (!id || id === this.SYSTEM_AGENT_ID) continue;
      if (allowedUserIds?.length && !allowedUserIds.includes(id) && id !== agentId) {
        continue;
      }
      const agent = ensure(id);
      if (agent) applyActivityTypeCounts(agent, row.type, row.total, row.uniqueLeads);
    }

    const messageAllowed = (id: string | null) => {
      if (!id || id === this.SYSTEM_AGENT_ID) return false;
      if (agentId) return id === agentId;
      if (allowedUserIds?.length) return allowedUserIds.includes(id);
      return true;
    };

    for (const row of perAgentInternalNotes) {
      const id = this.normalizeReportAgentId(row.sentBy);
      if (!messageAllowed(id)) continue;
      const agent = ensure(id as string);
      if (!agent) continue;
      agent.notesAddedCount += Number(row.total) || 0;
      agent.uniqueNoteLeadsCount += Number(row.uniqueLeads) || 0;
    }

    for (const row of perAgentMessages) {
      const resolved = this.resolveMessageActorId(
        row.senderType,
        row.sentBy,
        row.assignedUserId,
      );
      if (!messageAllowed(resolved)) continue;
      const agent = ensure(resolved as string);
      if (!agent) continue;
      agent.messagesCount += Number(row.total) || 0;
      agent.uniqueMessageLeadsCount += Number(row.uniqueLeads) || 0;
    }

    const totals = emptyActivityKpis();
    if (agentId) {
      const one = agentsMap[agentId];
      if (one) {
        totals.callsCount = one.callsCount;
        totals.uniqueCallLeadsCount = one.uniqueCallLeadsCount;
        totals.crmCallsCount = one.crmCallsCount;
        totals.crmIncomingCallsCount = one.crmIncomingCallsCount;
        totals.crmOutgoingCallsCount = one.crmOutgoingCallsCount;
        totals.nonCrmCallsCount = one.nonCrmCallsCount;
        totals.stageChangesCount = one.stageChangesCount;
        totals.uniqueStageChangeLeadsCount = one.uniqueStageChangeLeadsCount;
        totals.leadTypeChangesCount = one.leadTypeChangesCount;
        totals.uniqueLeadTypeChangeLeadsCount = one.uniqueLeadTypeChangeLeadsCount;
        totals.tagChangesCount = one.tagChangesCount;
        totals.uniqueTagLeadsCount = one.uniqueTagLeadsCount;
        totals.notesAddedCount = one.notesAddedCount;
        totals.uniqueNoteLeadsCount = one.uniqueNoteLeadsCount;
        totals.messagesCount = one.messagesCount;
        totals.uniqueMessageLeadsCount = one.uniqueMessageLeadsCount;
      }
    } else {
      for (const row of orgActivity) {
        applyActivityTypeCounts(totals, row.type, row.total, row.uniqueLeads);
      }
      totals.messagesCount = Number(orgMessages[0]?.total) || 0;
      totals.uniqueMessageLeadsCount = Number(orgMessages[0]?.uniqueLeads) || 0;
      totals.notesAddedCount += Number(orgInternalNotes[0]?.total) || 0;
      totals.uniqueNoteLeadsCount += Number(orgInternalNotes[0]?.uniqueLeads) || 0;
    }

    const bucketMap = new Map<string, ReturnType<typeof emptyHeatmapBucket>>();
    for (const key of enumerateHeatmapBuckets(from, to, granularity)) {
      bucketMap.set(key, emptyHeatmapBucket(key));
    }
    for (const row of activityHeatmapRows) {
      const key = row.bucket;
      if (!key) continue;
      if (!bucketMap.has(key)) bucketMap.set(key, emptyHeatmapBucket(key));
      applyActivityTypeCounts(
        bucketMap.get(key)!,
        row.type,
        row.total,
        row.uniqueLeads,
      );
    }

    for (const row of messageUniqueByBucket) {
      const key = row.bucket;
      if (!key) continue;
      if (!bucketMap.has(key)) bucketMap.set(key, emptyHeatmapBucket(key));
      const bucket = bucketMap.get(key)!;
      bucket.messagesCount = Number(row.total) || 0;
      bucket.uniqueMessageLeadsCount = Number(row.uniqueLeads) || 0;
    }

    for (const row of internalNoteHeatmapRows) {
      const key = row.bucket;
      if (!key) continue;
      if (!bucketMap.has(key)) bucketMap.set(key, emptyHeatmapBucket(key));
      const bucket = bucketMap.get(key)!;
      bucket.notesAddedCount += Number(row.total) || 0;
      bucket.uniqueNoteLeadsCount += Number(row.uniqueLeads) || 0;
    }

    for (const row of phoneCallLedgerRows) {
      const slice = {
        isCrm: row.isCrm,
        direction: row.direction,
        total: Number(row.total) || 0,
      };
      applyPhoneCallLedgerCounts(totals, slice);
      const agentKey = this.normalizeReportAgentId(row.userId);
      if (agentKey && agentKey !== this.SYSTEM_AGENT_ID) {
        const agent = ensure(agentKey);
        if (agent) applyPhoneCallLedgerCounts(agent, slice);
      }
      const key = row.bucket;
      if (!key) continue;
      if (!bucketMap.has(key)) bucketMap.set(key, emptyHeatmapBucket(key));
      applyPhoneCallLedgerCounts(bucketMap.get(key)!, slice);
    }

    finalizeCallHierarchy(totals);
    for (const agent of Object.values(agentsMap)) {
      finalizeCallHierarchy(agent);
    }
    for (const bucket of bucketMap.values()) {
      finalizeCallHierarchy(bucket);
    }
    if (agentId && agentsMap[agentId]) {
      const one = agentsMap[agentId];
      totals.callsCount = one.callsCount;
      totals.crmCallsCount = one.crmCallsCount;
      totals.crmIncomingCallsCount = one.crmIncomingCallsCount;
      totals.crmOutgoingCallsCount = one.crmOutgoingCallsCount;
      totals.nonCrmCallsCount = one.nonCrmCallsCount;
      totals.nonCrmIncomingCallsCount = one.nonCrmIncomingCallsCount;
      totals.nonCrmOutgoingCallsCount = one.nonCrmOutgoingCallsCount;
      totals.uniqueCallLeadsCount = one.uniqueCallLeadsCount;
    }

    if (agentId || allowedUserIds?.length) {
      totals.messagesCount = Number(filteredMessageTotals[0]?.total) || 0;
      totals.uniqueMessageLeadsCount =
        Number(filteredMessageTotals[0]?.uniqueLeads) || 0;
    }

    const heatmap = Array.from(bucketMap.values()).sort((a, b) =>
      a.key.localeCompare(b.key),
    );

    const { start: targetDayStart, end: targetDayEnd } = istInclusiveDayRange(
      from,
      to,
    );
    const weekOverlapStart = istWeekMonday(targetDayStart);

    const targetUserFilter = agentId
      ? eq(agentWorkTargets.userId, agentId)
      : allowedUserIds?.length
        ? inArray(agentWorkTargets.userId, allowedUserIds)
        : undefined;

    const humanReasons = [...HUMAN_TASK_COMPLETION_REASONS];
    const taskActorFilter = agentId
      ? eq(tasks.assignedToId, agentId)
      : allowedUserIds?.length
        ? inArray(tasks.assignedToId, allowedUserIds)
        : undefined;
    const taskWhere = and(
      eq(tasks.organizationId, organizationId),
      eq(tasks.status, 'done'),
      gte(tasks.completedAt, from),
      lt(tasks.completedAt, to),
      isNull(tasks.deletedAt),
      inArray(tasks.completedReason, humanReasons),
      taskActorFilter,
    );

    const [targetRows, perAgentHumanTasks, orgHumanTasks, humanTaskHeatmapRows] =
      await Promise.all([
      this.db.db
        .select({
          userId: agentWorkTargets.userId,
          metric: agentWorkTargets.metric,
          periodType: agentWorkTargets.periodType,
          periodStart: agentWorkTargets.periodStart,
          targetValue: agentWorkTargets.targetValue,
          committedValue: agentWorkTargets.committedValue,
          assignedValue: agentWorkTargets.assignedValue,
        })
        .from(agentWorkTargets)
        .where(
          and(
            eq(agentWorkTargets.organizationId, organizationId),
            or(
              and(
                eq(agentWorkTargets.periodType, 'day'),
                gte(agentWorkTargets.periodStart, targetDayStart),
                lte(agentWorkTargets.periodStart, targetDayEnd),
              ),
              and(
                eq(agentWorkTargets.periodType, 'week'),
                gte(agentWorkTargets.periodStart, weekOverlapStart),
                lte(agentWorkTargets.periodStart, targetDayEnd),
              ),
            ),
            targetUserFilter,
          ),
        ),
      this.db.db
        .select({
          agentId: tasks.assignedToId,
          total: sql<number>`count(*)::int`,
          uniqueLeads: sql<number>`count(distinct ${tasks.leadId})::int`,
        })
        .from(tasks)
        .where(taskWhere)
        .groupBy(tasks.assignedToId),
      this.db.db
        .select({
          total: sql<number>`count(*)::int`,
          uniqueLeads: sql<number>`count(distinct ${tasks.leadId})::int`,
        })
        .from(tasks)
        .where(taskWhere),
      this.db.db
        .select({
          bucket: taskBucket,
          total: sql<number>`count(*)::int`,
          uniqueLeads: sql<number>`count(distinct ${tasks.leadId})::int`,
        })
        .from(tasks)
        .where(taskWhere)
        .groupBy(taskBucket),
    ]);

    const targetSums = aggregateWorkTargetsByMetric(targetRows);
    const withActual = (metric: string, actual: number) => {
      const slice = targetSums[metric]
        ? { ...targetSums[metric], actual }
        : { ...emptyWorkTargetSlice(), actual };
      return slice;
    };

    for (const row of targetRows) {
      if (row.periodType !== 'day') continue;
      applyDailyWorkTargetToHeatmap(
        heatmap,
        granularity,
        String(row.periodStart || '').slice(0, 10),
        row.metric,
        goalFromWorkTargetRow(row),
      );
    }

    for (const row of perAgentHumanTasks) {
      const id = this.normalizeReportAgentId(row.agentId);
      if (!id || !messageAllowed(id)) continue;
      const agent = ensure(id);
      if (!agent) continue;
      agent.tasksCompletedCount += Number(row.total) || 0;
      agent.uniqueTaskLeadsCount += Number(row.uniqueLeads) || 0;
    }

    if (agentId) {
      const one = agentsMap[agentId];
      if (one) {
        totals.tasksCompletedCount = one.tasksCompletedCount;
        totals.uniqueTaskLeadsCount = one.uniqueTaskLeadsCount;
      }
    } else {
      totals.tasksCompletedCount = Number(orgHumanTasks[0]?.total) || 0;
      totals.uniqueTaskLeadsCount = Number(orgHumanTasks[0]?.uniqueLeads) || 0;
    }

    for (const row of humanTaskHeatmapRows) {
      const key = row.bucket;
      if (!key) continue;
      if (!bucketMap.has(key)) bucketMap.set(key, emptyHeatmapBucket(key));
      const bucket = bucketMap.get(key)!;
      bucket.tasksCompletedCount += Number(row.total) || 0;
      bucket.uniqueTaskLeadsCount += Number(row.uniqueLeads) || 0;
    }

    let journal: Awaited<
      ReturnType<PhoneCallEventsService['summarizeJournal']>
    > = {
      callsDialedCount: 0,
      agentConfirmedCount: 0,
      callGap: {},
      recordingFoundCount: 0,
      recordingNotFoundCount: 0,
      recordingFromGroupCount: 0,
      byAgent: new Map(),
    };
    try {
      journal = await this.phoneCallEvents.summarizeJournal(
        organizationId,
        from,
        to,
        { agentId, allowedUserIds },
      );
    } catch (err: any) {
      this.logger.warn(
        `call-log journal summary skipped: ${err?.message || err}`,
      );
    }
    for (const [userId, row] of journal.byAgent) {
      const agent = ensure(userId);
      if (!agent) continue;
      Object.assign(agent, {
        callsDialedCount: row.callsDialedCount,
        agentConfirmedCount: row.agentConfirmedCount,
        callGap: row.callGap,
        recordingFoundCount: row.recordingFoundCount,
        recordingNotFoundCount: row.recordingNotFoundCount,
        recordingFromGroupCount: row.recordingFromGroupCount,
      });
    }

    const agents = Object.values(agentsMap)
      .filter((a) => {
        return (
          Number((a as { callsDialedCount?: number }).callsDialedCount) > 0 ||
          a.callsCount > 0 ||
          a.crmCallsCount > 0 ||
          a.nonCrmCallsCount > 0 ||
          a.tasksCompletedCount > 0 ||
          a.stageChangesCount > 0 ||
          a.leadTypeChangesCount > 0 ||
          a.tagChangesCount > 0 ||
          a.notesAddedCount > 0 ||
          a.messagesCount > 0
        );
      })
      .sort(
        (a, b) =>
          Number((b as { callsDialedCount?: number }).callsDialedCount || 0) +
          b.callsCount +
          b.messagesCount -
          (Number((a as { callsDialedCount?: number }).callsDialedCount || 0) +
            a.callsCount +
            a.messagesCount),
      )
      .map((a) => ({
        ...a,
        callsDialedCount:
          Number((a as { callsDialedCount?: number }).callsDialedCount) || 0,
        agentConfirmedCount:
          Number((a as { agentConfirmedCount?: number }).agentConfirmedCount) ||
          0,
        callGap:
          (a as { callGap?: Record<string, number> }).callGap || {},
        recordingFoundCount:
          Number((a as { recordingFoundCount?: number }).recordingFoundCount) ||
          0,
        recordingNotFoundCount:
          Number(
            (a as { recordingNotFoundCount?: number }).recordingNotFoundCount,
          ) || 0,
        recordingFromGroupCount:
          Number(
            (a as { recordingFromGroupCount?: number }).recordingFromGroupCount,
          ) || 0,
      }));

    return {
      range: { from, to },
      granularity,
      autoGranularity,
      totals: {
        ...totals,
        incomingCallsCount:
          totals.crmIncomingCallsCount + totals.nonCrmIncomingCallsCount,
        outgoingCallsCount:
          totals.crmOutgoingCallsCount + totals.nonCrmOutgoingCallsCount,
        callsDialedCount: journal.callsDialedCount,
        agentConfirmedCount: journal.agentConfirmedCount,
        callGap: journal.callGap,
        recordingFoundCount: journal.recordingFoundCount,
        recordingNotFoundCount: journal.recordingNotFoundCount,
        recordingFromGroupCount: journal.recordingFromGroupCount,
        targets: {
          periodType: targetDayStart === targetDayEnd ? 'day' : 'range',
          periodStart: targetDayStart,
          periodEnd: targetDayEnd,
          calls: withActual('calls', totals.callsCount),
          tasksCompleted: withActual(
            'tasks_completed',
            totals.tasksCompletedCount,
          ),
          leadsContacted: withActual(
            'leads_contacted',
            totals.uniqueCallLeadsCount,
          ),
          messagesSent: withActual('messages_sent', totals.messagesCount),
        },
      },
      agents,
      heatmap,
    };
  }

  /**
   * Resolve the "when did this call happen" instant for analytics.
   * Prefer OEM filename stamp (device-local wall clock as IST) over metadata
   * calledAt, which older mobile builds often stored as naive/UTC-shifted.
   */
  private resolveCallActivityAt(
    meta: Record<string, unknown>,
    createdAt: Date,
  ): Date {
    const fileName =
      typeof meta.fileName === 'string' ? meta.fileName : null;
    if (fileName) {
      const m = fileName.match(/(?:^|_)(\d{8})_(\d{6})(?:\D|$)/);
      if (m) {
        const y = m[1].slice(0, 4);
        const mo = m[1].slice(4, 6);
        const d = m[1].slice(6, 8);
        const hh = m[2].slice(0, 2);
        const mm = m[2].slice(2, 4);
        const ss = m[2].slice(4, 6);
        // The phone's wall clock — the org's timezone.
        const asIst = zonedWallToUtc(+y, +mo, +d, +hh, +mm, currentOrgTimezone(), +ss);
        if (!Number.isNaN(asIst.getTime())) return asIst;
      }
    }
    if (
      typeof meta.calledAt === 'string' &&
      !Number.isNaN(new Date(meta.calledAt).getTime())
    ) {
      return new Date(meta.calledAt);
    }
    return createdAt;
  }

  /**
   * Cheap per-agent counts for the daily-target progress poll.
   * Group-by SQL only — does not load full getSummary / call rows.
   */
  async getWorkTargetActuals(
    organizationId: string,
    from: Date,
    to: Date,
    agentId?: string,
  ): Promise<{
    agents: Array<{
      agentId: string;
      tasksHumanCompletedCount: number;
      messagesSentCount: number;
      callsCount: number;
      leadsContactedCount: number;
    }>;
  }> {
    const actorOn = (col: any) =>
      agentId ? eq(col, agentId) : undefined;
    const messageActor = this.scopeMessageActor(agentId);
    const humanReasons = [...HUMAN_TASK_COMPLETION_REASONS];
    const actorExpr = sql<string>`CASE
      WHEN ${messages.senderType} = 'ai' THEN ${conversations.assignedUserId}::text
      ELSE ${messages.metadata}->>'sentBy'
    END`;

    const [taskRows, msgRows, callRows] = await Promise.all([
      this.db.db
        .select({
          agentId: tasks.assignedToId,
          n: sql<number>`count(*)::int`,
        })
        .from(tasks)
        .where(
          and(
            eq(tasks.organizationId, organizationId),
            eq(tasks.status, 'done'),
            gte(tasks.completedAt, from),
            lt(tasks.completedAt, to),
            isNull(tasks.deletedAt),
            inArray(tasks.completedReason, humanReasons),
            actorOn(tasks.assignedToId),
          ),
        )
        .groupBy(tasks.assignedToId),
      this.db.db
        .select({
          agentId: actorExpr,
          n: sql<number>`count(*)::int`,
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .where(
          and(
            eq(messages.organizationId, organizationId),
            gte(messages.createdAt, from),
            lt(messages.createdAt, to),
            isNull(messages.deletedAt),
            inArray(messages.senderType, ['user', 'ai']),
            eq(messages.isInternal, false),
            messageActor,
          ),
        )
        .groupBy(actorExpr),
      this.db.db
        .select({
          agentId: agentPhoneCallEvents.userId,
          n: sql<number>`count(*)::int`,
          leads: sql<number>`count(distinct ${agentPhoneCallEvents.leadId})::int`,
        })
        .from(agentPhoneCallEvents)
        .where(and(
          eq(agentPhoneCallEvents.organizationId, organizationId),
          eq(agentPhoneCallEvents.isCrm, true),
          gte(sql`coalesce(${agentPhoneCallEvents.startedAt}, ${agentPhoneCallEvents.calledAt})`, asTimestamptz(from)),
          lt(sql`coalesce(${agentPhoneCallEvents.startedAt}, ${agentPhoneCallEvents.calledAt})`, asTimestamptz(to)),
          physicalConnectedCallSql(),
          actorOn(agentPhoneCallEvents.userId),
        ))
        .groupBy(agentPhoneCallEvents.userId),
    ]);

    const byId = new Map<
      string,
      {
        agentId: string;
        tasksHumanCompletedCount: number;
        messagesSentCount: number;
        callsCount: number;
        leadsContactedCount: number;
      }
    >();
    const ensure = (id: string | null | undefined) => {
      if (!id || id === this.SYSTEM_AGENT_ID) return null;
      let row = byId.get(id);
      if (!row) {
        row = {
          agentId: id,
          tasksHumanCompletedCount: 0,
          messagesSentCount: 0,
          callsCount: 0,
          leadsContactedCount: 0,
        };
        byId.set(id, row);
      }
      return row;
    };
    for (const row of taskRows) {
      const agent = ensure(row.agentId);
      if (agent) agent.tasksHumanCompletedCount += Number(row.n || 0);
    }
    for (const row of msgRows) {
      const agent = ensure(row.agentId);
      if (agent) agent.messagesSentCount += Number(row.n || 0);
    }
    for (const row of callRows) {
      const agent = ensure(row.agentId);
      if (agent) {
        agent.callsCount += Number(row.n || 0);
        agent.leadsContactedCount += Number(row.leads || 0);
      }
    }
    return { agents: [...byId.values()] };
  }

  /**
   * Agent-wise call activity / recording metrics for the Calls dashboard.
   * - callsCount: all lead_activities type=call dated by metadata.calledAt
   *   (not import/createdAt — folder backfills must not inflate "today")
   * - leadsContactedCount: distinct leads with at least one call (regardless of recordings)
   * - recordingsCount: those with metadata.mediaUrl (playable audio)
   * - peakHours / byDay: IST activity for heatmaps + day comparison
   */
  async getCallsSummary(
    organizationId: string,
    from: Date,
    to: Date,
    agentId?: string,
    allowedUserIds?: string[],
    minDurationSeconds?: number | null,
  ) {
    const conditions = [
      eq(leadActivities.organizationId, organizationId),
      eq(leadActivities.type, 'call'),
      gte(callOccurredAtSql(), asTimestamptz(from)),
      lt(callOccurredAtSql(), asTimestamptz(to)),
      isNotNull(leadActivities.performedById),
    ];
    if (agentId) {
      conditions.push(eq(leadActivities.performedById, agentId));
    } else if (allowedUserIds?.length) {
      conditions.push(inArray(leadActivities.performedById, allowedUserIds));
    }
    if (minDurationSeconds != null && minDurationSeconds > 0) {
      conditions.push(callDurationAtLeastSql(minDurationSeconds));
    }

    const rows = await this.db.db
      .select({
        id: leadActivities.id,
        leadId: leadActivities.leadId,
        agentId: leadActivities.performedById,
        agentName: users.name,
        createdAt: leadActivities.createdAt,
        metadata: leadActivities.metadata,
      })
      .from(leadActivities)
      .leftJoin(users, eq(leadActivities.performedById, users.id))
      .where(and(...conditions));

    type AgentAgg = {
      agentId: string;
      agentName: string;
      callsCount: number;
      leadsContacted: Set<string>;
      recordingsCount: number;
      totalDurationSeconds: number;
      timedCallsCount: number;
    };

    const byAgent = new Map<string, AgentAgg>();
    const allLeadsContacted = new Set<string>();
    const peakHours = Array.from({ length: 24 }, () => 0);
    const byDayMap = new Map<
      string,
      {
        day: string;
        callsCount: number;
        recordingsCount: number;
        totalDurationSeconds: number;
        timedCallsCount: number;
        agentCounts: Map<string, { name: string; count: number }>;
      }
    >();

    const resolveDuration = (meta: Record<string, unknown>): number | null => {
      const raw = meta.durationSeconds;
      if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
        return Math.round(raw);
      }
      if (typeof raw === 'string' && raw.trim() && !Number.isNaN(Number(raw))) {
        return Math.round(Number(raw));
      }
      const started =
        typeof meta.startedAt === 'string' ? new Date(meta.startedAt) : null;
      const ended =
        typeof meta.endedAt === 'string'
          ? new Date(meta.endedAt)
          : typeof meta.calledAt === 'string'
            ? new Date(meta.calledAt)
            : null;
      if (
        started &&
        ended &&
        !Number.isNaN(started.getTime()) &&
        !Number.isNaN(ended.getTime()) &&
        ended.getTime() >= started.getTime()
      ) {
        const secs = Math.round((ended.getTime() - started.getTime()) / 1000);
        if (secs >= 0 && secs <= 6 * 60 * 60) return secs;
      }
      return null;
    };

    for (const row of rows) {
      const agentKey = row.agentId as string;
      const agentName = row.agentName || 'Unknown Agent';
      const meta =
        row.metadata && typeof row.metadata === 'object'
          ? (row.metadata as Record<string, unknown>)
          : {};
      const hasRecording =
        typeof meta.mediaUrl === 'string' && meta.mediaUrl.length > 0;
      const durationSeconds = resolveDuration(meta);
      const at = this.resolveCallActivityAt(meta, row.createdAt);
      const leadId = row.leadId as string | null;

      let agg = byAgent.get(agentKey);
      if (!agg) {
        agg = {
          agentId: agentKey,
          agentName,
          callsCount: 0,
          leadsContacted: new Set<string>(),
          recordingsCount: 0,
          totalDurationSeconds: 0,
          timedCallsCount: 0,
        };
        byAgent.set(agentKey, agg);
      }
      agg.callsCount += 1;
      if (leadId) {
        agg.leadsContacted.add(leadId);
        allLeadsContacted.add(leadId);
      }
      if (hasRecording) agg.recordingsCount += 1;
      if (durationSeconds != null) {
        agg.totalDurationSeconds += durationSeconds;
        agg.timedCallsCount += 1;
      }

      peakHours[istHour(at)] += 1;

      const day = istDate(at);
      let dayAgg = byDayMap.get(day);
      if (!dayAgg) {
        dayAgg = {
          day,
          callsCount: 0,
          recordingsCount: 0,
          totalDurationSeconds: 0,
          timedCallsCount: 0,
          agentCounts: new Map(),
        };
        byDayMap.set(day, dayAgg);
      }
      dayAgg.callsCount += 1;
      if (hasRecording) dayAgg.recordingsCount += 1;
      if (durationSeconds != null) {
        dayAgg.totalDurationSeconds += durationSeconds;
        dayAgg.timedCallsCount += 1;
      }
      const agentDay = dayAgg.agentCounts.get(agentKey) || {
        name: agentName,
        count: 0,
      };
      agentDay.count += 1;
      dayAgg.agentCounts.set(agentKey, agentDay);
    }

    const agents = Array.from(byAgent.values())
      .map((a) => ({
        agentId: a.agentId,
        agentName: a.agentName,
        callsCount: a.callsCount,
        leadsContactedCount: a.leadsContacted.size,
        recordingsCount: a.recordingsCount,
        totalDurationSeconds: a.totalDurationSeconds,
        avgDurationSeconds:
          a.timedCallsCount > 0
            ? Math.round(a.totalDurationSeconds / a.timedCallsCount)
            : null,
        timedCallsCount: a.timedCallsCount,
        nonCrmCallsCount: 0,
        incomingCallsCount: 0,
        outgoingCallsCount: 0,
      }))
      .sort((a, b) => b.callsCount - a.callsCount);

    const byDay = Array.from(byDayMap.values())
      .map((d) => {
        let topAgentId: string | null = null;
        let topAgentName: string | null = null;
        let topCount = 0;
        for (const [id, info] of d.agentCounts) {
          if (info.count > topCount) {
            topCount = info.count;
            topAgentId = id;
            topAgentName = info.name;
          }
        }
        return {
          day: d.day,
          callsCount: d.callsCount,
          recordingsCount: d.recordingsCount,
          totalDurationSeconds: d.totalDurationSeconds,
          avgDurationSeconds:
            d.timedCallsCount > 0
              ? Math.round(d.totalDurationSeconds / d.timedCallsCount)
              : null,
          topAgentId,
          topAgentName,
          topAgentCalls: topCount,
        };
      })
      .sort((a, b) => a.day.localeCompare(b.day));

    const totals = agents.reduce(
      (acc, a) => {
        acc.callsCount += a.callsCount;
        acc.recordingsCount += a.recordingsCount;
        acc.totalDurationSeconds += a.totalDurationSeconds;
        acc.timedCallsCount += a.timedCallsCount;
        return acc;
      },
      {
        callsCount: 0,
        leadsContactedCount: allLeadsContacted.size,
        recordingsCount: 0,
        agentsWithCalls: agents.length,
        totalDurationSeconds: 0,
        timedCallsCount: 0,
        avgDurationSeconds: null as number | null,
        nonCrmCallsCount: 0,
        incomingCallsCount: 0,
        outgoingCallsCount: 0,
        connectedCallsCount: 0,
        notConnectedCallsCount: 0,
        uniquePhonesCount: 0,
        crmWithoutRecordingCount: 0,
        journalCallsCount: 0,
      },
    );
    totals.avgDurationSeconds =
      totals.timedCallsCount > 0
        ? Math.round(totals.totalDurationSeconds / totals.timedCallsCount)
        : null;
    totals.crmWithoutRecordingCount = Math.max(
      0,
      totals.callsCount - totals.recordingsCount,
    );

    // Direction + non-CRM from the unified phone-call events ledger.
    try {
      const eventCounts = await this.phoneCallEvents.summarizeCounts(
        organizationId,
        from,
        to,
        { agentId, allowedUserIds, minDurationSeconds },
      );
      totals.nonCrmCallsCount = eventCounts.nonCrmCallsCount;
      totals.incomingCallsCount = eventCounts.incomingCallsCount;
      totals.outgoingCallsCount = eventCounts.outgoingCallsCount;
      for (const agent of agents) {
        const extra = eventCounts.byAgent.get(agent.agentId);
        if (!extra) continue;
        agent.nonCrmCallsCount = extra.nonCrmCallsCount;
        agent.incomingCallsCount = extra.incomingCallsCount;
        agent.outgoingCallsCount = extra.outgoingCallsCount;
      }
      // Include agents who only have non-CRM events (no lead_activities yet).
      for (const [uid, extra] of eventCounts.byAgent) {
        if (byAgent.has(uid)) continue;
        if (
          extra.nonCrmCallsCount === 0 &&
          extra.incomingCallsCount === 0 &&
          extra.outgoingCallsCount === 0
        ) {
          continue;
        }
        const [userRow] = await this.db.db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, uid))
          .limit(1);
        agents.push({
          agentId: uid,
          agentName: userRow?.name || 'Unknown Agent',
          callsCount: 0,
          leadsContactedCount: 0,
          recordingsCount: 0,
          totalDurationSeconds: 0,
          avgDurationSeconds: null,
          timedCallsCount: 0,
          nonCrmCallsCount: extra.nonCrmCallsCount,
          incomingCallsCount: extra.incomingCallsCount,
          outgoingCallsCount: extra.outgoingCallsCount,
        });
        totals.agentsWithCalls = agents.length;
      }
      agents.sort(
        (a, b) =>
          b.callsCount + b.nonCrmCallsCount - (a.callsCount + a.nonCrmCallsCount),
      );
    } catch (err: any) {
      this.logger.warn(
        `phone-call-events summary skipped: ${err?.message || err}`,
      );
    }

    try {
      const dispositions = await this.phoneCallEvents.summarizeDispositions(
        organizationId,
        from,
        to,
        { agentId, allowedUserIds, minDurationSeconds },
      );
      totals.journalCallsCount = dispositions.journalCallsCount;
      totals.connectedCallsCount = dispositions.connectedCallsCount;
      totals.notConnectedCallsCount = dispositions.notConnectedCallsCount;
      totals.uniquePhonesCount = dispositions.uniquePhonesCount;
      const applyJournalAgent = (agent: (typeof agents)[number], extra: any) => {
        (agent as any).connectedCallsCount = extra.connectedCallsCount;
        (agent as any).notConnectedCallsCount = extra.notConnectedCallsCount;
        (agent as any).uniquePhonesCount = extra.uniquePhonesCount;
        (agent as any).journalCallsCount = extra.journalCallsCount;
        (agent as any).crmWithoutRecordingCount = extra.crmWithoutRecordingCount;
        agent.nonCrmCallsCount = extra.nonCrmCallsCount;
        agent.incomingCallsCount = extra.incomingCallsCount;
        agent.outgoingCallsCount = extra.outgoingCallsCount;
        agent.leadsContactedCount = extra.leadsContactedCount;
        agent.recordingsCount = extra.recordingsCount;
        agent.totalDurationSeconds = extra.totalDurationSeconds;
        agent.timedCallsCount = extra.timedCallsCount;
        agent.avgDurationSeconds =
          extra.timedCallsCount > 0
            ? Math.round(extra.totalDurationSeconds / extra.timedCallsCount)
            : null;
      };
      if (dispositions.journalCallsCount > 0) {
        totals.incomingCallsCount = dispositions.incomingCallsCount;
        totals.outgoingCallsCount = dispositions.outgoingCallsCount;
        totals.nonCrmCallsCount = dispositions.nonCrmCallsCount;
        totals.callsCount = dispositions.crmCallsCount;
        totals.recordingsCount = dispositions.recordingsCount;
        totals.crmWithoutRecordingCount = dispositions.crmWithoutRecordingCount;
        totals.totalDurationSeconds = dispositions.totalDurationSeconds;
        totals.timedCallsCount = dispositions.timedCallsCount;
        totals.avgDurationSeconds =
          dispositions.timedCallsCount > 0
            ? Math.round(
                dispositions.totalDurationSeconds / dispositions.timedCallsCount,
              )
            : null;
        totals.leadsContactedCount = [...dispositions.byAgent.values()].reduce(
          (n, extra) => n + extra.leadsContactedCount,
          0,
        );
      }
      for (const agent of agents) {
        const extra = dispositions.byAgent.get(agent.agentId);
        if (!extra) {
          if (dispositions.journalCallsCount > 0) {
            (agent as any).journalCallsCount = 0;
            agent.nonCrmCallsCount = 0;
            agent.incomingCallsCount = 0;
            agent.outgoingCallsCount = 0;
            agent.leadsContactedCount = 0;
            agent.recordingsCount = 0;
            agent.totalDurationSeconds = 0;
            agent.timedCallsCount = 0;
            agent.avgDurationSeconds = null;
          }
          continue;
        }
        applyJournalAgent(agent, extra);
      }
      for (const [uid, extra] of dispositions.byAgent) {
        if (agents.some((a) => a.agentId === uid)) continue;
        if (extra.journalCallsCount <= 0) continue;
        const [userRow] = await this.db.db
          .select({ id: users.id, name: users.name })
          .from(users)
          .where(eq(users.id, uid))
          .limit(1);
        const row = {
          agentId: uid,
          agentName: userRow?.name || 'Unknown Agent',
          callsCount: extra.crmCallsCount,
          leadsContactedCount: extra.leadsContactedCount,
          recordingsCount: extra.recordingsCount,
          totalDurationSeconds: extra.totalDurationSeconds,
          avgDurationSeconds:
            extra.timedCallsCount > 0
              ? Math.round(extra.totalDurationSeconds / extra.timedCallsCount)
              : null,
          timedCallsCount: extra.timedCallsCount,
          nonCrmCallsCount: extra.nonCrmCallsCount,
          incomingCallsCount: extra.incomingCallsCount,
          outgoingCallsCount: extra.outgoingCallsCount,
        };
        applyJournalAgent(row, extra);
        agents.push(row);
      }
      if (dispositions.journalCallsCount > 0) {
        // Drop CRM-only leftover rows that have no journal for this day.
        const keep = agents.filter(
          (a) => ((a as any).journalCallsCount ?? 0) > 0,
        );
        agents.length = 0;
        agents.push(...keep);
        totals.agentsWithCalls = agents.length;
        agents.sort((a, b) => {
          const bj = (b as any).journalCallsCount ?? b.callsCount;
          const aj = (a as any).journalCallsCount ?? a.callsCount;
          return bj - aj;
        });
      }
    } catch (err: any) {
      this.logger.warn(
        `call-log disposition summary skipped: ${err?.message || err}`,
      );
    }

    return {
      range: { from, to },
      totals,
      agents,
      peakHours,
      byDay,
    };
  }

  /**
   * Paginated call activity feed for listening / drill-down.
   */
  async getCallsList(
    organizationId: string,
    from: Date,
    to: Date,
    options: {
      agentId?: string;
      page?: number;
      limit?: number;
      hasRecording?: boolean;
      search?: string;
      leadId?: string;
      conversationId?: string;
      allowedUserIds?: string[];
      minDurationSeconds?: number | null;
      direction?: string;
      isCrm?: boolean;
      connected?: boolean;
      uniqueOnly?: boolean;
      /** Owner/admin only — see canReviewNonCrmRecordings. */
      revealNonCrmRecordings?: boolean;
    } = {},
  ) {
    const page = Math.max(1, options.page || 1);
    const revealNonCrm = options.revealNonCrmRecordings === true;
    const limit = Math.max(1, Math.min(options.limit || 25, 100));
    const offset = (page - 1) * limit;
    const search = (options.search || '').trim();
    const searchDigits = search.replace(/\D/g, '');
    const recordingNotes = aliasedTable(messages, 'recording_notes');
    const phoneKeySql = sql<string>`right(regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ''), '[^0-9]', '', 'g'), 10)`;

    const conditions: SQL[] = [
      eq(agentPhoneCallEvents.organizationId, organizationId),
      eq(agentPhoneCallEvents.source, 'call_log'),
      physicalCallSql(),
      sql`coalesce(${agentPhoneCallEvents.reasonCode}, '') <> 'timestamp_suspect'`,
      gte(phoneCallOccurredAtSql(), asTimestamptz(from)),
      lt(phoneCallOccurredAtSql(), asTimestamptz(to)),
    ];

    if (options.leadId) {
      conditions.push(eq(agentPhoneCallEvents.leadId, options.leadId));
    }
    if (options.conversationId) {
      conditions.push(eq(agentPhoneCallEvents.conversationId, options.conversationId));
    }
    if (options.agentId) {
      conditions.push(eq(agentPhoneCallEvents.userId, options.agentId));
    } else if (options.allowedUserIds?.length) {
      conditions.push(inArray(agentPhoneCallEvents.userId, options.allowedUserIds));
    }
    // Without review rights a non-CRM call never counts as recorded.
    const recordedSql = revealNonCrm
      ? sql`${agentPhoneCallEvents.hasRecording} = true`
      : sql`(${agentPhoneCallEvents.hasRecording} = true AND ${agentPhoneCallEvents.isCrm} = true)`;
    if (options.hasRecording === true) {
      conditions.push(recordedSql);
    } else if (options.hasRecording === false) {
      conditions.push(sql`NOT ${recordedSql}`);
    }
    if (options.isCrm === true) {
      conditions.push(eq(agentPhoneCallEvents.isCrm, true));
    } else if (options.isCrm === false) {
      conditions.push(eq(agentPhoneCallEvents.isCrm, false));
    }
    if (options.direction) {
      conditions.push(eq(agentPhoneCallEvents.direction, options.direction));
    }
    if (options.connected === true) {
      conditions.push(
        sql`${agentPhoneCallEvents.direction} in ('incoming', 'outgoing')`,
      );
      conditions.push(
        sql`coalesce(${agentPhoneCallEvents.durationSeconds}, 0) >= 5`,
      );
    } else if (options.connected === false) {
      conditions.push(
        sql`not (${agentPhoneCallEvents.direction} in ('incoming', 'outgoing') and coalesce(${agentPhoneCallEvents.durationSeconds}, 0) >= 5)`,
      );
    }
    if (options.minDurationSeconds != null && options.minDurationSeconds > 0) {
      conditions.push(
        sql`coalesce(${agentPhoneCallEvents.durationSeconds}, 0) >= ${options.minDurationSeconds}`,
      );
    }
    if (search) {
      const pattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
      const searchConds = [
        ilike(leads.name, pattern),
        ilike(leads.phone, pattern),
        ilike(agentPhoneCallEvents.phone, pattern),
        ilike(agentPhoneCallEvents.fileName, pattern),
      ];
      if (searchDigits.length >= 4) {
        searchConds.push(
          sql`regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${searchDigits}%`}`,
        );
      }
      conditions.push(or(...searchConds)!);
    }

    const uniqueScope: SQL[] = [
      eq(agentPhoneCallEvents.organizationId, organizationId),
      eq(agentPhoneCallEvents.source, 'call_log'),
      physicalCallSql(),
      sql`coalesce(${agentPhoneCallEvents.reasonCode}, '') <> 'timestamp_suspect'`,
      gte(phoneCallOccurredAtSql(), asTimestamptz(from)),
      lt(phoneCallOccurredAtSql(), asTimestamptz(to)),
      sql`length(right(regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ''), '[^0-9]', '', 'g'), 10)) >= 8`,
    ];
    if (options.agentId) {
      uniqueScope.push(eq(agentPhoneCallEvents.userId, options.agentId));
    } else if (options.allowedUserIds?.length) {
      uniqueScope.push(
        inArray(agentPhoneCallEvents.userId, options.allowedUserIds),
      );
    }
    // Numbers called exactly once in the range. The unique filter needs all of them; otherwise
    // only the page's numbers are checked (the range can hold thousands, polled every few seconds).
    const loadUniqueKeys = async (onlyKeys?: string[]) => {
      if (onlyKeys && onlyKeys.length === 0) return new Set<string>();
      const scope = onlyKeys
        ? [...uniqueScope, inArray(phoneKeySql, onlyKeys)]
        : uniqueScope;
      const uniqueRows = await this.db.db
        .select({ phoneKey: phoneKeySql })
        .from(agentPhoneCallEvents)
        .where(and(...scope))
        .groupBy(phoneKeySql)
        .having(sql`count(*) = 1`);
      return new Set(
        uniqueRows.map((r) => r.phoneKey).filter((k) => k && k.length >= 8),
      );
    };
    let uniqueKeys = options.uniqueOnly ? await loadUniqueKeys() : new Set<string>();

    if (options.uniqueOnly && uniqueKeys.size > 0) {
      conditions.push(
        sql`${phoneKeySql} in (${sql.join(
          [...uniqueKeys].map((k) => sql`${k}`),
          sql`, `,
        )})`,
      );
    } else if (options.uniqueOnly) {
      conditions.push(sql`false`);
    }

    const whereClause = and(...conditions);

    const totalQuery = this.db.db
      .select({ total: count() })
      .from(agentPhoneCallEvents)
      .leftJoin(leads, eq(agentPhoneCallEvents.leadId, leads.id))
      .where(whereClause);

    const rowsQuery = this.db.db
      .select({
        id: agentPhoneCallEvents.id,
        leadId: agentPhoneCallEvents.leadId,
        leadName: leads.name,
        leadPhone: leads.phone,
        sourceFingerprint: agentPhoneCallEvents.sourceFingerprint,
        agentId: agentPhoneCallEvents.userId,
        agentName: users.name,
        phone: agentPhoneCallEvents.phone,
        direction: agentPhoneCallEvents.direction,
        isCrm: agentPhoneCallEvents.isCrm,
        calledAt: agentPhoneCallEvents.calledAt,
        startedAt: agentPhoneCallEvents.startedAt,
        endedAt: agentPhoneCallEvents.endedAt,
        durationSeconds: agentPhoneCallEvents.durationSeconds,
        fileName: agentPhoneCallEvents.fileName,
        hasRecording: agentPhoneCallEvents.hasRecording,
        recordingStatus: agentPhoneCallEvents.recordingStatus,
        conversationId: agentPhoneCallEvents.conversationId,
        activityId: agentPhoneCallEvents.activityId,
        noteId: agentPhoneCallEvents.noteId,
        reasonCode: agentPhoneCallEvents.reasonCode,
        createdAt: agentPhoneCallEvents.createdAt,
        activityMeta: leadActivities.metadata,
        noteMeta: recordingNotes.metadata,
      })
      .from(agentPhoneCallEvents)
      .leftJoin(users, eq(agentPhoneCallEvents.userId, users.id))
      .leftJoin(leads, eq(agentPhoneCallEvents.leadId, leads.id))
      .leftJoin(
        leadActivities,
        eq(agentPhoneCallEvents.activityId, leadActivities.id),
      )
      .leftJoin(
        recordingNotes,
        eq(agentPhoneCallEvents.noteId, recordingNotes.id),
      )
      .where(whereClause)
      .orderBy(sql`${phoneCallOccurredAtSql()} DESC`)
      .limit(limit)
      .offset(offset);

    const [[totalRow], rows] = await Promise.all([totalQuery, rowsQuery]);
    if (!options.uniqueOnly) {
      const pageKeys = [
        ...new Set(
          rows
            .map((row) => last10Digits(row.phone || row.leadPhone || null))
            .filter((k): k is string => !!k && k.length >= 8),
        ),
      ];
      uniqueKeys = await loadUniqueKeys(pageKeys);
    }

    const items = rows.map((row) => {
      // Non-CRM recordings are stored but only the owner may know.
      const hideRecording = row.isCrm !== true && !revealNonCrm;
      const activityMeta = hideRecording ? {} : asRecord(row.activityMeta);
      const noteMeta = hideRecording ? {} : asRecord(row.noteMeta);
      const mediaUrl =
        metaString(activityMeta, 'mediaUrl') ||
        metaString(noteMeta, 'mediaUrl');
      const storageKey =
        metaString(activityMeta, 'storageKey') ||
        metaString(noteMeta, 'storageKey');
      const mediaType =
        metaString(activityMeta, 'mediaType') ||
        metaString(noteMeta, 'mediaType');
      const summary =
        metaString(activityMeta, 'summary') || metaString(noteMeta, 'summary');
      const transcript =
        metaString(activityMeta, 'transcript') ||
        metaString(noteMeta, 'transcript');
      const fileName = hideRecording
        ? null
        : row.fileName ||
          metaString(activityMeta, 'fileName') ||
          metaString(noteMeta, 'fileName');
      const durationSeconds =
        row.durationSeconds != null && Number.isFinite(row.durationSeconds)
          ? Math.round(row.durationSeconds)
          : null;
      const callDirection = row.direction || 'unknown';
      const { disposition, isConnected } = resolveCallDisposition(
        callDirection,
        durationSeconds,
      );
      const phone = row.phone || row.leadPhone || null;
      const phoneKey = last10Digits(phone);
      const hasRecording =
        !hideRecording && !!(row.hasRecording || mediaUrl || storageKey);

      return {
        id: row.id,
        activityId: hideRecording ? null : row.activityId,
        noteId: hideRecording ? null : row.noteId,
        leadId: row.leadId,
        leadName: row.leadName || (row.isCrm ? 'Unknown Lead' : 'Not a lead'),
        leadPhone: row.leadPhone || null,
        sourceFingerprint: row.sourceFingerprint,
        agentId: row.agentId,
        agentName: row.agentName || 'Unknown Agent',
        description: [
          callDirection.toUpperCase(),
          phone,
          row.isCrm ? 'Lead' : 'Non-lead',
          hasRecording ? 'recording' : 'no recording',
        ]
          .filter(Boolean)
          .join(' · '),
        createdAt: row.createdAt,
        calledAt: row.calledAt?.toISOString?.() ?? row.calledAt,
        startedAt: row.startedAt?.toISOString?.() ?? row.startedAt,
        endedAt: row.endedAt?.toISOString?.() ?? row.endedAt,
        durationSeconds,
        conversationId: hideRecording ? null : row.conversationId,
        fileName,
        mediaUrl,
        storageKey,
        mediaType,
        summary,
        transcript,
        hasRecording,
        recordingStatus: hideRecording
          ? null
          : hasRecording
            ? 'found'
            : !isConnected &&
                (!row.recordingStatus || row.recordingStatus === 'pending')
              ? 'not_needed'
              : row.recordingStatus || 'pending',
        callDirection,
        phone,
        isCrm: row.isCrm === true,
        isConnected,
        isUnique: !!(phoneKey && uniqueKeys.has(phoneKey)),
        disposition,
        reasonCode: row.reasonCode,
      };
    });

    return {
      range: { from, to },
      pagination: {
        page,
        limit,
        total: Number(totalRow?.total) || 0,
      },
      items,
    };
  }

  private pulseImageFilter() {
    return sql`(
      ${messages.metadata}->>'mediaType' = 'image'
      OR COALESCE(${messages.metadata}->>'mimeType', '') LIKE 'image/%'
      OR COALESCE(${messages.metadata}->>'storageKey', '') ~* '\\.(jpe?g|png|webp|gif)$'
      OR lower(trim(${messages.content})) IN ('[image]', '[photo]', '[pic]')
    )`;
  }

  private pulseLeadTypeFilter() {
    return sql`(
      ${leadActivities.type} = 'lead_type_change'
      OR (${leadActivities.metadata} ? 'toSegmentId')
      OR (${leadActivities.metadata} ? 'fromSegmentId')
      OR ${leadActivities.description} ILIKE 'Lead type%'
    )`;
  }

  private pulseHumanActivityFilter() {
    return sql`(
      ${leadActivities.type} NOT IN ('ai_status_change')
      AND ${leadActivities.type} NOT LIKE 'ai_%'
    )`;
  }

  private pulseActorConditions(
    agentId?: string,
    allowedUserIds?: string[],
    column: typeof leadActivities.performedById | any = leadActivities.performedById,
  ) {
    if (agentId) return [eq(column, agentId)];
    if (allowedUserIds?.length) return [inArray(column, allowedUserIds)];
    return [];
  }

  private async paginateActivities(
    organizationId: string,
    from: Date,
    to: Date,
    typeFilter: any,
    options: {
      agentId?: string;
      allowedUserIds?: string[];
      page?: number;
      limit?: number;
      search?: string;
    },
    extraSelect?: Record<string, any>,
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.max(1, Math.min(options.limit || 40, 100));
    const offset = (page - 1) * limit;
    const search = (options.search || '').trim();
    const searchDigits = search.replace(/\D/g, '');

    const conditions: any[] = [
      eq(leadActivities.organizationId, organizationId),
      typeFilter,
      gte(leadActivities.createdAt, from),
      lt(leadActivities.createdAt, to),
      isNotNull(leadActivities.performedById),
      ...this.pulseActorConditions(options.agentId, options.allowedUserIds),
    ];

    if (search) {
      const pattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
      const searchConds = [
        ilike(leads.name, pattern),
        ilike(leads.phone, pattern),
        ilike(leadActivities.description, pattern),
      ];
      if (searchDigits.length >= 4) {
        searchConds.push(
          sql`regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${searchDigits}%`}`,
        );
      }
      conditions.push(or(...searchConds)!);
    }

    const whereClause = and(...conditions);
    const [totalRow] = await this.db.db
      .select({ total: count() })
      .from(leadActivities)
      .leftJoin(leads, eq(leadActivities.leadId, leads.id))
      .where(whereClause);

    const rows = await this.db.db
      .select({
        id: leadActivities.id,
        leadId: leadActivities.leadId,
        leadName: leads.name,
        leadPhone: leads.phone,
        conversationId: leads.conversationId,
        agentId: leadActivities.performedById,
        agentName: users.name,
        description: leadActivities.description,
        metadata: leadActivities.metadata,
        createdAt: leadActivities.createdAt,
        type: leadActivities.type,
        ...(extraSelect || {}),
      })
      .from(leadActivities)
      .leftJoin(leads, eq(leadActivities.leadId, leads.id))
      .leftJoin(users, eq(leadActivities.performedById, users.id))
      .where(whereClause)
      .orderBy(desc(leadActivities.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      page,
      limit,
      total: Number(totalRow?.total) || 0,
      rows,
    };
  }

  /** Stage change events (from → to) matching Team Pulse card. */
  async getPulseStageChanges(
    organizationId: string,
    from: Date,
    to: Date,
    options: {
      agentId?: string;
      allowedUserIds?: string[];
      page?: number;
      limit?: number;
      search?: string;
    } = {},
  ) {
    const fromStage = aliasedTable(leadStages, 'from_stage');
    const toStage = aliasedTable(leadStages, 'to_stage');
    const page = Math.max(1, options.page || 1);
    const limit = Math.max(1, Math.min(options.limit || 40, 100));
    const offset = (page - 1) * limit;
    const search = (options.search || '').trim();
    const searchDigits = search.replace(/\D/g, '');

    const conditions: any[] = [
      eq(leadActivities.organizationId, organizationId),
      eq(leadActivities.type, 'stage_change'),
      gte(leadActivities.createdAt, from),
      lt(leadActivities.createdAt, to),
      isNotNull(leadActivities.performedById),
      ...this.pulseActorConditions(options.agentId, options.allowedUserIds),
    ];
    if (search) {
      const pattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
      const searchConds = [
        ilike(leads.name, pattern),
        ilike(leads.phone, pattern),
        ilike(leadActivities.description, pattern),
      ];
      if (searchDigits.length >= 4) {
        searchConds.push(
          sql`regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${searchDigits}%`}`,
        );
      }
      conditions.push(or(...searchConds)!);
    }
    const whereClause = and(...conditions);

    const [totalRow] = await this.db.db
      .select({ total: count() })
      .from(leadActivities)
      .leftJoin(leads, eq(leadActivities.leadId, leads.id))
      .where(whereClause);

    const rows = await this.db.db
      .select({
        id: leadActivities.id,
        leadId: leadActivities.leadId,
        leadName: leads.name,
        leadPhone: leads.phone,
        conversationId: leads.conversationId,
        agentId: leadActivities.performedById,
        agentName: users.name,
        description: leadActivities.description,
        metadata: leadActivities.metadata,
        createdAt: leadActivities.createdAt,
        fromStageName: fromStage.name,
        toStageName: toStage.name,
      })
      .from(leadActivities)
      .leftJoin(leads, eq(leadActivities.leadId, leads.id))
      .leftJoin(users, eq(leadActivities.performedById, users.id))
      .leftJoin(
        fromStage,
        sql`${fromStage.id}::text = ${leadActivities.metadata}->>'fromStageId'`,
      )
      .leftJoin(
        toStage,
        sql`${toStage.id}::text = ${leadActivities.metadata}->>'toStageId'`,
      )
      .where(whereClause)
      .orderBy(desc(leadActivities.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      range: { from, to },
      pagination: {
        page,
        limit,
        total: Number(totalRow?.total) || 0,
      },
      items: rows.map((row) => {
        const meta =
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {};
        return {
          activityId: row.id,
          leadId: row.leadId,
          leadName: row.leadName,
          leadPhone: row.leadPhone,
          conversationId: row.conversationId,
          agentId: row.agentId,
          agentName: row.agentName,
          description: row.description,
          fromStageId:
            typeof meta.fromStageId === 'string' ? meta.fromStageId : null,
          fromStageName: row.fromStageName || null,
          toStageId: typeof meta.toStageId === 'string' ? meta.toStageId : null,
          toStageName: row.toStageName || null,
          createdAt: row.createdAt,
        };
      }),
    };
  }

  /** Outbound agent photos matching Team Pulse "Photos sent" card. */
  async getPulsePhotosSent(
    organizationId: string,
    from: Date,
    to: Date,
    options: {
      agentId?: string;
      allowedUserIds?: string[];
      page?: number;
      limit?: number;
      search?: string;
    } = {},
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.max(1, Math.min(options.limit || 40, 100));
    const offset = (page - 1) * limit;
    const search = (options.search || '').trim();

    const photoActorFilter = options.agentId
      ? sql`${messages.metadata}->>'sentBy' = ${options.agentId}`
      : options.allowedUserIds?.length
        ? sql`${messages.metadata}->>'sentBy' IN (${sql.join(
            options.allowedUserIds.map((id) => sql`${id}`),
            sql`, `,
          )})`
        : undefined;

    const conditions: any[] = [
      eq(messages.organizationId, organizationId),
      eq(messages.senderType, 'user'),
      eq(messages.isInternal, false),
      isNull(messages.deletedAt),
      gte(messages.createdAt, from),
      lt(messages.createdAt, to),
      this.pulseImageFilter(),
      photoActorFilter,
    ].filter(Boolean);

    if (search) {
      const pattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
      conditions.push(
        or(
          ilike(leads.name, pattern),
          ilike(leads.phone, pattern),
          ilike(conversations.customerPhone, pattern),
        )!,
      );
    }

    const whereClause = and(...conditions);
    const [totalRow] = await this.db.db
      .select({
        total: sql<number>`count(distinct ${messages.id})::int`,
        people: sql<number>`count(distinct ${messages.conversationId})::int`,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .leftJoin(leads, eq(leads.id, conversations.activeLeadId))
      .where(whereClause);

    const rows = await this.db.db
      .select({
        messageId: messages.id,
        conversationId: messages.conversationId,
        leadId: leads.id,
        leadName: leads.name,
        leadPhone: leads.phone,
        customerPhone: conversations.customerPhone,
        content: messages.content,
        metadata: messages.metadata,
        createdAt: messages.createdAt,
        agentId: sql<string | null>`${messages.metadata}->>'sentBy'`,
        agentName: users.name,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .leftJoin(leads, eq(leads.id, conversations.activeLeadId))
      .leftJoin(
        users,
        sql`${users.id}::text = ${messages.metadata}->>'sentBy'`,
      )
      .where(whereClause)
      .orderBy(desc(messages.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      range: { from, to },
      totalPeople: Number(totalRow?.people) || 0,
      pagination: {
        page,
        limit,
        total: Number(totalRow?.total) || 0,
      },
      items: rows.map((row) => {
        const meta =
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {};
        return {
          messageId: row.messageId,
          conversationId: row.conversationId,
          leadId: row.leadId,
          leadName: row.leadName || row.customerPhone,
          leadPhone: row.leadPhone || row.customerPhone,
          agentId: row.agentId,
          agentName: row.agentName,
          mediaUrl: typeof meta.mediaUrl === 'string' ? meta.mediaUrl : null,
          storageKey:
            typeof meta.storageKey === 'string' ? meta.storageKey : null,
          mimeType: typeof meta.mimeType === 'string' ? meta.mimeType : null,
          fileName: typeof meta.fileName === 'string' ? meta.fileName : null,
          createdAt: row.createdAt,
        };
      }),
    };
  }

  /** Tag add events matching Team Pulse "People tagged". */
  async getPulseTagUpdates(
    organizationId: string,
    from: Date,
    to: Date,
    options: {
      agentId?: string;
      allowedUserIds?: string[];
      page?: number;
      limit?: number;
      search?: string;
    } = {},
  ) {
    const pageResult = await this.paginateActivities(
      organizationId,
      from,
      to,
      and(
        eq(leadActivities.type, 'label_change'),
        sql`jsonb_array_length(COALESCE(${leadActivities.metadata}->'added', '[]'::jsonb)) > 0`,
      ),
      options,
    );

    return {
      range: { from, to },
      pagination: {
        page: pageResult.page,
        limit: pageResult.limit,
        total: pageResult.total,
      },
      items: pageResult.rows.map((row) => {
        const meta =
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {};
        const added = Array.isArray(meta.added)
          ? meta.added.map((t) => String(t))
          : [];
        const removed = Array.isArray(meta.removed)
          ? meta.removed.map((t) => String(t))
          : [];
        return {
          activityId: row.id,
          leadId: row.leadId,
          leadName: row.leadName,
          leadPhone: row.leadPhone,
          conversationId:
            typeof meta.conversationId === 'string'
              ? meta.conversationId
              : row.conversationId,
          agentId: row.agentId,
          agentName: row.agentName,
          added,
          removed,
          description: row.description,
          createdAt: row.createdAt,
        };
      }),
    };
  }

  /** Lead type / segment changes matching Team Pulse card. */
  async getPulseLeadTypeChanges(
    organizationId: string,
    from: Date,
    to: Date,
    options: {
      agentId?: string;
      allowedUserIds?: string[];
      page?: number;
      limit?: number;
      search?: string;
    } = {},
  ) {
    const pageResult = await this.paginateActivities(
      organizationId,
      from,
      to,
      this.pulseLeadTypeFilter(),
      options,
    );

    return {
      range: { from, to },
      pagination: {
        page: pageResult.page,
        limit: pageResult.limit,
        total: pageResult.total,
      },
      items: pageResult.rows.map((row) => {
        const meta =
          row.metadata && typeof row.metadata === 'object'
            ? (row.metadata as Record<string, unknown>)
            : {};
        return {
          activityId: row.id,
          leadId: row.leadId,
          leadName: row.leadName,
          leadPhone: row.leadPhone,
          conversationId: row.conversationId,
          agentId: row.agentId,
          agentName: row.agentName,
          fromType: typeof meta.fromType === 'string' ? meta.fromType : null,
          toType: typeof meta.toType === 'string' ? meta.toType : null,
          fromSegmentId:
            typeof meta.fromSegmentId === 'string' ? meta.fromSegmentId : null,
          toSegmentId:
            typeof meta.toSegmentId === 'string' ? meta.toSegmentId : null,
          description: row.description,
          createdAt: row.createdAt,
        };
      }),
    };
  }

  /** Leads touched with subcategory activity + message counts. */
  async getPulseLeadsTouched(
    organizationId: string,
    from: Date,
    to: Date,
    options: {
      agentId?: string;
      allowedUserIds?: string[];
      page?: number;
      limit?: number;
      search?: string;
    } = {},
  ) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.max(1, Math.min(options.limit || 40, 100));
    const offset = (page - 1) * limit;
    const search = (options.search || '').trim();
    const searchDigits = search.replace(/\D/g, '');

    const actorConds = this.pulseActorConditions(
      options.agentId,
      options.allowedUserIds,
    );
    const conditions: any[] = [
      eq(leadActivities.organizationId, organizationId),
      gte(leadActivities.createdAt, from),
      lt(leadActivities.createdAt, to),
      isNotNull(leadActivities.leadId),
      isNotNull(leadActivities.performedById),
      this.pulseHumanActivityFilter(),
      ...actorConds,
    ];
    if (search) {
      const pattern = `%${search.replace(/[%_\\]/g, '\\$&')}%`;
      const searchConds = [ilike(leads.name, pattern), ilike(leads.phone, pattern)];
      if (searchDigits.length >= 4) {
        searchConds.push(
          sql`regexp_replace(coalesce(${leads.phone}, ''), '[^0-9]', '', 'g') LIKE ${`%${searchDigits}%`}`,
        );
      }
      conditions.push(or(...searchConds)!);
    }
    const whereClause = and(...conditions);

    const [totalRow] = await this.db.db
      .select({
        total: sql<number>`count(distinct ${leadActivities.leadId})::int`,
      })
      .from(leadActivities)
      .leftJoin(leads, eq(leadActivities.leadId, leads.id))
      .where(whereClause);

    const leadRows = await this.db.db
      .select({
        leadId: leadActivities.leadId,
        leadName: leads.name,
        leadPhone: leads.phone,
        conversationId: leads.conversationId,
        lastActivityAt: sql<Date>`max(${leadActivities.createdAt})`,
        agentId: sql<string | null>`(array_agg(${leadActivities.performedById} ORDER BY ${leadActivities.createdAt} DESC))[1]`,
      })
      .from(leadActivities)
      .leftJoin(leads, eq(leadActivities.leadId, leads.id))
      .where(whereClause)
      .groupBy(
        leadActivities.leadId,
        leads.name,
        leads.phone,
        leads.conversationId,
      )
      .orderBy(sql`max(${leadActivities.createdAt}) DESC`)
      .limit(limit)
      .offset(offset);

    const leadIds = leadRows
      .map((r) => r.leadId)
      .filter((id): id is string => !!id);
    if (leadIds.length === 0) {
      return {
        range: { from, to },
        pagination: { page, limit, total: Number(totalRow?.total) || 0 },
        items: [],
      };
    }

    const activityBreakdown = await this.db.db
      .select({
        leadId: leadActivities.leadId,
        type: leadActivities.type,
        count: sql<number>`count(*)::int`,
      })
      .from(leadActivities)
      .where(
        and(
          eq(leadActivities.organizationId, organizationId),
          inArray(leadActivities.leadId, leadIds),
          gte(leadActivities.createdAt, from),
          lt(leadActivities.createdAt, to),
          isNotNull(leadActivities.performedById),
          this.pulseHumanActivityFilter(),
          ...actorConds,
        ),
      )
      .groupBy(leadActivities.leadId, leadActivities.type);

    const msgCounts = await this.db.db
      .select({
        leadId: conversations.activeLeadId,
        sent: sql<number>`count(*) filter (where ${messages.senderType} = 'user' and ${messages.isInternal} = false)::int`,
        received: sql<number>`count(*) filter (where ${messages.senderType} = 'customer')::int`,
      })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .where(
        and(
          eq(messages.organizationId, organizationId),
          isNull(messages.deletedAt),
          inArray(conversations.activeLeadId, leadIds),
          gte(messages.createdAt, from),
          lt(messages.createdAt, to),
        ),
      )
      .groupBy(conversations.activeLeadId);

    const breakdownMap = new Map<string, Record<string, number>>();
    for (const row of activityBreakdown) {
      if (!row.leadId) continue;
      const cur = breakdownMap.get(row.leadId) || {};
      cur[row.type] = Number(row.count) || 0;
      breakdownMap.set(row.leadId, cur);
    }
    const msgMap = new Map<
      string,
      { sent: number; received: number }
    >();
    for (const row of msgCounts) {
      if (!row.leadId) continue;
      msgMap.set(row.leadId, {
        sent: Number(row.sent) || 0,
        received: Number(row.received) || 0,
      });
    }

    const agentIds = [
      ...new Set(leadRows.map((r) => r.agentId).filter(Boolean) as string[]),
    ];
    const agentNames = new Map<string, string>();
    if (agentIds.length) {
      const agents = await this.db.db
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(inArray(users.id, agentIds));
      for (const a of agents) agentNames.set(a.id, a.name);
    }

    return {
      range: { from, to },
      pagination: {
        page,
        limit,
        total: Number(totalRow?.total) || 0,
      },
      items: leadRows.map((row) => {
        const counts = breakdownMap.get(row.leadId!) || {};
        const msgs = msgMap.get(row.leadId!) || { sent: 0, received: 0 };
        return {
          leadId: row.leadId,
          leadName: row.leadName,
          leadPhone: row.leadPhone,
          conversationId: row.conversationId,
          agentId: row.agentId,
          agentName: row.agentId ? agentNames.get(row.agentId) || null : null,
          lastActivityAt: row.lastActivityAt,
          activityCounts: {
            stage_change: counts.stage_change || 0,
            label_change: counts.label_change || 0,
            lead_type_change: counts.lead_type_change || 0,
            call: counts.call || 0,
            note_added: counts.note_added || 0,
            other: Object.entries(counts)
              .filter(
                ([k]) =>
                  ![
                    'stage_change',
                    'label_change',
                    'lead_type_change',
                    'call',
                    'note_added',
                  ].includes(k),
              )
              .reduce((s, [, v]) => s + v, 0),
          },
          messagesSent: msgs.sent,
          messagesReceived: msgs.received,
        };
      }),
    };
  }
}
