/** The fixed intents message analysis always offers (ai-operations.service.ts analyzeMessageContext). */
export const FIXED_INTENTS = [
  'PRICE_OBJECTION',
  'TIME_OBJECTION',
  'COMPETITOR_OBJECTION',
  'AUTHORITY_OBJECTION',
  'HUMAN_REQUEST',
  'FAQ',
  'PAYMENT_CONFIRMATION',
  'FOLLOWUP_REQUEST',
  'CANCEL_REQUEST',
  'PROPOSAL_REQUEST',
  'QUALIFICATION_ANSWER',
  'ANGRY_CUSTOMER',
  'CONTRACT_DISCUSSION',
  'CUSTOM_PRICING_REQUEST',
  'BOT_AUTOREPLY',
  'UNKNOWN',
] as const;

/** Most org custom intents added to the enum (a very large enum hurts structured output). */
export const MAX_CUSTOM_INTENTS = 40;

export interface CustomIntentForAnalysis {
  intentName: string;
  description?: string | null;
}

/** The custom intents that fit the cap, deduped against the fixed list and each other. */
export function customIntentsForAnalysis(
  customIntents: CustomIntentForAnalysis[] | null | undefined,
): { intents: CustomIntentForAnalysis[]; truncated: number } {
  const seen = new Set<string>(FIXED_INTENTS);
  const kept: CustomIntentForAnalysis[] = [];
  for (const ci of customIntents ?? []) {
    const name = String(ci?.intentName ?? '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    kept.push({ intentName: name, description: ci.description ?? null });
  }
  return { intents: kept.slice(0, MAX_CUSTOM_INTENTS), truncated: Math.max(0, kept.length - MAX_CUSTOM_INTENTS) };
}

/**
 * The structured-output schema for message analysis: one intent source for the whole turn
 * (buying signals and sales_intent stage rules read it), tags, escalation and language.
 */
export function buildMessageAnalysisSchema(p: {
  escalationTriggerIds: string[];
  noEscalationTrigger: string;
  playbookEnum: string[];
  customIntents?: CustomIntentForAnalysis[] | null;
}): Record<string, any> {
  const { intents } = customIntentsForAnalysis(p.customIntents);
  return {
    type: 'object',
    properties: {
      intent: {
        type: 'string',
        enum: [...FIXED_INTENTS, ...intents.map((c) => c.intentName)],
      },
      intentConfidence: {
        type: 'number',
        description: 'Confidence that intent is right, from 0 to 1 (1 = certain).',
      },
      requiresEscalation: {
        type: 'boolean',
        description:
          'True if the user is asking to talk to a human, demanding a manager, expressing a complaint, making a legal threat, requesting a refund, or showing repeated frustration.',
      },
      escalationReason: {
        type: 'string',
        description: 'A brief explanation of why escalation is required. Empty string if not required.',
      },
      escalationConfidence: {
        type: 'number',
        description: 'Confidence that escalation is needed, from 0 to 100 (percent).',
      },
      escalationTrigger: {
        type: 'string',
        enum: [...p.escalationTriggerIds, p.noEscalationTrigger],
        description:
          'The id of the [ESCALATION INSTRUCTIONS] condition the message meets. NONE if it meets none — then requiresEscalation must be false.',
      },
      matchedTags: {
        type: 'array',
        items: { type: 'string' },
        description:
          'A subset of the availableTags that are relevant to this customer message. Return an empty array if none are relevant.',
      },
      detectedLanguage: {
        type: 'string',
        enum: ['english', 'hindi', 'hinglish', 'other'],
        description:
          'Language of the customer message. STRICT: "नमस्ते"/"मार्बल चाहिए" (Devanagari) → hindi. Roman Hindi like "kya price hai", "mujhe granite chahiye", "rate batao" → hinglish (NOT english). Clear English prose → english. Use "other" ONLY for clearly foreign scripts (Arabic, Russian, etc). Never use other for empty text, media placeholders like "[Image]"/"[other]", or short ok/emoji — pick the best of english/hindi/hinglish from context instead.',
      },
      matchedObjectionPlaybook: {
        type: 'string',
        enum: p.playbookEnum,
        description:
          'The objection type from available playbooks that matches this customer message, or NONE if none match.',
      },
    },
    required: [
      'intent',
      'intentConfidence',
      'requiresEscalation',
      'escalationReason',
      'escalationConfidence',
      'escalationTrigger',
      'matchedTags',
      'detectedLanguage',
      'matchedObjectionPlaybook',
    ],
  };
}
