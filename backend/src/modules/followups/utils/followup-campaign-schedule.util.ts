export const DEFAULT_CAMPAIGN_GAP_MINUTES = 90;
export const MIN_CAMPAIGN_GAP_MINUTES = 5;
export const MAX_CAMPAIGN_GAP_MINUTES = 80_640; // 8 weeks

export function normalizeCampaignGapMinutes(value?: number | null): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_CAMPAIGN_GAP_MINUTES;
  return Math.min(
    MAX_CAMPAIGN_GAP_MINUTES,
    Math.max(MIN_CAMPAIGN_GAP_MINUTES, Math.round(n)),
  );
}

/** Next campaign follow-up due time. After a send, pass no lastCustomerAt. */
export function campaignFollowupDueAt(
  gapMinutes: number,
  opts?: { lastCustomerAt?: Date | null; now?: number },
): Date {
  const now = opts?.now ?? Date.now();
  const gapMs = normalizeCampaignGapMinutes(gapMinutes) * 60 * 1000;
  if (opts?.lastCustomerAt) {
    const fromCustomer = opts.lastCustomerAt.getTime() + gapMs;
    const minFromNow = now + MIN_CAMPAIGN_GAP_MINUTES * 60 * 1000;
    return new Date(Math.max(minFromNow, fromCustomer));
  }
  return new Date(now + gapMs);
}
