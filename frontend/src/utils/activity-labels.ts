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
  ai_paused: 'AI paused',
  ai_resumed: 'AI resumed',
  ai_team_late_takeover: 'AI took over — team late',
  ai_team_late_needs_human: 'Team late — urgent task, no AI reply',
  lead_deleted: 'Lead deleted',
  lead_blocked: 'Contact blocked',
  form_submitted: 'Form submitted',
  visit_done: 'Customer visited',
  catalog_viewed: 'Catalogue viewed',
};

export function formatActivityTitle(type: string): string {
  return ACTIVITY_TITLES[type] || type.replace(/_/g, ' ');
}

export function formatNotifyChipTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
