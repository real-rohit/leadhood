import {
  buildLeadProfile,
  profileIndex,
  profileValue,
  profileEntryForRole,
  type LeadProfile,
} from '../../leads/utils/lead-profile.util.js';

const ESCALATION_HOLDING_SIGNATURES = [
  /connecting you with our team/i,
  /someone will (be with you|connect with you) shortly/i,
  /i have notified my team/i,
  /our team has everything they need/i,
  /will connect with you shortly/i,
  /thank you for reaching out/i,
  /thank you for your patience/i,
  /thank you for sharing all the details/i,
];

export interface EscalationHoldingMessageParams {
  customerName?: string | null;
  agentName?: string | null;
  agentWhatsapp?: string | null;
  escalationReason?: string | null;
  extractedData?: Record<string, unknown>;
  /**
   * The lead profile (buildLeadProfile with lead_states.facts and the org's Lead Fields). Without
   * one, extractedData alone is resolved through the starter dictionary.
   */
  profile?: LeadProfile;
}

export function isEscalationHoldingMessage(
  text: string,
  metadata?: Record<string, unknown> | null,
): boolean {
  if (metadata?.isEscalationHolding === true) {
    return true;
  }

  const normalized = text.trim();
  if (!normalized) {
    return false;
  }

  return ESCALATION_HOLDING_SIGNATURES.some((pattern) =>
    pattern.test(normalized),
  );
}

function resolveCustomerName(
  customerName: string | null | undefined,
  profile: LeadProfile,
): string | null {
  const nameField = profileIndex(profile).forStorage('name');
  const candidates = [
    customerName,
    nameField ? profileValue(profile, nameField.key) : undefined,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  }

  return null;
}

function buildContextSnippet(
  profile: LeadProfile,
  escalationReason?: string | null,
): string {
  // Only a requirement the customer actually stated: saved by the AI from their words or set by an
  // agent. Seeded / inferred values (template continuity, routing guesses in extracted_data) are not
  // the customer's request — "I've noted your request for marble" to a granite buyer is wrong.
  const material = profileEntryForRole(profile, 'material');
  const product =
    material && (material.source === 'ai' || material.source === 'human')
      ? material.value
      : undefined;
  if (typeof product === 'string' && product.trim()) {
    return `your request for ${product.trim().toLowerCase()}`;
  }

  const reason = escalationReason?.trim() || '';
  if (/angry/i.test(reason)) {
    return 'your concern';
  }
  // A Validate hold carries the judge's rule text, not the customer's request.
  if (/human|escalat/i.test(reason) && !/blocked by validate/i.test(reason)) {
    return 'your request to speak with our team';
  }
  if (/max retries/i.test(reason)) {
    return 'your request';
  }
  if (/api failure|provider/i.test(reason)) {
    return 'your request';
  }

  return 'your request';
}

export function buildEscalationHoldingMessage(
  params: EscalationHoldingMessageParams,
): string {
  const profile =
    params.profile ??
    buildLeadProfile({ extractedData: params.extractedData || {} });
  const customerName = resolveCustomerName(params.customerName, profile);
  const greeting = customerName ? `Hi ${customerName}` : 'Hi';
  const contextSnippet = buildContextSnippet(profile, params.escalationReason);

  const agentName =
    typeof params.agentName === 'string' ? params.agentName.trim() : '';
  const agentWhatsapp =
    typeof params.agentWhatsapp === 'string'
      ? params.agentWhatsapp.replace(/[^0-9+]/g, '').trim()
      : '';

  if (agentName && agentWhatsapp) {
    return `${greeting}, I've noted ${contextSnippet}. ${agentName} from our team (WhatsApp: ${agentWhatsapp}) will connect with you shortly to help with the details.`;
  }

  if (agentName) {
    return `${greeting}, I've noted ${contextSnippet}. ${agentName} from our team will connect with you shortly to help with the details.`;
  }

  return `${greeting}, I've noted ${contextSnippet}. Someone from our team will connect with you shortly. We appreciate your patience!`;
}

export function parseOutboundMessageContent(content: string): string {
  try {
    const parsed = JSON.parse(content);
    if (typeof parsed?.message === 'string') {
      return parsed.message;
    }
  } catch {
    // Plain text content
  }

  return content;
}
