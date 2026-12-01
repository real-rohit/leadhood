/**
 * Lead import: a row whose phone already has a closed won/lost deal is imported as a new lead (the
 * customer is back). Link it to that earlier deal the same way an inbound chat from a returning
 * customer does (conversation.resolver): previous_lead_id, deal_sequence = prior + 1, the prior's
 * customer_id and the `returning-customer` tag.
 */
export const RETURNING_CUSTOMER_TAG = 'returning-customer';

export interface PriorDealCandidate {
  id: string;
  dealSequence: number | null;
  updatedAt: Date | null;
  customerId: string | null;
}

export interface ReturningDealLink {
  previousLeadId: string;
  dealSequence: number;
  customerId: string | null;
  tags: string[];
}

/** The deal to link to: the highest deal number, then the most recently updated. */
export function pickLatestPriorDeal(
  current: PriorDealCandidate | undefined,
  candidate: PriorDealCandidate,
): PriorDealCandidate {
  if (!current) return candidate;
  const seqDiff = (candidate.dealSequence || 1) - (current.dealSequence || 1);
  if (seqDiff !== 0) return seqDiff > 0 ? candidate : current;
  const a = current.updatedAt?.getTime() ?? 0;
  const b = candidate.updatedAt?.getTime() ?? 0;
  return b > a ? candidate : current;
}

export function returningDealLink(
  prior: PriorDealCandidate,
  tags: string[],
): ReturningDealLink {
  return {
    previousLeadId: prior.id,
    dealSequence: (prior.dealSequence || 1) + 1,
    customerId: prior.customerId,
    tags: tags.includes(RETURNING_CUSTOMER_TAG) ? tags : [...tags, RETURNING_CUSTOMER_TAG],
  };
}
