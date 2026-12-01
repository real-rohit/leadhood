export interface EscalationSlaSettings {
  noAgentReplyMinutes: number;
  criticalCustomerMessages: number;
  resumeReminderHours: number;
  urgentReminderMinutes: number;
  staleReminderHours: number;
}

export const DEFAULT_ESCALATION_SLA: EscalationSlaSettings = {
  noAgentReplyMinutes: 120,
  criticalCustomerMessages: 3,
  resumeReminderHours: 24,
  urgentReminderMinutes: 30,
  staleReminderHours: 48,
};

export function resolveEscalationSla(
  settings?: Record<string, unknown> | null,
): EscalationSlaSettings {
  const raw = (settings?.escalationSla || {}) as Partial<EscalationSlaSettings>;
  return {
    noAgentReplyMinutes:
      raw.noAgentReplyMinutes ?? DEFAULT_ESCALATION_SLA.noAgentReplyMinutes,
    criticalCustomerMessages:
      raw.criticalCustomerMessages ??
      DEFAULT_ESCALATION_SLA.criticalCustomerMessages,
    resumeReminderHours:
      raw.resumeReminderHours ?? DEFAULT_ESCALATION_SLA.resumeReminderHours,
    urgentReminderMinutes:
      raw.urgentReminderMinutes ?? DEFAULT_ESCALATION_SLA.urgentReminderMinutes,
    staleReminderHours:
      raw.staleReminderHours ?? DEFAULT_ESCALATION_SLA.staleReminderHours,
  };
}

export interface SlaFlags {
  slaBreached: boolean;
  slaCritical: boolean;
  slaResumeReminder: boolean;
}

export interface SlaIssue {
  type: 'no_agent_reply' | 'critical_messages' | 'resume_ai';
  label: string;
  overdueMinutes: number;
  detail: string;
}

export interface SlaDetails extends SlaFlags {
  slaIssues: SlaIssue[];
  primarySlaLabel: string | null;
}

function formatOverdueDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function computeSlaDetails(params: {
  sla: EscalationSlaSettings;
  pausedSince: Date | null;
  agentAction: string;
  customerMsgsSincePause: number;
  lastAgentReplyAt: Date | null;
  aiStatus: string;
}): SlaDetails {
  const flags = computeSlaFlags(params);
  const issues: SlaIssue[] = [];
  const now = Date.now();

  const isPaused =
    params.aiStatus === 'paused_by_system' ||
    params.aiStatus === 'paused_by_human';

  if (isPaused && params.agentAction === 'none' && params.pausedSince) {
    const pausedMinutes = Math.floor(
      (now - params.pausedSince.getTime()) / 60000,
    );
    const threshold = params.sla.noAgentReplyMinutes;
    if (flags.slaBreached) {
      issues.push({
        type: 'no_agent_reply',
        label: 'No agent reply',
        overdueMinutes: Math.max(0, pausedMinutes - threshold),
        detail: `No company reply for ${formatOverdueDuration(pausedMinutes)} — SLA was ${threshold}m`,
      });
    }
    if (flags.slaCritical) {
      issues.push({
        type: 'critical_messages',
        label: 'Critical — customer waiting',
        overdueMinutes: pausedMinutes,
        detail: `${params.customerMsgsSincePause} customer message(s) since pause, no agent reply (limit ${params.sla.criticalCustomerMessages})`,
      });
    }
  }

  if (
    isPaused &&
    params.agentAction !== 'none' &&
    params.lastAgentReplyAt &&
    flags.slaResumeReminder
  ) {
    const sinceReplyMinutes = Math.floor(
      (now - params.lastAgentReplyAt.getTime()) / 60000,
    );
    const thresholdMinutes = params.sla.resumeReminderHours * 60;
    issues.push({
      type: 'resume_ai',
      label: 'Resume AI overdue',
      overdueMinutes: Math.max(0, sinceReplyMinutes - thresholdMinutes),
      detail: `Agent replied ${formatOverdueDuration(sinceReplyMinutes)} ago — AI still paused (SLA ${params.sla.resumeReminderHours}h)`,
    });
  }

  const primary = issues.sort((a, b) => b.overdueMinutes - a.overdueMinutes)[0];

  return {
    ...flags,
    slaIssues: issues,
    primarySlaLabel: primary
      ? `${primary.label} — ${formatOverdueDuration(primary.overdueMinutes)} past SLA`
      : null,
  };
}

export function computeSlaFlags(params: {
  sla: EscalationSlaSettings;
  pausedSince: Date | null;
  agentAction: string;
  customerMsgsSincePause: number;
  lastAgentReplyAt: Date | null;
  aiStatus: string;
}): SlaFlags {
  const now = Date.now();
  let slaBreached = false;
  let slaCritical = false;
  let slaResumeReminder = false;

  const isPaused =
    params.aiStatus === 'paused_by_system' ||
    params.aiStatus === 'paused_by_human';

  if (isPaused && params.agentAction === 'none' && params.pausedSince) {
    const pausedMs = now - params.pausedSince.getTime();
    if (pausedMs >= params.sla.noAgentReplyMinutes * 60 * 1000) {
      slaBreached = true;
    }
    if (params.customerMsgsSincePause >= params.sla.criticalCustomerMessages) {
      slaCritical = true;
    }
  }

  if (isPaused && params.agentAction !== 'none' && params.lastAgentReplyAt) {
    const sinceReplyMs = now - params.lastAgentReplyAt.getTime();
    if (sinceReplyMs >= params.sla.resumeReminderHours * 60 * 60 * 1000) {
      slaResumeReminder = true;
    }
  }

  return { slaBreached, slaCritical, slaResumeReminder };
}
