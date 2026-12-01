import { api } from '../utils/api';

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

export interface AdvancedMetrics {
  taskCompletionRate: number | null;
  slaBreachRate: number | null;
  avgFirstResponseMinutes: number | null;
  aiResumeRate: number | null;
  personalAckWithoutFollowUpCount: number;
  reassignmentCount: number;
  staleTasksOpenCount: number;
  escalationsAssignedCount: number;
  escalationsCompletedCount: number;
  escalationsPendingCount: number;
  channelTouches: ChannelTouches;
  tasksByType: {
    escalation_follow_up: TaskTypeBreakdown;
    human_owned_follow_up: TaskTypeBreakdown;
    other: TaskTypeBreakdown;
  };
  peakHours: number[];
  activityByDay: Record<string, number>;
}

export interface AgentMetrics extends AdvancedMetrics {
  agentId: string;
  agentName: string;
  role: string;
  messagesSentCount: number;
  messagesReceivedCount: number;
  messageLeadsCount: number;
  remindersCount: number;
  reminderLeadsCount: number;
  customerTouchesCount: number;
  leadsInteractedCount: number;
  updatesCount: number;
  personalReplyLoggedCount: number;
  personalReplyNoteCount: number;
  personalReplyNoNoteCount: number;
  repliedInInboxCount: number;
  guideAndResumeCount: number;
  aiResumedCount: number;
  tasksAssignedCount: number;
  tasksCompletedCount: number;
  tasksHumanCompletedCount: number;
  tasksAutoClosedCount: number;
  tasksQueueClosedCount: number;
  tasksOpenCount: number;
  tasksOverdueOpenCount: number;
  tasksCompletedLateCount: number;
  avgTaskResponseMinutes: number | null;
  lastActivityAt: string | null;
}

export interface AgentSummary {
  range: { from: string; to: string };
  totals: AdvancedMetrics & {
    agents: number;
    messagesSentCount: number;
    messagesReceivedCount: number;
    messageLeadsCount: number;
    remindersCount: number;
    reminderLeadsCount: number;
    customerTouchesCount: number;
    leadsInteractedCount: number;
    updatesCount: number;
    personalReplyLoggedCount: number;
    personalReplyNoteCount: number;
    personalReplyNoNoteCount: number;
    repliedInInboxCount: number;
    guideAndResumeCount: number;
    aiResumedCount: number;
    tasksAssignedCount: number;
    tasksCompletedCount: number;
    tasksHumanCompletedCount: number;
    tasksAutoClosedCount: number;
    tasksQueueClosedCount: number;
    tasksOpenCount: number;
    tasksOverdueOpenCount: number;
    tasksCompletedLateCount: number;
    avgTaskResponseMinutes: number | null;
  };
  agents: AgentMetrics[];
}

export interface AgentLogItem {
  eventId: string;
  eventType: string;
  timestamp: string;
  leadId: string | null;
  leadName: string;
  conversationId: string | null;
  customerPhone: string;
  taskId: string | null;
  taskType: string | null;
  completedReason: string | null;
  personalReplyNote: string | null;
  metadata: any;
}

export interface AgentLogEventCounts {
  all: number;
  personal_ack: number;
  agent_replied: number;
  guide_and_resume: number;
  ai_resumed: number;
  task_completed: number;
  system_task_churn: number;
  auto_closed: number;
  message_sent: number;
  update: number;
}

export interface AgentLogsResponse {
  agent: { id: string; name: string };
  pagination: { page: number; limit: number; total: number };
  eventCounts: AgentLogEventCounts;
  items: AgentLogItem[];
}

export type HeatmapGranularity = 'hourly' | 'daily' | 'weekly' | 'monthly';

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
  incomingCallsCount?: number;
  outgoingCallsCount?: number;
  callsDialedCount?: number;
  agentConfirmedCount?: number;
  callGap?: Record<string, number>;
  /** Call-log rows where the phone found the OEM recording. */
  recordingFoundCount?: number;
  /** Phone looked for 24h and found no recording (recorder off / blocked dialer), or never sent it. */
  recordingNotFoundCount?: number;
  /** …of those: the agent posted the recording in a WhatsApp group, so the call has it anyway. */
  recordingFromGroupCount?: number;
}

export interface ActivityTargetSlice {
  committed: number;
  assigned: number;
  target: number;
  actual: number;
}

export interface ActivityHeatmapBucket extends ActivityKpis {
  key: string;
  callTarget?: number;
  taskTarget?: number;
}

export interface AgentActivityAgent extends ActivityKpis {
  agentId: string;
  agentName: string;
  role: string;
}

export interface AgentActivityResponse {
  range: { from: string; to: string };
  granularity: HeatmapGranularity;
  autoGranularity: HeatmapGranularity;
  totals: ActivityKpis & {
    targets: {
      periodType: 'day' | 'week' | 'range';
      periodStart: string;
      periodEnd?: string;
      calls: ActivityTargetSlice;
      tasksCompleted: ActivityTargetSlice;
      leadsContacted?: ActivityTargetSlice;
      messagesSent?: ActivityTargetSlice;
    };
  };
  agents: AgentActivityAgent[];
  heatmap: ActivityHeatmapBucket[];
}

export interface LeadAssignmentAgentRow {
  userId: string;
  name: string;
  newlyAssigned: number;
  fromImport: number;
  fromAuto: number;
  fromManual: number;
}

export interface LeadAssignmentDayRow {
  date: string;
  newlyAssigned: number;
  unassignedCreated: number;
  reassigned: number;
  byAgent: LeadAssignmentAgentRow[];
}

export interface LeadAssignmentReport {
  timezone: string;
  from: string;
  to: string;
  totals: {
    newlyAssigned: number;
    unassignedCreated: number;
    reassigned: number;
  };
  byDate: LeadAssignmentDayRow[];
  agents: LeadAssignmentAgentRow[];
}

export const AgentReportsService = {
  getSummary: (from: string, to: string, agentId?: string) =>
    api.get<AgentSummary>('agent-reports/summary', { from, to, agentId }),

  getLeadAssignments: (
    from: string,
    to: string,
    agentId?: string,
    signal?: AbortSignal,
  ) =>
    api.get<LeadAssignmentReport>(
      'agent-reports/leads/assignments',
      { from, to, agentId },
      { signal },
    ),

  getActivity: (
    from: string,
    to: string,
    opts?: {
      agentId?: string;
      granularity?: HeatmapGranularity | 'auto';
      durationBucket?: string | null;
      signal?: AbortSignal;
    },
  ) =>
    api.get<AgentActivityResponse>(
      'agent-reports/activity',
      {
        from,
        to,
        agentId: opts?.agentId,
        granularity: opts?.granularity,
        ...(opts?.durationBucket && opts.durationBucket !== 'all'
          ? { durationBucket: opts.durationBucket }
          : {}),
      },
      { signal: opts?.signal },
    ),

  getAgentLogs: (
    agentId: string,
    from: string,
    to: string,
    page = 1,
    limit = 25,
    eventType?: string,
    signal?: AbortSignal,
  ) =>
    api.get<AgentLogsResponse>(
      `agent-reports/${agentId}/logs`,
      { from, to, page, limit, eventType },
      { signal },
    ),

  getActivityDetails: (
    params: {
      from: string;
      to: string;
      metric: string;
      agentId?: string;
      bucket?: string;
      granularity?: HeatmapGranularity | 'auto';
      hour?: number | string;
      day?: string;
      durationBucket?: string;
      page?: number;
      limit?: number;
    },
    signal?: AbortSignal,
  ) =>
    api.get<{
      metric: string;
      range: { from: string; to: string };
      pagination: { page: number; limit: number; total: number };
      items: ActivityDetailItem[];
    }>('agent-reports/activity/details', params, { signal }),

  getCallGapReports: (
    params: { status?: CallGapReportStatus | 'all'; agentId?: string; limit?: number },
    signal?: AbortSignal,
  ) =>
    api.get<CallGapReport[]>('agent-reports/phone-call-events/reports', params, {
      signal,
    }),

  resolveCallGapReport: (
    id: string,
    body: { status: CallGapReportStatus; resolutionNote?: string },
  ) =>
    api.post<CallGapReport>(
      `agent-reports/phone-call-events/reports/${id}/resolve`,
      body,
    ),
};

export type CallGapReportStatus = 'open' | 'resolved' | 'dismissed';

/** An agent-reported call capture problem, for the owner's queue. */
export interface CallGapReport {
  id: string;
  userId: string;
  agentName: string | null;
  phone: string | null;
  direction: string | null;
  calledAt: string | null;
  durationSeconds: number | null;
  fileName: string | null;
  hasRecording: boolean;
  reasonCode: string | null;
  agentReason: string | null;
  reportNote: string | null;
  reportedAt: string | null;
  reportStatus: CallGapReportStatus | null;
  correctedPhone: string | null;
  correctedLeadId: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  resolvedByName: string | null;
  matchMethod: string | null;
  matchAmbiguous: boolean | null;
}

export interface ActivityDetailItem {
  id: string | null;
  occurredAt: string | null;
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
}

export default AgentReportsService;
