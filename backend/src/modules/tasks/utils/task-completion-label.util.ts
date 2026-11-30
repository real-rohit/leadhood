/**
 * Why a task is done, in words — shown on done task cards (web + mobile) so it is clear whether
 * work on the lead closed it or someone closed it by hand.
 */
const LABELS: Record<string, string> = {
  agent_replied: 'Closed: agent replied in chat',
  agent_called: 'Closed: agent called the customer',
  agent_updated: 'Closed: agent updated the lead',
  agent_note: 'Closed: note added on the chat',
  personal_ack: 'Closed: acknowledged by the agent',
  guide_and_resume: 'Closed: AI guided and resumed',
  ai_resumed: 'Closed: AI resumed on the chat',
  customer_replied: 'Closed: customer replied',
  lead_won: 'Closed: lead marked Won',
  lead_lost: 'Closed: lead marked Lost',
  lead_reassigned: 'Closed: lead reassigned',
  superseded_by_new_deal: 'Closed: new deal opened for this customer',
  stale_follow_up_created: 'Closed: replaced by a newer follow-up',
  auto_followup_exhausted: 'Closed: follow-ups finished',
  lead_qualified_for_handoff: 'Closed: lead handed to a person',
  high_value_deal_detected: 'Closed: moved to high-value handling',
  reply_flagged_by_validate: 'Closed: AI reply was blocked and handed over',
  parent_closed: 'Closed: main task was closed',
  decided: 'Closed: next step chosen',
  auto_decided: 'Closed: next step chosen automatically (time ran out)',
};

export function taskCompletionLabel(params: {
  status?: string | null;
  reason?: string | null;
  completedByName?: string | null;
}): string | null {
  if (params.status !== 'done') return null;
  const by = (params.completedByName || '').trim();
  switch (params.reason) {
    case 'agent_completed':
    case 'manual':
      return by ? `Closed manually by ${by}` : 'Closed manually';
    case 'force_complete':
      return by
        ? `Force-closed by ${by} (manager override)`
        : 'Force-closed (manager override)';
    default:
      return params.reason
        ? LABELS[params.reason] || `Closed: ${params.reason.replace(/_/g, ' ')}`
        : 'Closed';
  }
}
