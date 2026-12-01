/**
 * Follow-up buckets (§10bh). Evolution send quotas allow ~50 AI follow-ups a day on prod against
 * 7,000+ silent open leads, and the safety net used to spend them oldest-first — on leads silent for
 * months. The quota now goes where a reply is still likely:
 *   hot  — customer wrote within `hotWithinDays` (default 7) or a buying-signal score ≥ 30:
 *          first in line when the quota is short;
 *   warm — everything else not yet cold: gets what quota is left;
 *   cold — no customer message for `coldAfterDays` (default 30; never wrote → counted from when
 *          the lead came in): no 1:1 AI follow-ups at all. Reach them with a broadcast (Leads →
 *          "Customer silent for 30+ days" → Broadcast); a reply makes them hot again.
 * Campaign follow-ups (owner-chosen audience) and agent reminders are never affected.
 */
import type { FollowupPolicy } from './resolve-followup-policy.util.js';

export type FollowupBucket = 'hot' | 'warm' | 'cold';

export const HOT_BUYING_SIGNAL_SCORE = 30;
const DAY_MS = 86_400_000;

export function followupBucket(
  lead: {
    lastCustomerAt?: Date | string | null;
    leadCreatedAt?: Date | string | null;
    buyingSignalScore?: number | string | null;
  },
  policy: Pick<FollowupPolicy, 'hotWithinDays' | 'coldAfterDays'>,
  now: Date = new Date(),
): FollowupBucket {
  const t = (d: Date | string | null | undefined) =>
    d ? (d instanceof Date ? d.getTime() : Date.parse(d)) : NaN;
  const lastCustomer = t(lead.lastCustomerAt);
  const lastActivity = Number.isFinite(lastCustomer) ? lastCustomer : t(lead.leadCreatedAt);
  if (Number.isFinite(lastActivity) && now.getTime() - lastActivity > policy.coldAfterDays * DAY_MS) {
    return 'cold';
  }
  if (Number(lead.buyingSignalScore) >= HOT_BUYING_SIGNAL_SCORE) return 'hot';
  if (Number.isFinite(lastCustomer) && now.getTime() - lastCustomer <= policy.hotWithinDays * DAY_MS) {
    return 'hot';
  }
  return 'warm';
}

/** BullMQ job priority (lower = sooner) for follow-ups waiting on a send quota. */
export const BUCKET_JOB_PRIORITY: Record<FollowupBucket, number> = { hot: 1, warm: 5, cold: 10 };
