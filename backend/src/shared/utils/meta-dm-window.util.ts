/**
 * Messenger / Instagram DM reply window (Meta policy):
 * - up to 24 hours after the customer's last message: anyone (AI or a person) may reply;
 * - 24 hours to 7 days: only a PERSON may reply, sent with the HUMAN_AGENT message tag
 *   (the "Human Agent" app feature);
 * - after 7 days: no reply is allowed until the customer writes again.
 */
export const META_DM_STANDARD_WINDOW_MS = 24 * 60 * 60 * 1000;
export const META_DM_HUMAN_AGENT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type MetaDmWindow =
  | { mode: 'standard' }
  | { mode: 'human_agent' }
  | { mode: 'blocked'; reason: string };

export const META_DM_BLOCKED_AUTOMATED =
  'Not sent: the customer last wrote more than 24 hours ago. Meta lets only a team member reply now (for up to 7 days), not the AI or an automatic message.';
export const META_DM_BLOCKED_EXPIRED =
  'Not sent: the customer last wrote more than 7 days ago. Meta allows a reply only after the customer messages again. Try WhatsApp or a call instead.';

export function metaDmWindow(input: {
  /** When the customer last wrote in this chat; null = not known (let Meta decide). */
  lastInboundAt: Date | null | undefined;
  /** True when a team member typed this message (not the AI, a follow-up or a system message). */
  isHuman: boolean;
  now?: Date;
}): MetaDmWindow {
  if (!input.lastInboundAt) return { mode: 'standard' };
  const age = (input.now ?? new Date()).getTime() - input.lastInboundAt.getTime();
  if (age <= META_DM_STANDARD_WINDOW_MS) return { mode: 'standard' };
  if (age > META_DM_HUMAN_AGENT_WINDOW_MS) return { mode: 'blocked', reason: META_DM_BLOCKED_EXPIRED };
  if (!input.isHuman) return { mode: 'blocked', reason: META_DM_BLOCKED_AUTOMATED };
  return { mode: 'human_agent' };
}

/** Extra fields for /me/messages when the reply goes out under the Human Agent tag. */
export function metaDmTagFields(humanAgent: boolean | undefined): Record<string, string> {
  return humanAgent ? { messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' } : {};
}
