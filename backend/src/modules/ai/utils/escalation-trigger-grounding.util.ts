import { isPriceAskEscalationRuleText } from './ai-price-ask.util.js';

/**
 * Understand-step escalation grounding (§10ag). `analyzeMessageContext` used to return a free-text
 * `escalationReason`, so the model could escalate for a reason on no list at all — confirmed live on
 * gemini-3.1-flash-lite: a Namibia quarry-work enquiry escalated as "a complex business inquiry
 * outside the scope of standard retail sales", while the org's only triggers are human request /
 * manager / anger / repeated frustration (and it has an explicit "Do Not Escalate B2B Clients"
 * rule). Each trigger now gets a short id the model must return in `escalationTrigger`; an
 * escalation naming no listed trigger is discarded deterministically. No extra LLM call.
 */

export interface EscalationTrigger {
  id: string;
  text: string;
}

const BASE_TRIGGERS = [
  'A request to talk to a human or agent',
  'A demand for a manager or supervisor',
  'A severe complaint, abusive language, or extreme anger (Angry Customer)',
  'Repeated frustration after the AI has already tried to help',
];

// Used only when the org has no escalation rules of its own (unchanged from before).
const DEFAULT_CUSTOM_TRIGGERS = [
  'A refund request',
  'A legal threat or contract discussion (e.g., NDA, terms of service, redlines)',
];

export const NO_ESCALATION_TRIGGER = 'NONE';

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Base triggers + the org's active custom rules (price-ask rules still omitted, as before), with
 * custom rules that merely repeat a base trigger dropped — the prompt used to list them twice.
 */
export function buildEscalationTriggers(
  escalationRules: Array<{ rule?: string | null; priority?: string | null }> | null | undefined,
): EscalationTrigger[] {
  const texts = [...BASE_TRIGGERS];
  const seen = new Set(texts.map(normalize));

  const hasCustom = Array.isArray(escalationRules) && escalationRules.length > 0;
  const custom = hasCustom
    ? escalationRules!
        .filter((r) => r?.rule && !isPriceAskEscalationRuleText(r.rule))
        .map((r) => `${String(r.rule).trim()}${r.priority ? ` (Priority: ${r.priority})` : ''}`)
    : DEFAULT_CUSTOM_TRIGGERS;

  for (const text of custom) {
    const bare = normalize(text.replace(/\s*\(Priority: [^)]*\)\s*$/, ''));
    if (seen.has(bare)) continue;
    seen.add(bare);
    texts.push(text);
  }

  return texts.map((text, i) => ({ id: `T${i + 1}`, text }));
}

// Intents that are themselves a listed trigger — never discarded, even if the id was left out.
const SELF_EVIDENT_ESCALATION_INTENTS = new Set(['HUMAN_REQUEST', 'ANGRY_CUSTOMER']);

/**
 * Keeps an escalation only if it names one of the listed trigger ids. Returns the (possibly
 * modified) result plus the discarded reason, if any, for logging.
 */
export function groundEscalationDecision<
  R extends {
    requiresEscalation: boolean;
    escalationReason: string;
    escalationTrigger?: string;
    intent?: string;
  },
>(result: R, triggers: EscalationTrigger[]): { result: R; discardedReason: string | null } {
  if (!result?.requiresEscalation) return { result, discardedReason: null };
  if (SELF_EVIDENT_ESCALATION_INTENTS.has(String(result.intent || '').toUpperCase())) {
    return { result, discardedReason: null };
  }
  const trigger = String(result.escalationTrigger || '').trim().toUpperCase();
  if (trigger && trigger !== NO_ESCALATION_TRIGGER && triggers.some((t) => t.id === trigger)) {
    return { result, discardedReason: null };
  }
  return {
    result: { ...result, requiresEscalation: false, escalationReason: '' },
    discardedReason: result.escalationReason || '(no reason given)',
  };
}
