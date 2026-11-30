/**
 * Pricing asks should be answered from catalog/goals — not mid-chat escalations.
 * Explicit human request / anger still escalate.
 */

const PRICE_ASK_RE =
  /\b(rate|rates|price|prices|pricing|quote|quotation|cost|costs|kitna|kitne|daam|bhav|rate\s*list|price\s*list)\b/i;

const HUMAN_REQUEST_RE =
  /\b(talk\s+to\s+(a\s+)?human|speak\s+to\s+(a\s+)?human|human\s+agent|real\s+person|manager|supervisor|call\s+me|phone\s+me|agent\s+se\s+baat|insan\s+se\s+baat)\b/i;

const PRICE_ASK_INTENTS = new Set([
  'PRICE_OBJECTION',
  'CUSTOM_PRICING_REQUEST',
  'PRICE_INQUIRY',
  'PROPOSAL_REQUEST',
]);

const HARD_ESCALATE_INTENTS = new Set([
  'ANGRY_CUSTOMER',
  'HUMAN_REQUEST',
]);

export function isPriceAskText(text: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  return PRICE_ASK_RE.test(text);
}

export function isPriceAskIntent(intent: string | null | undefined): boolean {
  if (!intent) return false;
  const key = intent.toUpperCase();
  if (PRICE_ASK_INTENTS.has(key)) return true;
  return (
    key.includes('PRICE') ||
    key.includes('PRICING') ||
    key.includes('QUOTE') ||
    key.includes('RATE')
  );
}

export function isExplicitHumanRequestText(
  text: string | null | undefined,
): boolean {
  if (!text?.trim()) return false;
  return HUMAN_REQUEST_RE.test(text);
}

/**
 * True when an escalation reason/intent is only about asking for rate/price/quote
 * (not anger / explicit human request).
 */
export function isPriceAskOnlyEscalation(params: {
  intent?: string | null;
  reason?: string | null;
  message?: string | null;
}): boolean {
  const intent = (params.intent || '').toUpperCase();
  if (HARD_ESCALATE_INTENTS.has(intent)) return false;

  const reason = params.reason || '';
  const message = params.message || '';

  if (isExplicitHumanRequestText(reason) || isExplicitHumanRequestText(message)) {
    return false;
  }

  const reasonLooksPrice =
    isPriceAskText(reason) ||
    /pricing information|asking for (the )?price|asked for price|asking for (the )?rate|asked for (product )?rates/i.test(
      reason,
    );

  const intentLooksPrice = isPriceAskIntent(intent);
  const messageLooksPrice = isPriceAskText(message);

  if (!reasonLooksPrice && !intentLooksPrice) return false;

  // Anger / abuse in reason → not a pure price ask
  if (/\b(angry|abuse|abusive|threat|legal|refund)\b/i.test(reason)) {
    return false;
  }

  return reasonLooksPrice || (intentLooksPrice && messageLooksPrice);
}

/** Sticky signal: customer asked for pricing at some point in the conversation. */
export function shouldMarkCustomerAskedForPricing(params: {
  intent?: string | null;
  message?: string | null;
}): boolean {
  if (isPriceAskIntent(params.intent)) return true;
  return isPriceAskText(params.message);
}

/** Org escalation rules that tell AI to escalate on price asks — do not inject. */
export function isPriceAskEscalationRuleText(
  rule: string | null | undefined,
): boolean {
  if (!rule?.trim()) return false;
  const lower = rule.toLowerCase();
  const mentionsPrice =
    lower.includes('price') ||
    lower.includes('pricing') ||
    lower.includes('rate') ||
    lower.includes('quote') ||
    lower.includes('daam') ||
    lower.includes('bhav');
  if (!mentionsPrice) return false;
  return (
    lower.includes('escalat') ||
    lower.includes('human') ||
    lower.includes('agent') ||
    lower.includes('handoff') ||
    lower.includes('hand off')
  );
}

export const CUSTOMER_ASKED_FOR_PRICING_KEY = 'customer_asked_for_pricing';
