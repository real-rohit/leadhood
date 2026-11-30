import { sql } from 'drizzle-orm';
import {
  agentPhoneCallEvents,
  conversations,
  leadActivities,
  leads,
} from '../../core/database/schema/index.js';
import {
  addDaysToKey,
  zonedDateKey,
  zonedKeyStart,
  zonedParts,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';
import { currentOrgTimezone } from '../../shared/utils/request-timezone.context.js';

/**
 * Bind a JS Date as timestamptz.
 * `gte(sql`…`, date)` lets drizzle stringify Date via toString()
 * ("Tue Sep 08 2026 GMT+0000 (Coordinated Universal Time)") which
 * Postgres cannot parse — that 500'd agent-reports + work-targets.
 */
export function asTimestamptz(date: Date) {
  return sql`${date.toISOString()}::timestamptz`;
}

/**
 * Heatmap / details clock for activities.
 * Call rows use the actual call time (metadata.calledAt), not when the
 * recording was auto-imported into CRM — otherwise a folder backfill
 * inflates "today".
 *
 * Reads the stored `occurred_at` column (DB trigger, migration 0356): it holds
 * the calledAt-or-created_at value for every call row. Non-call rows from
 * before 0356 have NULL there, hence the created_at fallback.
 */
export function activityOccurredAtSql() {
  return sql`COALESCE(${leadActivities.occurredAt}, ${leadActivities.createdAt})`;
}

/**
 * Same clock when the query is already restricted to type=call.
 * Plain column (never NULL for calls) so range filters use the partial index
 * lead_activities_call_org_occurred_idx (organization_id, occurred_at)
 * WHERE type = 'call'.
 */
export function callOccurredAtSql() {
  return sql`${leadActivities.occurredAt}`;
}

/** Calls dashboard duration buckets — "1 min or more", etc. */
export const CALL_DURATION_BUCKETS = [
  'gte30',
  'gte60',
  'gte120',
  'gte300',
] as const;
export type CallDurationBucket = (typeof CALL_DURATION_BUCKETS)[number];

const DURATION_BUCKET_MIN: Record<CallDurationBucket, number> = {
  gte30: 30,
  gte60: 60,
  gte120: 120,
  gte300: 300,
};

export function minSecondsForDurationBucket(
  raw?: string | null,
): number | null {
  if (!raw || raw === 'all') return null;
  return DURATION_BUCKET_MIN[raw as CallDurationBucket] ?? null;
}

/**
 * Playable duration stored on call activities.
 * Handles number JSON and string leftovers from backfill (`"32"`).
 */
export function callDurationSecondsSql() {
  return sql`nullif(
    regexp_replace(
      coalesce(${leadActivities.metadata}->>'durationSeconds', ''),
      '[^0-9]',
      '',
      'g'
    ),
    ''
  )::int`;
}

export function callDurationAtLeastSql(minSeconds: number) {
  return sql`${callDurationSecondsSql()} >= ${minSeconds}`;
}

export function phoneCallOccurredAtSql() {
  return sql`COALESCE(
    ${agentPhoneCallEvents.calledAt},
    ${agentPhoneCallEvents.createdAt}
  )`;
}

/** Recording-file ledger only. Call-log spine rows must not inflate Non-CRM. */
export function recordingLedgerOnlySql() {
  return sql`coalesce(${agentPhoneCallEvents.source}, 'recording') <> 'call_log'`;
}

export const CALL_GAP_REASON_CODES = [
  'attached',
  'number_not_detected',
  'number_not_in_crm',
  'lead_closed',
  'phone_mismatch',
  'duplicate_file',
  'no_file_in_folder',
  'outside_watched_folder',
] as const;

export const CALL_AGENT_REASONS = [
  'recording_not_attached',
  'wrong_match',
  'no_recording_on_phone',
  'duplicate',
] as const;

/** Plain-language labels for owner-facing alerts and report queues. */
export const CALL_AGENT_REASON_LABELS: Record<string, string> = {
  recording_not_attached: 'Recording exists but was not attached',
  wrong_match: 'Attached to the wrong customer',
  no_recording_on_phone: 'No recording on the phone',
  duplicate: 'Duplicate of another recording',
};

/**
 * One lead per chat. A conversation can have a closed Won lead plus a new
 * open deal; joining every lead duplicates notes/messages in reports.
 */
export function primaryLeadOnConversation() {
  return sql`${leads.id} = COALESCE(
    ${conversations.activeLeadId},
    (
      SELECT l_primary.id
      FROM leads l_primary
      WHERE l_primary.conversation_id = ${conversations.id}
        AND l_primary.deleted_at IS NULL
      ORDER BY l_primary.is_open DESC NULLS LAST, l_primary.updated_at DESC NULLS LAST
      LIMIT 1
    )
  )`;
}

export interface ChannelTouches {
  whatsapp: number;
  instagram: number;
  messenger: number;
  other: number;
}

export interface TaskTypeBreakdown {
  assigned: number;
  completed: number;
  open: number;
}

export interface AdvancedAgentMetrics {
  taskCompletionRate: number | null;
  slaBreachRate: number | null;
  avgFirstResponseMinutes: number | null;
  aiResumeRate: number | null;
  personalAckWithoutFollowUpCount: number;
  reassignmentCount: number;
  staleTasksOpenCount: number;
  /** Escalation task queue: created in range */
  escalationsAssignedCount: number;
  /** Escalation task queue: human completed in range */
  escalationsCompletedCount: number;
  /** Escalation task queue: currently open (snapshot) */
  escalationsPendingCount: number;
  channelTouches: ChannelTouches;
  tasksByType: {
    escalation_follow_up: TaskTypeBreakdown;
    human_owned_follow_up: TaskTypeBreakdown;
    other: TaskTypeBreakdown;
  };
  peakHours: number[];
  /** IST calendar-day event counts: YYYY-MM-DD → count */
  activityByDay: Record<string, number>;
}

export function emptyChannelTouches(): ChannelTouches {
  return { whatsapp: 0, instagram: 0, messenger: 0, other: 0 };
}

export function emptyTaskTypeBreakdown(): TaskTypeBreakdown {
  return { assigned: 0, completed: 0, open: 0 };
}

export function emptyAdvancedMetrics(): AdvancedAgentMetrics {
  return {
    taskCompletionRate: null,
    slaBreachRate: null,
    avgFirstResponseMinutes: null,
    aiResumeRate: null,
    personalAckWithoutFollowUpCount: 0,
    reassignmentCount: 0,
    staleTasksOpenCount: 0,
    escalationsAssignedCount: 0,
    escalationsCompletedCount: 0,
    escalationsPendingCount: 0,
    channelTouches: emptyChannelTouches(),
    tasksByType: {
      escalation_follow_up: emptyTaskTypeBreakdown(),
      human_owned_follow_up: emptyTaskTypeBreakdown(),
      other: emptyTaskTypeBreakdown(),
    },
    peakHours: Array(24).fill(0),
    activityByDay: {},
  };
}

export function pct(numerator: number, denominator: number): number | null {
  if (denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

/** Percentage capped (e.g. AI resume cannot exceed 100%). */
export function pctCapped(
  numerator: number,
  denominator: number,
  cap = 100,
): number | null {
  const raw = pct(numerator, denominator);
  if (raw == null) return null;
  return Math.min(cap, raw);
}

export function mergeAdvancedMetricsInto(
  target: AdvancedAgentMetrics,
  source: AdvancedAgentMetrics,
): void {
  target.peakHours = mergePeakHours(target.peakHours, source.peakHours);
  target.activityByDay = mergeActivityByDay(
    target.activityByDay,
    source.activityByDay,
  );
  target.channelTouches = mergeChannelTouches(
    target.channelTouches,
    source.channelTouches,
  );
  target.reassignmentCount += source.reassignmentCount;
  target.staleTasksOpenCount += source.staleTasksOpenCount;
  target.personalAckWithoutFollowUpCount +=
    source.personalAckWithoutFollowUpCount;
  target.escalationsAssignedCount += source.escalationsAssignedCount;
  target.escalationsCompletedCount += source.escalationsCompletedCount;
  target.escalationsPendingCount += source.escalationsPendingCount;
  for (const key of Object.keys(target.tasksByType) as Array<
    keyof AdvancedAgentMetrics['tasksByType']
  >) {
    target.tasksByType[key].assigned += source.tasksByType[key].assigned;
    target.tasksByType[key].completed += source.tasksByType[key].completed;
    target.tasksByType[key].open += source.tasksByType[key].open;
  }
}

export function resolveChannel(channel?: string | null): keyof ChannelTouches {
  const ch = (channel || 'whatsapp').toLowerCase();
  if (ch === 'instagram') return 'instagram';
  if (ch === 'messenger') return 'messenger';
  if (ch === 'whatsapp') return 'whatsapp';
  return 'other';
}

/*
 * "ist*" helpers below: historical names. They use the org's timezone (`currentOrgTimezone()`, set
 * per request / job), which is IST for Indian orgs and when no context is set.
 */

/** Hour (0-23) of `timestamp` in the org's timezone. */
export function istHour(timestamp: Date | string): number {
  return zonedParts(new Date(timestamp), currentOrgTimezone()).hour;
}

/** Org-timezone calendar date as YYYY-MM-DD. */
export function istDate(timestamp: Date | string): string {
  return zonedDateKey(new Date(timestamp), currentOrgTimezone());
}

export function taskTypeBucket(
  taskType?: string | null,
): keyof AdvancedAgentMetrics['tasksByType'] {
  if (taskType === 'escalation_follow_up') return 'escalation_follow_up';
  if (taskType === 'human_owned_follow_up') return 'human_owned_follow_up';
  return 'other';
}

export function mergeChannelTouches(
  target: ChannelTouches,
  source: ChannelTouches,
): ChannelTouches {
  return {
    whatsapp: target.whatsapp + source.whatsapp,
    instagram: target.instagram + source.instagram,
    messenger: target.messenger + source.messenger,
    other: target.other + source.other,
  };
}

export function mergePeakHours(target: number[], source: number[]): number[] {
  return target.map((v, i) => v + (source[i] || 0));
}

export function mergeActivityByDay(
  target: Record<string, number>,
  source: Record<string, number> | undefined,
): Record<string, number> {
  const out: Record<string, number> = { ...target };
  if (!source) return out;
  for (const [day, count] of Object.entries(source)) {
    out[day] = (out[day] || 0) + count;
  }
  return out;
}

export const HEATMAP_GRANULARITIES = [
  'hourly',
  'daily',
  'weekly',
  'monthly',
] as const;
export type HeatmapGranularity = (typeof HEATMAP_GRANULARITIES)[number];

export const ACTIVITY_DASHBOARD_TYPES = [
  'call',
  'stage_change',
  'lead_type_change',
  'label_change',
  'note_added',
] as const;

export interface ActivityKpis {
  callsCount: number;
  uniqueCallLeadsCount: number;
  crmCallsCount: number;
  crmIncomingCallsCount: number;
  crmOutgoingCallsCount: number;
  nonCrmCallsCount: number;
  nonCrmIncomingCallsCount: number;
  nonCrmOutgoingCallsCount: number;
  tasksCompletedCount: number;
  uniqueTaskLeadsCount: number;
  stageChangesCount: number;
  uniqueStageChangeLeadsCount: number;
  leadTypeChangesCount: number;
  uniqueLeadTypeChangeLeadsCount: number;
  tagChangesCount: number;
  uniqueTagLeadsCount: number;
  notesAddedCount: number;
  uniqueNoteLeadsCount: number;
  messagesCount: number;
  uniqueMessageLeadsCount: number;
}

export type ActivityHeatmapBucket = ActivityKpis & {
  key: string;
  callTarget: number;
  taskTarget: number;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function emptyActivityKpis(): ActivityKpis {
  return {
    callsCount: 0,
    uniqueCallLeadsCount: 0,
    crmCallsCount: 0,
    crmIncomingCallsCount: 0,
    crmOutgoingCallsCount: 0,
    nonCrmCallsCount: 0,
    nonCrmIncomingCallsCount: 0,
    nonCrmOutgoingCallsCount: 0,
    tasksCompletedCount: 0,
    uniqueTaskLeadsCount: 0,
    stageChangesCount: 0,
    uniqueStageChangeLeadsCount: 0,
    leadTypeChangesCount: 0,
    uniqueLeadTypeChangeLeadsCount: 0,
    tagChangesCount: 0,
    uniqueTagLeadsCount: 0,
    notesAddedCount: 0,
    uniqueNoteLeadsCount: 0,
    messagesCount: 0,
    uniqueMessageLeadsCount: 0,
  };
}

/**
 * Phone-ledger increments.
 * CRM totals come from lead_activities (the ledger only has a subset of
 * older CRM calls). Non-CRM exists only on the ledger. Incoming counts
 * come from the ledger; leftover parent rows become outgoing so
 * incoming + outgoing always equals the parent.
 */
export function applyPhoneCallLedgerCounts(
  target: ActivityKpis,
  row: { isCrm?: boolean | null; direction?: string | null; total: number },
): void {
  const t = Number(row.total) || 0;
  if (t <= 0) return;
  const incoming = (row.direction || '').trim().toLowerCase() === 'incoming';
  if (row.isCrm) {
    if (incoming) target.crmIncomingCallsCount += t;
    return;
  }
  target.nonCrmCallsCount += t;
  if (incoming) target.nonCrmIncomingCallsCount += t;
}

/** Calls = CRM + Non-CRM; each parent equals its incoming + outgoing. */
export function finalizeCallHierarchy(target: ActivityKpis): void {
  target.crmIncomingCallsCount = Math.min(
    target.crmIncomingCallsCount,
    target.crmCallsCount,
  );
  target.crmOutgoingCallsCount = Math.max(
    0,
    target.crmCallsCount - target.crmIncomingCallsCount,
  );
  target.nonCrmIncomingCallsCount = Math.min(
    target.nonCrmIncomingCallsCount,
    target.nonCrmCallsCount,
  );
  target.nonCrmOutgoingCallsCount = Math.max(
    0,
    target.nonCrmCallsCount - target.nonCrmIncomingCallsCount,
  );
  target.callsCount = target.crmCallsCount + target.nonCrmCallsCount;
}

export function emptyHeatmapBucket(key: string): ActivityHeatmapBucket {
  return { key, ...emptyActivityKpis(), callTarget: 0, taskTarget: 0 };
}

export function applyActivityTypeCounts(
  target: ActivityKpis,
  type: string,
  total: number,
  uniqueLeads: number,
): void {
  const t = Number(total) || 0;
  const u = Number(uniqueLeads) || 0;
  switch (type) {
    case 'call':
      // Lead-attached calls are CRM. totals.callsCount is filled later by
      // finalizeCallHierarchy as CRM + Non-CRM.
      target.crmCallsCount += t;
      target.uniqueCallLeadsCount += u;
      break;
    case 'stage_change':
      target.stageChangesCount += t;
      target.uniqueStageChangeLeadsCount += u;
      break;
    case 'lead_type_change':
      target.leadTypeChangesCount += t;
      target.uniqueLeadTypeChangeLeadsCount += u;
      break;
    case 'label_change':
      target.tagChangesCount += t;
      target.uniqueTagLeadsCount += u;
      break;
    case 'note_added':
      // Inbox notes are counted separately from messages.isInternal.
      // Adding unique leads here would inflate Unique Note Leads when the
      // same person has both a lead-page note and an inbox note.
      target.notesAddedCount += t;
      break;
    default:
      break;
  }
}

export function isHeatmapGranularity(
  value: unknown,
): value is HeatmapGranularity {
  return (
    typeof value === 'string' &&
    (HEATMAP_GRANULARITIES as readonly string[]).includes(value)
  );
}

/**
 * Auto bucket size from the selected range (IST-agnostic duration):
 * ≤1 day → hourly, <1 week → daily, <1 month → weekly, else monthly.
 * Hourly is never used for ranges longer than 2 days — a month of hourly
 * buckets OOM'd the Node process on prod.
 */
export function resolveHeatmapGranularity(
  from: Date,
  to: Date,
  requested?: string | null,
): HeatmapGranularity {
  const days = Math.max(0, to.getTime() - from.getTime()) / DAY_MS;
  const auto: HeatmapGranularity =
    days <= 1
      ? 'hourly'
      : days < 7
        ? 'daily'
        : days < 31
          ? 'weekly'
          : 'monthly';
  if (!isHeatmapGranularity(requested)) return auto;
  if (requested === 'hourly' && days > 2) return auto;
  if (requested === 'daily' && days >= 45) return auto;
  return requested;
}

/** Monday (ISO week) of a calendar day, as YYYY-MM-DD. */
export function istWeekMonday(yyyyMmDd: string): string {
  // A calendar date's weekday is the same in every timezone.
  const wd = new Date(`${yyyyMmDd}T12:00:00Z`).getUTCDay();
  const offset = wd === 0 ? 6 : wd - 1;
  return addDaysToKey(yyyyMmDd, -offset);
}

export function istHourKey(timestamp: Date | string): string {
  const hour = istHour(timestamp).toString().padStart(2, '0');
  return `${istDate(timestamp)}T${hour}:00`;
}

export function addIstCalendarDays(yyyyMmDd: string, days: number): string {
  return addDaysToKey(yyyyMmDd, days);
}

function nextIstMonth(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  const monthIndex = (m || 1) - 1 + 1;
  const year = (y || 2026) + Math.floor(monthIndex / 12);
  const month = (monthIndex % 12) + 1;
  return `${year}-${String(month).padStart(2, '0')}`;
}

/** Inclusive-from / exclusive-to IST bucket keys matching Postgres date_trunc. */
export function enumerateHeatmapBuckets(
  from: Date,
  to: Date,
  granularity: HeatmapGranularity,
): string[] {
  if (!(from instanceof Date) || !(to instanceof Date)) return [];
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return [];
  if (to.getTime() <= from.getTime()) return [];

  const keys: string[] = [];

  const tz = currentOrgTimezone();
  if (granularity === 'hourly') {
    const p = zonedParts(from, tz);
    let utc = zonedWallToUtc(p.year, p.month, p.day, p.hour, 0, tz).getTime();
    while (utc < to.getTime()) {
      keys.push(istHourKey(new Date(utc)));
      utc += HOUR_MS;
    }
    return keys;
  }

  if (granularity === 'daily') {
    let day = istDate(from);
    while (zonedKeyStart(day, tz).getTime() < to.getTime()) {
      keys.push(day);
      day = addIstCalendarDays(day, 1);
    }
    return keys;
  }

  if (granularity === 'weekly') {
    let monday = istWeekMonday(istDate(from));
    while (zonedKeyStart(monday, tz).getTime() < to.getTime()) {
      keys.push(monday);
      monday = addIstCalendarDays(monday, 7);
    }
    return keys;
  }

  let month = istDate(from).slice(0, 7);
  while (zonedKeyStart(`${month}-01`, tz).getTime() < to.getTime()) {
    keys.push(month);
    month = nextIstMonth(month);
  }
  return keys;
}

/** Which heatmap bucket a YYYY-MM-DD IST day belongs to. Hourly uses the day prefix. */
export function heatmapBucketKeyForIstDay(
  yyyyMmDd: string,
  granularity: HeatmapGranularity,
): string {
  if (granularity === 'hourly' || granularity === 'daily') return yyyyMmDd;
  if (granularity === 'weekly') return istWeekMonday(yyyyMmDd);
  return yyyyMmDd.slice(0, 7);
}

export function heatmapBucketMatchesIstDay(
  bucketKey: string,
  yyyyMmDd: string,
  granularity: HeatmapGranularity,
): boolean {
  if (granularity === 'hourly') return bucketKey.startsWith(`${yyyyMmDd}T`);
  return bucketKey === heatmapBucketKeyForIstDay(yyyyMmDd, granularity);
}

/** UTC window covered by one heatmap cell (IST wall clock). */
export function heatmapBucketToUtcRange(
  bucketKey: string,
  granularity: HeatmapGranularity,
): { from: Date; to: Date } | null {
  if (!bucketKey) return null;
  const tz = currentOrgTimezone();
  if (granularity === 'hourly') {
    const match = bucketKey.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):00$/);
    if (!match) return null;
    const from = zonedWallToUtc(
      +match[1],
      +match[2],
      +match[3],
      +match[4],
      0,
      tz,
    );
    if (Number.isNaN(from.getTime())) return null;
    return { from, to: new Date(from.getTime() + HOUR_MS) };
  }
  if (granularity === 'daily' || granularity === 'weekly') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(bucketKey)) return null;
    const from = zonedKeyStart(bucketKey, tz);
    if (Number.isNaN(from.getTime())) return null;
    const days = granularity === 'daily' ? 1 : 7;
    return { from, to: zonedKeyStart(addDaysToKey(bucketKey, days), tz) };
  }
  if (!/^\d{4}-\d{2}$/.test(bucketKey)) return null;
  const from = zonedKeyStart(`${bucketKey}-01`, tz);
  if (Number.isNaN(from.getTime())) return null;
  const [yearRaw, monthRaw] = bucketKey.split('-');
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  if (!year || !month) return null;
  const next =
    month === 12
      ? `${year + 1}-01`
      : `${year}-${String(month + 1).padStart(2, '0')}`;
  const to = zonedKeyStart(`${next}-01`, tz);
  return { from, to };
}

export const ACTIVITY_DETAIL_METRICS = [
  'calls',
  'unique_call_leads',
  'crm_calls',
  'crm_incoming_calls',
  'crm_outgoing_calls',
  'non_crm_calls',
  'non_crm_incoming_calls',
  'non_crm_outgoing_calls',
  'incoming_calls',
  'outgoing_calls',
  'connected_calls',
  'not_connected_calls',
  'unique_phones',
  'call_recordings',
  'tasks',
  'unique_task_leads',
  'stage_changes',
  'unique_stage_leads',
  'lead_type_changes',
  'unique_lead_type_leads',
  'tag_changes',
  'unique_tag_leads',
  'notes',
  'unique_note_leads',
  'messages',
  'unique_message_leads',
  'call_target',
  'task_target',
  'escalations_assigned',
  'escalations_completed',
  'escalations_pending',
  'reminders',
  'reminder_leads',
  'messages_received',
  'messages_sent',
  'message_leads',
  'customer_touches',
  'leads_interacted',
  'inbox_replies',
  'personal_replies',
  'lead_updates',
  'tasks_assigned',
  'tasks_human',
  'tasks_queue_closed',
  'tasks_auto_closed',
  'tasks_open',
  'tasks_overdue',
  'tasks_completed_late',
  'personal_ack_no_inbox',
  'stale_tasks',
  'reassignments',
  'channel_whatsapp',
  'channel_instagram',
  'channel_messenger',
  'channel_other',
  'busy_hour',
  'busy_day',
  'task_type_escalation_assigned',
  'task_type_escalation_completed',
  'task_type_escalation_open',
  'task_type_human_owned_assigned',
  'task_type_human_owned_completed',
  'task_type_human_owned_open',
  'task_type_other_assigned',
  'task_type_other_completed',
  'task_type_other_open',
  'task_completion_rate',
  'sla_breach_rate',
  'avg_response',
  'first_response',
  'ai_resume_rate',
] as const;

export type ActivityDetailMetric = (typeof ACTIVITY_DETAIL_METRICS)[number];

export function applyDailyWorkTargetToHeatmap(
  buckets: ActivityHeatmapBucket[],
  granularity: HeatmapGranularity,
  yyyyMmDd: string,
  metric: string,
  amount: number,
): void {
  const value = Number(amount) || 0;
  if (value <= 0 || !yyyyMmDd) return;
  const day = String(yyyyMmDd).slice(0, 10);
  for (const bucket of buckets) {
    if (!heatmapBucketMatchesIstDay(bucket.key, day, granularity)) continue;
    if (metric === 'calls') bucket.callTarget += value;
    else if (metric === 'tasks_completed') bucket.taskTarget += value;
  }
}

export const HUMAN_TASK_COMPLETION_REASONS = new Set([
  'personal_ack',
  'agent_replied',
  'guide_and_resume',
]);

export const AUTO_TASK_CLOSURE_REASONS = new Set([
  'ai_resumed',
  'stale_follow_up_created',
  'superseded_by_new_deal',
  'lead_lost',
  'lead_won',
]);

export function isHumanTaskCompletion(reason?: string | null): boolean {
  return !!reason && HUMAN_TASK_COMPLETION_REASONS.has(reason);
}

export function isAutoTaskClosure(reason?: string | null): boolean {
  return !!reason && AUTO_TASK_CLOSURE_REASONS.has(reason);
}

export function isSystemTaskChurn(reason?: string | null): boolean {
  return reason === 'stale_follow_up_created';
}

/** Metrics agents can save from the mobile daily-commit / Performance screens. */
export const AGENT_WORK_TARGET_METRICS = [
  'calls',
  'leads_contacted',
  'tasks_completed',
  'messages_sent',
] as const;

export type AgentWorkTargetMetric = (typeof AGENT_WORK_TARGET_METRICS)[number];

export type WorkTargetSlice = {
  committed: number;
  assigned: number;
  target: number;
  actual: number;
};

export type WorkTargetRowLite = {
  userId: string;
  metric: string;
  periodType: string;
  periodStart?: string | Date | null;
  committedValue: number | null;
  assignedValue: number | null;
  targetValue: number | null;
};

export function emptyWorkTargetSlice(): WorkTargetSlice {
  return { committed: 0, assigned: 0, target: 0, actual: 0 };
}

export function goalFromWorkTargetRow(row: {
  assignedValue?: number | null;
  committedValue?: number | null;
  targetValue?: number | null;
}): number {
  if ((row.committedValue || 0) > 0) return row.committedValue || 0;
  return 0;
}

/** Inclusive IST calendar days covered by [from, to). */
export function istInclusiveDayRange(
  from: Date,
  to: Date,
): { start: string; end: string } {
  const start = istDate(from);
  const lastMs = Math.max(from.getTime(), to.getTime() - 1);
  let end = istDate(new Date(lastMs));
  if (end < start) end = start;
  return { start, end };
}

/**
 * Sum agent_work_targets for a reporting range.
 * Daily commits (mobile dialog) win per user+metric; weekly rows fill gaps.
 */
export function aggregateWorkTargetsByMetric(
  rows: WorkTargetRowLite[],
): Record<string, WorkTargetSlice> {
  const grouped = new Map<
    string,
    { daily: WorkTargetRowLite[]; weekly: WorkTargetRowLite[] }
  >();

  for (const row of rows) {
    if (!row.userId || !row.metric) continue;
    const key = `${row.userId}::${row.metric}`;
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { daily: [], weekly: [] };
      grouped.set(key, bucket);
    }
    if (row.periodType === 'week') bucket.weekly.push(row);
    else bucket.daily.push(row);
  }

  const sums: Record<string, WorkTargetSlice> = {};
  const ensure = (metric: string) => {
    if (!sums[metric]) sums[metric] = emptyWorkTargetSlice();
    return sums[metric];
  };

  for (const bucket of grouped.values()) {
    const metric = (bucket.daily[0] || bucket.weekly[0])?.metric;
    if (!metric) continue;
    const dailyCommitted = bucket.daily.reduce(
      (s, r) => s + (r.committedValue || 0),
      0,
    );
    const dailyAssigned = bucket.daily.reduce(
      (s, r) => s + (r.assignedValue || 0),
      0,
    );
    const weeklyCommitted = bucket.weekly.reduce(
      (s, r) => s + (r.committedValue || 0),
      0,
    );
    const weeklyAssigned = bucket.weekly.reduce(
      (s, r) => s + (r.assignedValue || 0),
      0,
    );
    const committed = dailyCommitted > 0 ? dailyCommitted : weeklyCommitted;
    const assigned = weeklyAssigned > 0 ? weeklyAssigned : dailyAssigned;
    const target = committed;
    const slice = ensure(metric);
    slice.committed += committed;
    slice.assigned += assigned;
    slice.target += target;
  }

  return sums;
}

/** Physical connected calls, excluding shadow live/audio records of CallLog rows. */
export function physicalConnectedCallSql() {
  return sql`coalesce(${agentPhoneCallEvents.durationSeconds}, 0) >= 5 AND ${physicalCallSql()}`;
}

export function physicalCallSql() {
  return sql`coalesce(${agentPhoneCallEvents.reasonCode}, '') <> 'timestamp_suspect'
    AND NOT EXISTS (
      SELECT 1 FROM agent_phone_call_events physical
      WHERE physical.organization_id = ${agentPhoneCallEvents.organizationId}
        AND physical.user_id = ${agentPhoneCallEvents.userId}
        AND physical.source = 'call_log'
        AND (
          ${agentPhoneCallEvents.source} = 'recording'
          OR physical.source_fingerprint NOT LIKE 'calllog:live:%'
        )
        AND coalesce(physical.reason_code, '') <> 'timestamp_suspect'
        AND right(regexp_replace(coalesce(physical.phone, ''), '[^0-9]', '', 'g'), 10)
          = right(regexp_replace(coalesce(${agentPhoneCallEvents.phone}, ''), '[^0-9]', '', 'g'), 10)
        AND abs(extract(epoch FROM (
          coalesce(physical.started_at, physical.called_at) -
          coalesce(${agentPhoneCallEvents.startedAt}, ${agentPhoneCallEvents.calledAt})
        ))) <= CASE WHEN ${agentPhoneCallEvents.source} = 'recording' THEN 5 ELSE 2 END
        AND (${agentPhoneCallEvents.source} = 'recording'
          OR ${agentPhoneCallEvents.sourceFingerprint} LIKE 'calllog:live:%')
    )`;
}
