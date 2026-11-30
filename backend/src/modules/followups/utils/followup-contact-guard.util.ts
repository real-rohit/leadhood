/**
 * "Don't disturb the customer" rules for automated follow-ups (follow-up-fix 2026-10-05).
 * Pure — decides whether a due AI follow-up may go out now, and when the next one should be.
 */
import type { FollowupPolicy } from './resolve-followup-policy.util.js';

export type FollowupSendDecision =
  | { action: 'send' }
  | { action: 'defer'; until: Date; reason: 'agent_contact' | 'daily_limit' | 'customer_just_wrote' }
  | { action: 'agent_task'; reason: 'customer_waiting' };

export type FollowupContactFacts = {
  now: Date;
  /** Last message the customer sent (non-internal). */
  lastCustomerAt: Date | null;
  /** Last outbound from us of any kind — AI, follow-up or agent (non-internal). */
  lastOutboundAt: Date | null;
  /** Last time a person on the team messaged (CRM / own phone) or called this customer. */
  lastAgentContactAt: Date | null;
  /** AI follow-ups already sent to this customer today (org day). */
  sentToday: number;
  /** Start of the next org day at business start time. */
  nextDayStart: Date;
};

/** A customer message this fresh may still be getting its live reply. */
export const CUSTOMER_WAITING_GRACE_MINUTES = 15;

export function decideFollowupSend(
  policy: Pick<FollowupPolicy, 'agentContactPauseHours' | 'maxPerDay' | 'customerWaitingToAgent'>,
  f: FollowupContactFacts,
): FollowupSendDecision {
  // 1. The customer's last message was never answered — a "checking in" nudge makes no sense.
  if (f.lastCustomerAt && (!f.lastOutboundAt || f.lastOutboundAt < f.lastCustomerAt)) {
    // Give the live AI / agent a moment to answer before calling it "waiting".
    const graceEnd = new Date(f.lastCustomerAt.getTime() + CUSTOMER_WAITING_GRACE_MINUTES * 60_000);
    if (graceEnd > f.now) return { action: 'defer', until: graceEnd, reason: 'customer_just_wrote' };
    if (policy.customerWaitingToAgent) return { action: 'agent_task', reason: 'customer_waiting' };
  }
  // 2. A person on the team is talking to this customer — the AI stays out.
  if (policy.agentContactPauseHours > 0 && f.lastAgentContactAt) {
    const until = new Date(f.lastAgentContactAt.getTime() + policy.agentContactPauseHours * 3600_000);
    if (until > f.now) return { action: 'defer', until, reason: 'agent_contact' };
  }
  // 3. Daily limit per customer.
  if (f.sentToday >= policy.maxPerDay) {
    return { action: 'defer', until: f.nextDayStart, reason: 'daily_limit' };
  }
  return { action: 'send' };
}

/** Hours to wait before follow-up attempt n (0-based) of a silence streak. */
export function ladderDelayHours(scheduleHours: number[], attemptIndex: number): number {
  if (!scheduleHours.length) return 24;
  return scheduleHours[Math.min(Math.max(0, attemptIndex), scheduleHours.length - 1)];
}

/**
 * The silence streak starts at whichever is later: the customer's last message or the team's last
 * contact. Follow-ups counted from there decide parking to Future — an agent call is not "no response".
 */
export function silenceStreakStart(
  lastCustomerAt: Date | null,
  lastAgentContactAt: Date | null,
): Date | null {
  if (!lastCustomerAt) return lastAgentContactAt;
  if (!lastAgentContactAt) return lastCustomerAt;
  return lastAgentContactAt > lastCustomerAt ? lastAgentContactAt : lastCustomerAt;
}

/** Minutes of silence before the first follow-up: the ladder's first gap, or the old fixed interval. */
export function firstFollowupGapMinutes(
  policy: Pick<FollowupPolicy, 'cadence' | 'scheduleHours' | 'intervalMinutes'>,
): number {
  return policy.cadence === 'ladder'
    ? Math.round(ladderDelayHours(policy.scheduleHours, 0) * 60)
    : policy.intervalMinutes;
}
