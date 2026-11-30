import type { AiMemory } from '../core/database/schema/leads.js';
import { resolveDisplayPhone } from '../modules/leads/utils/phone.util.js';
import {
  buildLeadProfile,
  DECLINED,
  NOT_RELEVANT,
  profileAsFacts,
  profileFields,
  profileIndex,
} from '../modules/leads/utils/lead-profile.util.js';
import type { LeadFieldIndex } from '../modules/leads/utils/lead-fields.util.js';

const LONG_SUMMARY_FIELDS = new Set([
  'summary',
  'timeline',
  'description',
  'notes',
  'detail',
  'next_action',
  'last_handoff_reason',
  'planned_message',
]);

const SKIP_SUMMARY_KEYS = new Set([
  'last_updated',
  'followup_count',
  'followup_shared_product_ids',
  'buying_signals',
  'competitors',
  'commitments',
  'objections',
  'decision_makers',
]);

function isConfidenceKey(key: string): boolean {
  return key.includes('confidence') || key.endsWith('_confidence');
}

function isPhoneLikeSummaryLabel(label: string): boolean {
  const lower = label.toLowerCase();
  return (
    lower.includes('phone') ||
    lower.includes('mobile') ||
    lower.includes('whatsapp')
  );
}

export type LeadSummaryItem = {
  label: string;
  value: string;
  fullWidth?: boolean;
};

export type BuildLeadSummaryInput = {
  /** lead_states.facts — what the reply engine saves. */
  facts?: Record<string, unknown> | null;
  /** lead_states.extracted_data */
  leadStateData?: Record<string, unknown> | null;
  /** lead_conversation_states.extracted_data (below the lead's own extracted_data). */
  conversationStateData?: Record<string, unknown> | null;
  customerData?: Record<string, unknown> | null;
  aiMemory?: Partial<AiMemory> | null;
  phone?: string | null;
  stageName?: string | null;
  leadName?: string | null;
  /** The org's Lead Fields; default = the starter dictionary. */
  index?: LeadFieldIndex;
};

/** ai_memory notes that are not lead fields but belong on the card. */
const MEMORY_NOTES: Array<[keyof AiMemory & string, string]> = [
  ['intent', 'Intent'],
  ['next_action', 'Next Action'],
  ['last_handoff_reason', 'Last Handoff Reason'],
];

/**
 * The "what we know" card for a lead (escalations, escalation tasks, follow-up monitor): the AI
 * summary, then every field of the merged lead profile (facts > extracted_data > customer_data >
 * ai_memory, in the org's Lead Fields with aliases resolved), then a few ai_memory notes.
 */
export function buildLeadSummary(
  input: BuildLeadSummaryInput,
): LeadSummaryItem[] {
  const mem = (input.aiMemory || {}) as Record<string, unknown>;
  const profile = buildLeadProfile({
    facts: input.facts,
    extractedData: {
      ...(input.conversationStateData || {}),
      ...(input.leadStateData || {}),
    },
    customerData: input.customerData,
    aiMemory: mem,
    index: input.index,
  });
  const index = profileIndex(profile);
  const rows: LeadSummaryItem[] = [];

  const displayPhone = resolveDisplayPhone({
    leadPhone: input.phone,
    extractedData: profileAsFacts(profile),
  });

  const push = (key: string, label: string, value: string) =>
    rows.push({
      label,
      value,
      fullWidth:
        LONG_SUMMARY_FIELDS.has(key.toLowerCase()) ||
        LONG_SUMMARY_FIELDS.has(key) ||
        value.length > 80,
    });

  const summary = typeof mem.summary === 'string' ? mem.summary.trim() : '';
  if (summary) push('summary', 'Summary', summary);

  for (const f of profileFields(profile)) {
    // Phone is added once below (real numbers only, never PSIDs / duplicate aliases).
    if (index.field(f.key)?.storage === 'phone') continue;
    if (f.value === DECLINED || f.value === NOT_RELEVANT) continue;
    if (SKIP_SUMMARY_KEYS.has(f.key) || isConfidenceKey(f.key)) continue;
    if (typeof f.value === 'object' && !Array.isArray(f.value)) continue;
    if (isPhoneLikeSummaryLabel(f.label)) continue;
    push(f.key, f.label, f.display);
  }

  for (const [key, label] of MEMORY_NOTES) {
    const v =
      mem[key] ??
      (key === 'intent'
        ? (input.leadStateData?.intent ?? input.conversationStateData?.intent)
        : undefined);
    if (typeof v === 'string' && v.trim()) push(key, label, v.trim());
  }

  const shortRows = rows.filter((r) => !r.fullWidth).slice(0, 10);
  const longRows = rows.filter((r) => r.fullWidth);
  const mergedRows = [...shortRows, ...longRows];

  if (displayPhone) mergedRows.push({ label: 'Phone', value: displayPhone });

  if (
    input.stageName &&
    !mergedRows.some((r) => r.label.toLowerCase() === 'stage')
  ) {
    mergedRows.unshift({ label: 'Stage', value: input.stageName });
  }

  if (mergedRows.length === 0 && input.leadName) {
    mergedRows.push({ label: 'Lead', value: input.leadName });
  }

  return mergedRows;
}
