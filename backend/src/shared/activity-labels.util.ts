const ACTIVITY_TITLES: Record<string, string> = {
  agent_notified_escalation: 'Agent notified (WhatsApp)',
  agent_notified_customer_reply: 'Agent notified (WhatsApp)',
  escalation_reminder_urgent: 'Agent reminder (30 min)',
  escalation_reminder_stale: 'Stale follow-up (48h)',
  escalation_manual_renotify: 'Agent re-notified (WhatsApp)',
  task_created: 'Task created',
  task_completed: 'Task completed',
  task_stale_reopened: 'Stale follow-up task',
  task_reassigned: 'Task reassigned',
  task_overdue: 'Task overdue',
  ai_paused: 'AI paused',
  ai_resumed: 'AI resumed',
  ai_team_late_takeover: 'AI took over — team late',
  ai_team_late_needs_human: 'Team late — urgent task, no AI reply',
  assignment: 'Assignment changed',
};

export function formatActivityTitle(type: string): string {
  return ACTIVITY_TITLES[type] || type.replace(/_/g, ' ');
}

export const AGENT_NOTIFY_ACTIVITY_TYPES = [
  'agent_notified_escalation',
  'agent_notified_customer_reply',
  'escalation_reminder_urgent',
  'escalation_reminder_stale',
  'escalation_manual_renotify',
] as const;
