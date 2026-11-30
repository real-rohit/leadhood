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

export const ESCALATION_CATEGORY_COLORS: Record<EscalationCategory, string> = {
  stall: 'warning',
  max_retries: 'caution',
  llm: 'info',
  angry: 'danger',
  handoff: 'primary',
  manual: 'neutral',
  api_failure: 'highlight',
  window_closed: 'info',
  approval: 'primary',
  validate_flagged: 'danger',
  qualified: 'primary',
  high_value: 'caution',
};

export interface HumanDiagnosis {
  title: string;
  detail: string;
  category: EscalationCategory;
  cta: 'reviews' | 'inbox';
}

export interface EscalationSocketPayload {
  title: string;
  category: EscalationCategory;
  humanSummary: string;
  conversationId: string;
  leadId: string;
  leadName: string;
  cta: 'reviews' | 'inbox';
}
