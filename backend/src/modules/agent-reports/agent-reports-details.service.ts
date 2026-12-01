import { BadRequestException, Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  users,
  tasks,
  leadActivities,
  messages,
  conversations,
  leads,
  agentWorkTargets,
  agentPhoneCallEvents,
} from '../../core/database/schema/index.js';
import {
  eq,
  and,
  inArray,
  isNull,
  gte,
  lt,
  lte,
  isNotNull,
  sql,
  desc,
  count,
} from 'drizzle-orm';
import {
  ACTIVITY_DASHBOARD_TYPES,
  ACTIVITY_DETAIL_METRICS,
  AUTO_TASK_CLOSURE_REASONS,
  HUMAN_TASK_COMPLETION_REASONS,
  activityOccurredAtSql,
  asTimestamptz,
  callDurationAtLeastSql,
  heatmapBucketToUtcRange,
  istInclusiveDayRange,
  phoneCallOccurredAtSql,
  primaryLeadOnConversation,
  recordingLedgerOnlySql,
  resolveHeatmapGranularity,
  type ActivityDetailMetric,
} from './agent-reports-advanced.metrics.js';
import {
  addDaysToKey,
  zonedKeyStart,
} from '../../shared/utils/org-timezone.util.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';

type DetailItem = {
  id: string | null;
  occurredAt: Date | string | null;
  leadId: string | null;
  leadName: string;
  leadPhone: string | null;
  conversationId: string | null;
  agentId: string | null;
  agentName: string | null;
  title: string;
  subtitle?: string | null;
  eventCount?: number;
  mediaUrl?: string | null;
  storageKey?: string | null;
  fileName?: string | null;
  durationSeconds?: number | null;
  noRecordingReason?: string | null;
  transcript?: string | null;
};

function mediaFromActivityMetadata(metadata: unknown): {
  mediaUrl: string | null;
  storageKey: string | null;
  fileName: string | null;
  durationSeconds: number | null;
  calledAt: string | null;
  transcript: string | null;
} {
  const meta =
    metadata && typeof metadata === 'object'
      ? (metadata as Record<string, unknown>)
      : {};
  const mediaUrl =
    typeof meta.mediaUrl === 'string' && meta.mediaUrl ? meta.mediaUrl : null;
  const storageKey =
    typeof meta.storageKey === 'string' && meta.storageKey
      ? meta.storageKey
      : null;
  const fileName =
    typeof meta.fileName === 'string' && meta.fileName ? meta.fileName : null;
  const calledAt =
    typeof meta.calledAt === 'string' && meta.calledAt ? meta.calledAt : null;
  const transcript =
    typeof meta.transcript === 'string' && meta.transcript.trim()
      ? meta.transcript.trim()
      : null;
  let durationSeconds: number | null = null;
  if (
    typeof meta.durationSeconds === 'number' &&
    Number.isFinite(meta.durationSeconds)
  ) {
    durationSeconds = Math.round(meta.durationSeconds);
  } else if (
    typeof meta.durationSeconds === 'string' &&
    meta.durationSeconds.trim() &&
    !Number.isNaN(Number(meta.durationSeconds))
  ) {
    durationSeconds = Math.round(Number(meta.durationSeconds));
  }
  return {
    mediaUrl,
    storageKey,
    fileName,
    durationSeconds,
    calledAt,
    transcript,
  };
}

function missingRecordingReason(opts: {
  isCrm: boolean;
  hasMedia: boolean;
  hasLinkedActivity?: boolean;
  fileName?: string | null;
}): string | null {
  if (opts.hasMedia) return null;
  if (!opts.isCrm) {
    return 'Number did not match a lead, so only the call log was synced. The audio file stays on the phone and is not uploaded.';
  }
  if (opts.hasLinkedActivity === false) {
    return 'This lead call has no linked recording file in storage.';
  }
  if (opts.fileName) {
    return `Audio file “${opts.fileName}” was not uploaded to Leadhood, so it cannot be played here.`;
  }
  return 'This call was logged on the lead, but no audio file was attached.';
}

@Injectable()
export class AgentReportsDetailsService {
  constructor(private readonly db: DatabaseService) {}

  private actorFilter(
    column:
      | typeof leadActivities.performedById
      | typeof tasks.assignedToId
      | typeof agentPhoneCallEvents.userId,
    agentId?: string,
    allowedUserIds?: string[],
  ) {
    if (agentId) return eq(column, agentId);
    if (allowedUserIds?.length) return inArray(column, allowedUserIds);
    return undefined;
  }

  private istHourSql(column: unknown, hour?: number) {
    if (hour == null) return undefined;
    return sql`EXTRACT(HOUR FROM (${column} AT TIME ZONE ${currentOrgTimezone()})) = ${hour}`;
  }

  async getActivityDetails(
    organizationId: string,
    from: Date,
    to: Date,
    opts: {
      metric: string;
      agentId?: string;
      allowedUserIds?: string[];
      bucket?: string;
      granularity?: string;
      hour?: string;
      day?: string;
      page?: number;
      limit?: number;
      minDurationSeconds?: number | null;
    },
  ) {
    const aliases: Record<string, ActivityDetailMetric> = {
      task_completion_rate: 'tasks_human',
      sla_breach_rate: 'tasks_completed_late',
      avg_response: 'tasks_human',
      first_response: 'escalations_completed',
      ai_resume_rate: 'inbox_replies',
    };
    const raw = (opts.metric || '').trim();
    const metric = (aliases[raw] || raw) as ActivityDetailMetric;
    if (!ACTIVITY_DETAIL_METRICS.includes(metric)) {
      throw new BadRequestException(`Unknown activity metric: ${raw}`);
    }

    let fromDate = from;
    let toDate = to;
    if (opts.bucket) {
      const granularity = resolveHeatmapGranularity(from, to, opts.granularity);
      const window = heatmapBucketToUtcRange(opts.bucket, granularity);
      if (window) {
        if (window.from > fromDate) fromDate = window.from;
        if (window.to < toDate) toDate = window.to;
      }
    }
    if (opts.day && /^\d{4}-\d{2}-\d{2}$/.test(opts.day)) {
      const dayFrom = zonedKeyStart(opts.day, currentOrgTimezone());
      const dayTo = zonedKeyStart(addDaysToKey(opts.day, 1), currentOrgTimezone());
      if (dayFrom > fromDate) fromDate = dayFrom;
      if (dayTo < toDate) toDate = dayTo;
    }
    const hourNum =
      opts.hour != null && opts.hour !== '' ? Number(opts.hour) : Number.NaN;
    const hour =
      Number.isInteger(hourNum) && hourNum >= 0 && hourNum <= 23
        ? hourNum
        : undefined;

    const page = Math.max(1, opts.page || 1);
    const limit = Math.max(1, Math.min(opts.limit || 40, 100));
    const empty = {
      metric,
      range: { from: fromDate, to: toDate },
      pagination: { page, limit, total: 0 },
      items: [] as DetailItem[],
    };
    if (fromDate >= toDate) return empty;

    const uniqueLeadMetrics = new Set<string>([
      'unique_call_leads',
      'unique_task_leads',
      'unique_stage_leads',
      'unique_lead_type_leads',
      'unique_tag_leads',
      'unique_note_leads',
      'unique_message_leads',
      'reminder_leads',
      'message_leads',
      'leads_interacted',
      'unique_phones',
    ]);
    const asUnique = uniqueLeadMetrics.has(metric);
    const scope = {
      agentId: opts.agentId,
      allowedUserIds: opts.allowedUserIds,
      page,
      limit,
      uniqueLeads: asUnique,
      hour,
      minDurationSeconds: opts.minDurationSeconds ?? null,
    };

    if (
      metric === 'calls' ||
      metric === 'unique_call_leads' ||
      metric === 'crm_calls' ||
      metric === 'call_recordings' ||
      metric === 'stage_changes' ||
      metric === 'unique_stage_leads' ||
      metric === 'lead_type_changes' ||
      metric === 'unique_lead_type_leads' ||
      metric === 'tag_changes' ||
      metric === 'unique_tag_leads' ||
      metric === 'lead_updates' ||
      metric === 'reassignments' ||
      metric === 'reminders' ||
      metric === 'reminder_leads' ||
      metric === 'busy_hour' ||
      metric === 'busy_day'
    ) {
      const typeMap: Record<string, string[]> = {
        calls: ['call'],
        unique_call_leads: ['call'],
        crm_calls: ['call'],
        call_recordings: ['call'],
        stage_changes: ['stage_change'],
        unique_stage_leads: ['stage_change'],
        lead_type_changes: ['lead_type_change'],
        unique_lead_type_leads: ['lead_type_change'],
        tag_changes: ['label_change'],
        unique_tag_leads: ['label_change'],
        lead_updates: [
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
        ],
        reassignments: ['assignment', 'lead_assigned'],
        reminders: ['escalation_reminder_urgent', 'escalation_reminder_stale'],
        reminder_leads: [
          'escalation_reminder_urgent',
          'escalation_reminder_stale',
        ],
        busy_hour: [...ACTIVITY_DASHBOARD_TYPES],
        busy_day: [...ACTIVITY_DASHBOARD_TYPES],
      };
      return this.listActivityRows(organizationId, fromDate, toDate, typeMap[metric], {
        ...scope,
        skipActor: metric === 'reminders' || metric === 'reminder_leads',
        metric,
      });
    }

    if (
      metric === 'crm_incoming_calls' ||
      metric === 'crm_outgoing_calls' ||
      metric === 'non_crm_calls' ||
      metric === 'non_crm_incoming_calls' ||
      metric === 'non_crm_outgoing_calls' ||
      metric === 'incoming_calls' ||
      metric === 'outgoing_calls' ||
      metric === 'connected_calls' ||
      metric === 'not_connected_calls' ||
      metric === 'unique_phones'
    ) {
      return this.listPhoneCallEventRows(
        organizationId,
        fromDate,
        toDate,
        metric,
        scope,
      );
    }

    if (metric === 'call_target' || metric === 'task_target') {
      return this.listTargetRows(
        organizationId,
        fromDate,
        toDate,
        metric === 'call_target' ? 'calls' : 'tasks_completed',
        scope,
      );
    }

    if (
      metric === 'notes' ||
      metric === 'unique_note_leads' ||
      metric === 'messages' ||
      metric === 'unique_message_leads' ||
      metric === 'messages_sent' ||
      metric === 'messages_received' ||
      metric === 'message_leads' ||
      metric === 'customer_touches' ||
      metric === 'leads_interacted' ||
      metric.startsWith('channel_')
    ) {
      return this.listMessageRows(organizationId, fromDate, toDate, metric, scope);
    }

    return this.listTaskRows(organizationId, fromDate, toDate, metric, scope);
  }

  private async listActivityRows(
    organizationId: string,
    from: Date,
    to: Date,
    types: string[],
    opts: {
      agentId?: string;
      allowedUserIds?: string[];
      page: number;
      limit: number;
      uniqueLeads?: boolean;
      hour?: number;
      skipActor?: boolean;
      metric: string;
      minDurationSeconds?: number | null;
    },
  ) {
    const occurredAt = activityOccurredAtSql();
    const callDurationMetrics = new Set([
      'calls',
      'unique_call_leads',
      'crm_calls',
      'call_recordings',
    ]);
    const whereClause = and(
      eq(leadActivities.organizationId, organizationId),
      inArray(leadActivities.type, types),
      gte(occurredAt, asTimestamptz(from)),
      lt(occurredAt, asTimestamptz(to)),
      opts.skipActor ? undefined : isNotNull(leadActivities.performedById),
      opts.skipActor
        ? undefined
        : this.actorFilter(
            leadActivities.performedById,
            opts.agentId,
            opts.allowedUserIds,
          ),
      this.istHourSql(occurredAt, opts.hour),
      opts.metric === 'call_recordings'
        ? sql`${leadActivities.metadata}->>'mediaUrl' IS NOT NULL`
        : undefined,
      callDurationMetrics.has(opts.metric) &&
        opts.minDurationSeconds != null &&
        opts.minDurationSeconds > 0
        ? callDurationAtLeastSql(opts.minDurationSeconds)
        : undefined,
    );

    if (opts.uniqueLeads) {
      const grouped = this.db.db
        .select({
          leadId: leadActivities.leadId,
          lastAt: sql<Date>`max(${occurredAt})`.as('last_at'),
          eventCount: sql<number>`count(*)::int`.as('event_count'),
        })
        .from(leadActivities)
        .where(whereClause)
        .groupBy(leadActivities.leadId)
        .as('uniq_act');

      const [totalRow] = await this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(grouped)
        .where(isNotNull(grouped.leadId));

      const rows = await this.db.db
        .select({
          leadId: grouped.leadId,
          lastAt: grouped.lastAt,
          eventCount: grouped.eventCount,
          leadName: leads.name,
          leadPhone: leads.phone,
          conversationId: leads.conversationId,
        })
        .from(grouped)
        .leftJoin(leads, eq(grouped.leadId, leads.id))
        .where(isNotNull(grouped.leadId))
        .orderBy(desc(grouped.lastAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);

      return this.wrap(opts.metric, from, to, opts, Number(totalRow?.total) || 0, rows.map((row) => ({
        id: row.leadId,
        occurredAt: row.lastAt,
        leadId: row.leadId,
        leadName: row.leadName || 'Unknown lead',
        leadPhone: row.leadPhone,
        conversationId: row.conversationId,
        agentId: null,
        agentName: null,
        title: row.leadName || 'Unknown lead',
        subtitle: `${Number(row.eventCount) || 0} event(s)`,
        eventCount: Number(row.eventCount) || 0,
      })));
    }

    const [totalRow] = await this.db.db
      .select({ total: count() })
      .from(leadActivities)
      .where(whereClause);

    const rows = await this.db.db
      .select({
        id: leadActivities.id,
        type: leadActivities.type,
        leadId: leadActivities.leadId,
        leadName: leads.name,
        leadPhone: leads.phone,
        conversationId: leads.conversationId,
        agentId: leadActivities.performedById,
        agentName: users.name,
        description: leadActivities.description,
        createdAt: leadActivities.createdAt,
        metadata: leadActivities.metadata,
      })
      .from(leadActivities)
      .leftJoin(leads, eq(leadActivities.leadId, leads.id))
      .leftJoin(users, eq(leadActivities.performedById, users.id))
      .where(whereClause)
      .orderBy(desc(occurredAt))
      .limit(opts.limit)
      .offset((opts.page - 1) * opts.limit);

    const missingKeys = rows
      .map((r) => mediaFromActivityMetadata(r.metadata))
      .filter((m) => !m.transcript && m.storageKey)
      .map((m) => m.storageKey as string);

    const messageTranscriptByKey: Record<string, string> = {};
    if (missingKeys.length > 0) {
      try {
        const msgRows = await this.db.db
          .select({
            storageKey: sql<string>`${messages.metadata}->>'storageKey'`,
            transcript: sql<string>`${messages.metadata}->>'transcript'`,
          })
          .from(messages)
          .where(
            and(
              eq(messages.organizationId, organizationId),
              inArray(
                sql<string>`${messages.metadata}->>'storageKey'`,
                missingKeys,
              ),
              isNotNull(sql`${messages.metadata}->>'transcript'`),
            ),
          );
        for (const mr of msgRows) {
          if (mr.storageKey && mr.transcript) {
            messageTranscriptByKey[mr.storageKey] = mr.transcript;
          }
        }
      } catch {
        // Non-fatal fallback
      }
    }

    return this.wrap(opts.metric, from, to, opts, Number(totalRow?.total) || 0, rows.map((row) => {
      const meta =
        row.metadata && typeof row.metadata === 'object'
          ? (row.metadata as Record<string, unknown>)
          : {};
      const media = mediaFromActivityMetadata(meta);
      const isCall = row.type === 'call';
      const hasMedia = !!(media.mediaUrl || media.storageKey);
      const transcript =
        media.transcript ||
        (media.storageKey ? messageTranscriptByKey[media.storageKey] : null) ||
        null;
      return {
        id: row.id,
        occurredAt: media.calledAt || row.createdAt,
        leadId: row.leadId,
        leadName: row.leadName || 'Unknown lead',
        leadPhone: row.leadPhone,
        conversationId:
          (typeof meta.conversationId === 'string' && meta.conversationId) ||
          row.conversationId,
        agentId: row.agentId,
        agentName: row.agentName,
        title: isCall
          ? row.leadName || 'Unknown lead'
          : (row.type || 'activity').replace(/_/g, ' '),
        subtitle: row.description,
        mediaUrl: media.mediaUrl,
        storageKey: media.storageKey,
        fileName: media.fileName,
        durationSeconds: media.durationSeconds,
        transcript,
        noRecordingReason: isCall
          ? missingRecordingReason({
              isCrm: true,
              hasMedia,
              hasLinkedActivity: true,
              fileName: media.fileName,
            })
          : null,
      };
    }));
  }

  private async listMessageRows(
    organizationId: string,
    from: Date,
    to: Date,
    metric: ActivityDetailMetric,
    opts: {
      agentId?: string;
      allowedUserIds?: string[];
      page: number;
      limit: number;
      uniqueLeads?: boolean;
      hour?: number;
    },
  ) {
    const allowedIdSql = opts.allowedUserIds?.length
      ? sql.join(
          opts.allowedUserIds.map((id) => sql`${id}`),
          sql`, `,
        )
      : null;
    const sentByFilter = opts.agentId
      ? sql`${messages.metadata}->>'sentBy' = ${opts.agentId}`
      : allowedIdSql
        ? sql`${messages.metadata}->>'sentBy' IN (${allowedIdSql})`
        : undefined;
    const assigneeFilter = opts.agentId
      ? eq(conversations.assignedUserId, opts.agentId)
      : opts.allowedUserIds?.length
        ? inArray(conversations.assignedUserId, opts.allowedUserIds)
        : undefined;

    const isNotes = metric === 'notes' || metric === 'unique_note_leads';
    const isInbound = metric === 'messages_received';
    const includeAi = metric === 'messages_sent' || metric === 'message_leads';
    const channel =
      metric === 'channel_whatsapp'
        ? 'whatsapp'
        : metric === 'channel_instagram'
          ? 'instagram'
          : metric === 'channel_messenger'
            ? 'messenger'
            : metric === 'channel_other'
              ? 'other'
              : null;

    const senderFilter = isInbound
      ? eq(messages.senderType, 'customer')
      : includeAi
        ? inArray(messages.senderType, ['user', 'ai'])
        : eq(messages.senderType, 'user');

    const whereClause = and(
      eq(messages.organizationId, organizationId),
      gte(messages.createdAt, from),
      lt(messages.createdAt, to),
      isNull(messages.deletedAt),
      senderFilter,
      eq(messages.isInternal, isNotes),
      isNotes
        ? sql`coalesce(${messages.metadata}->>'isCallRecording', 'false') <> 'true'`
        : undefined,
      isInbound ? assigneeFilter : sentByFilter,
      channel
        ? channel === 'other'
          ? sql`COALESCE(${messages.metadata}->>'channel', 'whatsapp') NOT IN ('whatsapp', 'instagram', 'messenger')`
          : sql`COALESCE(${messages.metadata}->>'channel', 'whatsapp') = ${channel}`
        : undefined,
      this.istHourSql(messages.createdAt, opts.hour),
    );

    if (opts.uniqueLeads) {
      const grouped = this.db.db
        .select({
          leadId: leads.id,
          lastAt: sql<Date>`max(${messages.createdAt})`.as('last_at'),
          eventCount: sql<number>`count(distinct ${messages.id})::int`.as(
            'event_count',
          ),
        })
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .leftJoin(leads, primaryLeadOnConversation())
        .where(whereClause)
        .groupBy(leads.id)
        .as('uniq_msg');

      const [totalRow] = await this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(grouped)
        .where(isNotNull(grouped.leadId));

      const rows = await this.db.db
        .select({
          leadId: grouped.leadId,
          lastAt: grouped.lastAt,
          eventCount: grouped.eventCount,
          leadName: leads.name,
          leadPhone: leads.phone,
          conversationId: leads.conversationId,
        })
        .from(grouped)
        .leftJoin(leads, eq(grouped.leadId, leads.id))
        .where(isNotNull(grouped.leadId))
        .orderBy(desc(grouped.lastAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);

      return this.wrap(metric, from, to, opts, Number(totalRow?.total) || 0, rows.map((row) => ({
        id: row.leadId,
        occurredAt: row.lastAt,
        leadId: row.leadId,
        leadName: row.leadName || 'Unknown lead',
        leadPhone: row.leadPhone,
        conversationId: row.conversationId,
        agentId: null,
        agentName: null,
        title: row.leadName || 'Unknown lead',
        subtitle: `${Number(row.eventCount) || 0} event(s)`,
        eventCount: Number(row.eventCount) || 0,
      })));
    }

    const [totalRow] = await this.db.db
      .select({ total: sql<number>`count(distinct ${messages.id})::int` })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .leftJoin(leads, primaryLeadOnConversation())
      .where(whereClause);

    const rows = await this.db.db
      .select({
        id: messages.id,
        createdAt: messages.createdAt,
        content: messages.content,
        senderType: messages.senderType,
        isInternal: messages.isInternal,
        leadId: leads.id,
        leadName: leads.name,
        leadPhone: leads.phone,
        conversationId: messages.conversationId,
        agentId: sql<string | null>`${messages.metadata}->>'sentBy'`,
        agentName: users.name,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .leftJoin(leads, primaryLeadOnConversation())
      .leftJoin(users, sql`${users.id}::text = ${messages.metadata}->>'sentBy'`)
      .where(whereClause)
      .orderBy(desc(messages.createdAt))
      .limit(opts.limit)
      .offset((opts.page - 1) * opts.limit);

    return this.wrap(metric, from, to, opts, Number(totalRow?.total) || 0, rows.map((row) => ({
      id: row.id,
      occurredAt: row.createdAt,
      leadId: row.leadId,
      leadName: row.leadName || 'Unknown lead',
      leadPhone: row.leadPhone,
      conversationId: row.conversationId,
      agentId: row.agentId,
      agentName: row.agentName,
      title: row.isInternal
        ? 'Internal note'
        : row.senderType === 'customer'
          ? 'Inbound message'
          : 'Outbound message',
      subtitle: (row.content || '').slice(0, 280),
    })));
  }

  private async listTaskRows(
    organizationId: string,
    from: Date,
    to: Date,
    metric: ActivityDetailMetric,
    opts: {
      agentId?: string;
      allowedUserIds?: string[];
      page: number;
      limit: number;
      uniqueLeads?: boolean;
      hour?: number;
    },
  ) {
    const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked'] as const;
    const humanReasons = [...HUMAN_TASK_COMPLETION_REASONS];
    const autoReasons = [...AUTO_TASK_CLOSURE_REASONS];
    const taskType = metric.startsWith('task_type_escalation') ||
      metric.startsWith('escalations_')
      ? 'escalation_follow_up'
      : metric.startsWith('task_type_human_owned')
        ? 'human_owned_follow_up'
        : null;
    const otherTypes = metric.startsWith('task_type_other');

    const conditions: any[] = [
      eq(tasks.organizationId, organizationId),
      isNull(tasks.deletedAt),
      this.actorFilter(tasks.assignedToId, opts.agentId, opts.allowedUserIds),
    ];
    if (taskType) conditions.push(eq(tasks.taskType, taskType));
    if (otherTypes) {
      conditions.push(
        sql`${tasks.taskType} NOT IN ('escalation_follow_up', 'human_owned_follow_up')`,
      );
    }

    const usesCompleted =
      metric === 'tasks' ||
      metric === 'unique_task_leads' ||
      metric === 'tasks_human' ||
      metric === 'escalations_completed' ||
      metric === 'inbox_replies' ||
      metric === 'personal_replies' ||
      metric === 'personal_ack_no_inbox' ||
      metric === 'tasks_queue_closed' ||
      metric === 'tasks_auto_closed' ||
      metric === 'tasks_completed_late' ||
      metric.endsWith('_completed');
    const usesOpen =
      metric === 'tasks_open' ||
      metric === 'tasks_overdue' ||
      metric === 'stale_tasks' ||
      metric === 'escalations_pending' ||
      metric.endsWith('_open');
    const usesCreated =
      metric === 'tasks_assigned' ||
      metric === 'escalations_assigned' ||
      metric.endsWith('_assigned');

    if (usesCompleted) {
      conditions.push(
        eq(tasks.status, 'done'),
        gte(tasks.completedAt, from),
        lt(tasks.completedAt, to),
        this.istHourSql(tasks.completedAt, opts.hour),
      );
      if (
        metric === 'tasks' ||
        metric === 'unique_task_leads' ||
        metric === 'tasks_human' ||
        metric === 'escalations_completed' ||
        metric === 'tasks_completed_late'
      ) {
        conditions.push(inArray(tasks.completedReason, humanReasons));
      }
      if (metric === 'inbox_replies') {
        conditions.push(eq(tasks.completedReason, 'agent_replied'));
      }
      if (metric === 'personal_replies' || metric === 'personal_ack_no_inbox') {
        conditions.push(eq(tasks.completedReason, 'personal_ack'));
      }
      if (metric === 'tasks_auto_closed') {
        conditions.push(inArray(tasks.completedReason, autoReasons));
      }
      if (metric === 'tasks_completed_late') {
        conditions.push(
          sql`${tasks.dueAt} IS NOT NULL AND ${tasks.completedAt} > ${tasks.dueAt}`,
        );
      }
    } else if (usesOpen) {
      conditions.push(inArray(tasks.status, [...OPEN_TASK_STATUSES]));
      if (metric === 'tasks_overdue') {
        conditions.push(
          sql`${tasks.dueAt} IS NOT NULL AND ${tasks.dueAt} < now()`,
        );
      }
      if (metric === 'stale_tasks') {
        conditions.push(eq(tasks.source, 'stale_reminder'));
      }
    } else if (usesCreated) {
      conditions.push(
        gte(tasks.createdAt, from),
        lt(tasks.createdAt, to),
        this.istHourSql(tasks.createdAt, opts.hour),
      );
    } else {
      conditions.push(
        eq(tasks.status, 'done'),
        gte(tasks.completedAt, from),
        lt(tasks.completedAt, to),
        inArray(tasks.completedReason, humanReasons),
        this.istHourSql(tasks.completedAt, opts.hour),
      );
    }

    const whereClause = and(...conditions.filter(Boolean));

    if (opts.uniqueLeads) {
      const grouped = this.db.db
        .select({
          leadId: tasks.leadId,
          lastAt: sql<Date>`max(${tasks.completedAt})`.as('last_at'),
          eventCount: sql<number>`count(*)::int`.as('event_count'),
        })
        .from(tasks)
        .where(whereClause)
        .groupBy(tasks.leadId)
        .as('uniq_task');

      const [totalRow] = await this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(grouped)
        .where(isNotNull(grouped.leadId));

      const rows = await this.db.db
        .select({
          leadId: grouped.leadId,
          lastAt: grouped.lastAt,
          eventCount: grouped.eventCount,
          leadName: leads.name,
          leadPhone: leads.phone,
          conversationId: leads.conversationId,
        })
        .from(grouped)
        .leftJoin(leads, eq(grouped.leadId, leads.id))
        .where(isNotNull(grouped.leadId))
        .orderBy(desc(grouped.lastAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);

      return this.wrap(metric, from, to, opts, Number(totalRow?.total) || 0, rows.map((row) => ({
        id: row.leadId,
        occurredAt: row.lastAt,
        leadId: row.leadId,
        leadName: row.leadName || 'Unknown lead',
        leadPhone: row.leadPhone,
        conversationId: row.conversationId,
        agentId: null,
        agentName: null,
        title: row.leadName || 'Unknown lead',
        subtitle: `${Number(row.eventCount) || 0} task(s)`,
        eventCount: Number(row.eventCount) || 0,
      })));
    }

    const [totalRow] = await this.db.db
      .select({ total: count() })
      .from(tasks)
      .where(whereClause);

    const rows = await this.db.db
      .select({
        id: tasks.id,
        leadId: tasks.leadId,
        leadName: leads.name,
        leadPhone: leads.phone,
        conversationId: sql<string | null>`COALESCE(${leads.conversationId}, ${tasks.conversationId})`,
        agentId: tasks.assignedToId,
        agentName: users.name,
        taskType: tasks.taskType,
        status: tasks.status,
        completedReason: tasks.completedReason,
        createdAt: tasks.createdAt,
        completedAt: tasks.completedAt,
      })
      .from(tasks)
      .leftJoin(leads, eq(tasks.leadId, leads.id))
      .leftJoin(users, eq(tasks.assignedToId, users.id))
      .where(whereClause)
      .orderBy(desc(sql`COALESCE(${tasks.completedAt}, ${tasks.createdAt})`))
      .limit(opts.limit)
      .offset((opts.page - 1) * opts.limit);

    return this.wrap(metric, from, to, opts, Number(totalRow?.total) || 0, rows.map((row) => ({
      id: row.id,
      occurredAt: row.completedAt || row.createdAt,
      leadId: row.leadId,
      leadName: row.leadName || 'Unknown lead',
      leadPhone: row.leadPhone,
      conversationId: row.conversationId,
      agentId: row.agentId,
      agentName: row.agentName,
      title: (row.taskType || 'task').replace(/_/g, ' '),
      subtitle: [row.status, row.completedReason]
        .filter(Boolean)
        .join(' · ')
        .replace(/_/g, ' '),
    })));
  }

  private async listTargetRows(
    organizationId: string,
    from: Date,
    to: Date,
    metric: string,
    opts: { agentId?: string; allowedUserIds?: string[]; page: number; limit: number },
  ) {
    const { start: targetDayStart, end: targetDayEnd } = istInclusiveDayRange(
      from,
      to,
    );
    const whereClause = and(
      eq(agentWorkTargets.organizationId, organizationId),
      eq(agentWorkTargets.metric, metric),
      gte(agentWorkTargets.periodStart, targetDayStart),
      lte(agentWorkTargets.periodStart, targetDayEnd),
      opts.agentId
        ? eq(agentWorkTargets.userId, opts.agentId)
        : opts.allowedUserIds?.length
          ? inArray(agentWorkTargets.userId, opts.allowedUserIds)
          : undefined,
    );
    const [totalRow] = await this.db.db
      .select({ total: count() })
      .from(agentWorkTargets)
      .where(whereClause);
    const rows = await this.db.db
      .select({
        id: agentWorkTargets.id,
        userId: agentWorkTargets.userId,
        agentName: users.name,
        periodType: agentWorkTargets.periodType,
        periodStart: agentWorkTargets.periodStart,
        committedValue: agentWorkTargets.committedValue,
        assignedValue: agentWorkTargets.assignedValue,
      })
      .from(agentWorkTargets)
      .leftJoin(users, eq(agentWorkTargets.userId, users.id))
      .where(whereClause)
      .orderBy(desc(agentWorkTargets.periodStart))
      .limit(opts.limit)
      .offset((opts.page - 1) * opts.limit);

    return this.wrap(metric, from, to, opts, Number(totalRow?.total) || 0, rows.map((row) => ({
      id: row.id,
      occurredAt: row.periodStart,
      leadId: null,
      leadName: row.agentName || 'Agent',
      leadPhone: null,
      conversationId: null,
      agentId: row.userId,
      agentName: row.agentName,
      title: `${row.periodType} target · ${row.periodStart}`,
      subtitle: `commit ${Number(row.committedValue) || 0} · assigned ${Number(row.assignedValue) || 0}`,
    })));
  }

  private async listPhoneCallEventRows(
    organizationId: string,
    from: Date,
    to: Date,
    metric: string,
    opts: {
      agentId?: string;
      allowedUserIds?: string[];
      page: number;
      limit: number;
      hour?: number;
      uniqueLeads?: boolean;
      minDurationSeconds?: number | null;
    },
  ) {
    const occurredAt = phoneCallOccurredAtSql();
    const crmOnly =
      metric === 'crm_calls' ||
      metric === 'crm_incoming_calls' ||
      metric === 'crm_outgoing_calls';
    const nonCrmOnly =
      metric === 'non_crm_calls' ||
      metric === 'non_crm_incoming_calls' ||
      metric === 'non_crm_outgoing_calls';
    const incomingOnly =
      metric === 'crm_incoming_calls' ||
      metric === 'non_crm_incoming_calls' ||
      metric === 'incoming_calls';
    const outgoingOnly =
      metric === 'crm_outgoing_calls' ||
      metric === 'non_crm_outgoing_calls' ||
      metric === 'outgoing_calls';
    const journalOnly =
      metric === 'connected_calls' ||
      metric === 'not_connected_calls' ||
      metric === 'unique_phones';
    const connectedSql = sql`${agentPhoneCallEvents.direction} in ('incoming', 'outgoing') and coalesce(${agentPhoneCallEvents.durationSeconds}, 0) >= 5`;

    const whereClause = and(
      eq(agentPhoneCallEvents.organizationId, organizationId),
      gte(occurredAt, asTimestamptz(from)),
      lt(occurredAt, asTimestamptz(to)),
      crmOnly ? eq(agentPhoneCallEvents.isCrm, true) : undefined,
      nonCrmOnly ? eq(agentPhoneCallEvents.isCrm, false) : undefined,
      incomingOnly ? eq(agentPhoneCallEvents.direction, 'incoming') : undefined,
      outgoingOnly
        ? sql`${agentPhoneCallEvents.direction} is distinct from 'incoming'`
        : undefined,
      journalOnly ? eq(agentPhoneCallEvents.source, 'call_log') : undefined,
      metric === 'connected_calls' ? connectedSql : undefined,
      metric === 'not_connected_calls' ? sql`not (${connectedSql})` : undefined,
      this.actorFilter(
        agentPhoneCallEvents.userId,
        opts.agentId,
        opts.allowedUserIds,
      ),
      this.istHourSql(occurredAt, opts.hour),
      opts.minDurationSeconds != null && opts.minDurationSeconds > 0
        ? gte(agentPhoneCallEvents.durationSeconds, opts.minDurationSeconds)
        : undefined,
      journalOnly ? undefined : recordingLedgerOnlySql(),
    );

    if (metric === 'unique_phones') {
      const phoneKey = sql<string>`right(regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ''), '[^0-9]', '', 'g'), 10)`.as('phone_key');
      const grouped = this.db.db
        .select({
          phoneKey,
          lastAt: sql<Date>`max(${occurredAt})`.as('last_at'),
          eventCount: sql<number>`count(*)::int`.as('event_count'),
        })
        .from(agentPhoneCallEvents)
        .where(
          and(
            whereClause,
            sql`length(right(regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ''), '[^0-9]', '', 'g'), 10)) >= 8`,
          ),
        )
        .groupBy(phoneKey)
        .as('uniq_phones');

      const [totalRow] = await this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(grouped);

      const rows = await this.db.db
        .select({
          phoneKey: grouped.phoneKey,
          lastAt: grouped.lastAt,
          eventCount: grouped.eventCount,
        })
        .from(grouped)
        .orderBy(desc(grouped.lastAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);

      return this.wrap(
        metric,
        from,
        to,
        opts,
        Number(totalRow?.total) || 0,
        rows.map((row) => ({
          id: row.phoneKey,
          occurredAt: row.lastAt,
          leadId: null,
          leadName: row.phoneKey,
          leadPhone: row.phoneKey,
          conversationId: null,
          agentId: null,
          agentName: null,
          title: row.phoneKey,
          subtitle: `${Number(row.eventCount) || 0} unique-number call(s)`,
          eventCount: Number(row.eventCount) || 0,
        })),
      );
    }

    if (opts.uniqueLeads) {
      const grouped = this.db.db
        .select({
          leadId: agentPhoneCallEvents.leadId,
          lastAt: sql<Date>`max(${occurredAt})`.as('last_at'),
          eventCount: sql<number>`count(*)::int`.as('event_count'),
        })
        .from(agentPhoneCallEvents)
        .where(whereClause)
        .groupBy(agentPhoneCallEvents.leadId)
        .as('uniq_calls');

      const [totalRow] = await this.db.db
        .select({ total: sql<number>`count(*)::int` })
        .from(grouped)
        .where(isNotNull(grouped.leadId));

      const rows = await this.db.db
        .select({
          leadId: grouped.leadId,
          lastAt: grouped.lastAt,
          eventCount: grouped.eventCount,
          leadName: leads.name,
          leadPhone: leads.phone,
          conversationId: leads.conversationId,
        })
        .from(grouped)
        .leftJoin(leads, eq(grouped.leadId, leads.id))
        .where(isNotNull(grouped.leadId))
        .orderBy(desc(grouped.lastAt))
        .limit(opts.limit)
        .offset((opts.page - 1) * opts.limit);

      return this.wrap(
        metric,
        from,
        to,
        opts,
        Number(totalRow?.total) || 0,
        rows.map((row) => ({
          id: row.leadId,
          occurredAt: row.lastAt,
          leadId: row.leadId,
          leadName: row.leadName || 'Unknown lead',
          leadPhone: row.leadPhone,
          conversationId: row.conversationId,
          agentId: null,
          agentName: null,
          title: row.leadName || 'Unknown lead',
          subtitle: `${Number(row.eventCount) || 0} event(s)`,
          eventCount: Number(row.eventCount) || 0,
        })),
      );
    }

    const [totalRow] = await this.db.db
      .select({ total: count() })
      .from(agentPhoneCallEvents)
      .where(whereClause);

    const rows = await this.db.db
      .select({
        id: agentPhoneCallEvents.id,
        calledAt: agentPhoneCallEvents.calledAt,
        createdAt: agentPhoneCallEvents.createdAt,
        phone: agentPhoneCallEvents.phone,
        direction: agentPhoneCallEvents.direction,
        isCrm: agentPhoneCallEvents.isCrm,
        fileName: agentPhoneCallEvents.fileName,
        durationSeconds: agentPhoneCallEvents.durationSeconds,
        hasRecording: agentPhoneCallEvents.hasRecording,
        leadId: agentPhoneCallEvents.leadId,
        activityLeadId: leadActivities.leadId,
        conversationId: agentPhoneCallEvents.conversationId,
        agentId: agentPhoneCallEvents.userId,
        leadName: leads.name,
        leadPhone: leads.phone,
        agentName: users.name,
        activityMetadata: leadActivities.metadata,
        noteMetadata: messages.metadata,
      })
      .from(agentPhoneCallEvents)
      .leftJoin(
        leadActivities,
        eq(agentPhoneCallEvents.activityId, leadActivities.id),
      )
      .leftJoin(
        messages,
        eq(agentPhoneCallEvents.noteId, messages.id),
      )
      .leftJoin(
        leads,
        sql`coalesce(${agentPhoneCallEvents.leadId}, ${leadActivities.leadId}) = ${leads.id}`,
      )
      .leftJoin(users, eq(agentPhoneCallEvents.userId, users.id))
      .where(whereClause)
      .orderBy(desc(occurredAt))
      .limit(opts.limit)
      .offset((opts.page - 1) * opts.limit);

    const directionLabel = (direction: string | null) => {
      if (direction === 'incoming') return 'Incoming';
      if (direction === 'outgoing') return 'Outgoing';
      if (outgoingOnly) return 'Outgoing';
      if (incomingOnly) return 'Incoming';
      return 'Call';
    };

    return this.wrap(
      metric,
      from,
      to,
      opts,
      Number(totalRow?.total) || 0,
      rows.map((row) => {
        const media = mediaFromActivityMetadata(row.activityMetadata);
        const fileName = media.fileName || row.fileName || null;
        let durationSeconds = media.durationSeconds;
        if (
          durationSeconds == null &&
          typeof row.durationSeconds === 'number' &&
          Number.isFinite(row.durationSeconds)
        ) {
          durationSeconds = Math.round(row.durationSeconds);
        }
        const hasMedia = !!(media.mediaUrl || media.storageKey);
        const isCrm = !!row.isCrm;
        const leadName =
          row.leadName || (isCrm ? 'Unknown lead' : 'Unknown number');
        const dir = directionLabel(row.direction);
        const bits = [
          dir === 'Incoming' ? 'IN' : dir === 'Outgoing' ? 'OUT' : dir,
          row.phone || row.leadPhone || null,
          fileName,
          durationSeconds != null ? `${durationSeconds}s` : null,
        ].filter(Boolean);
        const noteTranscript =
          row.noteMetadata &&
          typeof row.noteMetadata === 'object' &&
          typeof (row.noteMetadata as any).transcript === 'string'
            ? ((row.noteMetadata as any).transcript as string).trim() || null
            : null;
        const transcript = media.transcript || noteTranscript || null;
        return {
          id: row.id,
          occurredAt: row.calledAt || row.createdAt,
          leadId: row.leadId || row.activityLeadId,
          leadName,
          leadPhone: row.leadPhone || row.phone,
          conversationId: row.conversationId,
          agentId: row.agentId,
          agentName: row.agentName,
          title: leadName,
          subtitle: bits.join(' · '),
          mediaUrl: media.mediaUrl,
          storageKey: media.storageKey,
          fileName,
          durationSeconds,
          transcript,
          noRecordingReason: missingRecordingReason({
            isCrm,
            hasMedia,
            hasLinkedActivity: row.activityMetadata != null,
            fileName,
          }),
        };
      }),
    );
  }

  private wrap(
    metric: string,
    from: Date,
    to: Date,
    opts: { page: number; limit: number },
    total: number,
    items: DetailItem[],
  ) {
    return {
      metric,
      range: { from, to },
      pagination: { page: opts.page, limit: opts.limit, total },
      items,
    };
  }
}
