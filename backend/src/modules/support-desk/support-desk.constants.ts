/** BullMQ queue for support groups (instant reply, AI turns) and the approval group. */
export const SUPPORT_DESK_QUEUE = 'support-desk';

export const ESCALATION_STATUSES = [
  'researching',
  'awaiting_approval',
  'approved',
  'fixing',
  'fixed',
  'blocked',
  'rejected',
  'cancelled',
] as const;
export type EscalationStatus = (typeof ESCALATION_STATUSES)[number];

export const PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;
