export type EscalationCategory =
  | 'stall'
  | 'max_retries'
  | 'llm'
  | 'angry'
  | 'handoff'
  | 'manual'
  | 'api_failure'
  | 'window_closed'
  | 'approval'
  // New engine (§10ay): Validate blocked the reply / qualified-stage handoff / high-value deal.
  | 'validate_flagged'
  | 'qualified'
  | 'high_value';

export const ESCALATION_CATEGORY_LABELS: Record<EscalationCategory, string> = {
  stall: 'AI stalled',
  max_retries: 'Field stuck',
  llm: 'AI needs review',
  angry: 'Angry customer',
  handoff: 'Human requested',
  manual: 'Paused manually',
  api_failure: 'AI service issue',
  window_closed: 'Messaging window closed',
  approval: 'Approval needed',
  validate_flagged: 'Reply blocked by Validate',
  qualified: 'Qualified — hand off',
  high_value: 'High-value deal',
};

export interface HumanDiagnosis {
  title: string;
  detail: string;
  category: EscalationCategory;
  cta: 'reviews' | 'inbox';
}

export function classifyPauseReason(
  reason: string,
  options?: { maxRetries?: boolean },
): EscalationCategory {
  if (options?.maxRetries) return 'max_retries';
  const lower = reason.toLowerCase();
  // Infra/provider outages are NOT a process or customer problem — classify them
  // explicitly so the UI never fabricates a "routing deadlock" diagnosis for them.
  if (
    lower.includes('provider unavailable') ||
    lower.includes('ai provider') ||
    lower.includes('provider failure') ||
    lower.includes('api failure')
  ) {
    return 'api_failure';
  }
  // New engine (§10ay) — before the generic checks below, which would read these as "stall".
  if (lower.includes('blocked by validate')) return 'validate_flagged';
  if (lower.includes('high-value deal') || lower.includes('high value deal'))
    return 'high_value';
  if (lower.includes('lead qualified')) return 'qualified';
  if (
    lower.includes('routing deadlock') ||
    lower.includes('no active goals') ||
    lower.includes('process stalled')
  ) {
    return 'stall';
  }
  if (lower.includes('max retries') || lower.includes('retry')) {
    return 'max_retries';
  }
  if (
    lower.includes('escalation') ||
    lower.includes('escalat') ||
    lower.includes('loop detected')
  ) {
    return 'llm';
  }
  if (lower.includes('angry')) return 'angry';
  if (
    lower.includes('human requested') ||
    lower.includes('speak to a human') ||
    lower.includes('talk to a human')
  ) {
    return 'handoff';
  }
  // Opt-out is terminal pause with skipTaskCreation — not a human-handoff escalation.
  if (lower.includes('opted out') || lower.includes('cancel_request')) {
    return 'manual';
  }
  if (lower.includes('manually paused') || lower.includes('paused by')) {
    return 'manual';
  }
  if (
    lower.includes('window closed') ||
    lower.includes('24hr') ||
    lower.includes('24-hour') ||
    lower.includes('messaging window')
  ) {
    return 'window_closed';
  }
  if (
    lower.includes('pending approval') ||
    lower.includes('manager approval') ||
    lower.includes('approval needed')
  ) {
    return 'approval';
  }
  return 'stall';
}
