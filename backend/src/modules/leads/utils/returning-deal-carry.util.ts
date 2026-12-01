import type { LeadFieldIndex } from './lead-fields.util.js';
import {
  buildLeadProfile,
  profileEntryForRole,
  type LeadProfileInput,
} from './lead-profile.util.js';

/**
 * What a returning customer's new deal (Deal #N) inherits from the previous one: the facts that
 * don't change between deals (where they are, what kind of buyer, company) and a short note on how
 * the last deal went, so the AI doesn't re-ask basics. Per-deal facts (quantity, budget, timeline,
 * material, requirement) are NOT carried — they are usually different next time.
 */
export const CARRIED_ROLES = ['city', 'state', 'country'] as const;

export interface PriorDealInput extends LeadProfileInput {
  dealSequence?: number | null;
  stageName?: string | null;
  stageKind?: string | null;
  lastActiveAt?: Date | null;
  value?: string | number | null;
}

export interface DealCarryForward {
  /** lead_states.facts to merge into the new deal, keyed by the org's field keys. */
  facts: Record<string, unknown>;
  /** leads.customer_data.leadType for the new deal, if the previous deal had one. */
  leadType: string | null;
  /** leads.company, if the new deal has none. */
  company: string | null;
  /** leads.ai_memory.summary for the new deal. */
  summary: string;
  /** leads.ai_memory.previous_deal — the same, structured. */
  previousDeal: Record<string, unknown>;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

export function buildDealCarryForward(
  prior: PriorDealInput,
  index?: LeadFieldIndex,
): DealCarryForward {
  const profile = buildLeadProfile({ ...prior, index });
  const facts: Record<string, unknown> = {};
  const known: string[] = [];
  for (const role of CARRIED_ROLES) {
    const entry = profileEntryForRole(profile, role);
    if (!entry || entry.value == null || entry.value === '') continue;
    facts[entry.key] = entry.value;
    known.push(`${entry.label}: ${String(entry.value)}`);
  }

  const leadType =
    String(
      (prior.customerData as any)?.leadType || (prior.aiMemory as any)?.lead_type || '',
    ).trim() || null;
  if (leadType) known.push(`Lead type: ${leadType}`);
  const company = (prior.record?.company || '').trim() || null;
  if (company) known.push(`Company: ${company}`);

  const outcome =
    prior.stageKind === 'won' ? 'won' : prior.stageKind === 'lost' ? 'lost' : 'closed';
  const when = prior.lastActiveAt ? prior.lastActiveAt.toISOString().slice(0, 10) : null;
  const priorSummary = String((prior.aiMemory as any)?.summary || '').trim();
  const dealNo = prior.dealSequence || 1;

  const parts = [
    `Returning customer — previous deal #${dealNo} was ${outcome}${prior.stageName ? ` (${prior.stageName})` : ''}${when ? `, last active ${when}` : ''}.`,
  ];
  if (priorSummary && !/^Returning customer/i.test(priorSummary)) {
    parts.push(`Last deal: ${clip(priorSummary, 500)}`);
  }
  if (known.length) parts.push(`Known: ${known.join('; ')}.`);
  parts.push('Ask what they need this time — the quantity and requirement may be different.');

  return {
    facts,
    leadType,
    company,
    summary: parts.join(' '),
    previousDeal: {
      dealSequence: dealNo,
      outcome,
      stage: prior.stageName || null,
      lastActiveAt: when,
      value: prior.value != null && String(prior.value) !== '0.00' ? String(prior.value) : null,
      summary: priorSummary ? clip(priorSummary, 500) : null,
    },
  };
}
