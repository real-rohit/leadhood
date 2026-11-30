import type { StageProgressionRuleConfig } from '../../../core/database/schema/leads.js';

export type StageProgressionTrigger =
  | 'first_customer_reply'
  | 'memory_qualified'
  | 'sales_intent'
  | 'nurture_intent'
  | 'keyword_any'
  | 'artifact_sent'
  | 'artifact_accepted'
  | 'artifact_rejected'
  | 'outcome';

export type SeedProgressionRule = {
  toStageSlug: string;
  fromStageSlug?: string | null;
  trigger: StageProgressionTrigger;
  config?: StageProgressionRuleConfig;
  minConfidence?: string;
  priority: number;
  enabled?: boolean;
  forwardOnly?: boolean;
};

/** Generic mid-funnel + terminal rules (seed when target slug exists). */
export const GENERIC_PROGRESSION_RULES: SeedProgressionRule[] = [
  {
    toStageSlug: 'contacted',
    trigger: 'first_customer_reply',
    priority: 10,
  },
  {
    toStageSlug: 'qualified',
    trigger: 'memory_qualified',
    minConfidence: '0.75',
    priority: 20,
  },
  {
    toStageSlug: 'proposal',
    trigger: 'sales_intent',
    config: { intent: 'PROPOSAL_REQUEST' },
    priority: 40,
  },
  {
    toStageSlug: 'proposal',
    trigger: 'artifact_sent',
    priority: 45,
  },
  {
    toStageSlug: 'negotiation',
    trigger: 'sales_intent',
    config: { intent: 'CONTRACT_DISCUSSION' },
    priority: 50,
  },
  {
    toStageSlug: 'negotiation',
    trigger: 'sales_intent',
    config: { intent: 'CUSTOM_PRICING_REQUEST' },
    priority: 50,
  },
  {
    toStageSlug: 'negotiation',
    trigger: 'artifact_rejected',
    priority: 55,
  },
  {
    toStageSlug: 'won',
    trigger: 'sales_intent',
    config: { intent: 'PAYMENT_CONFIRMATION' },
    priority: 90,
  },
  {
    toStageSlug: 'won',
    trigger: 'artifact_accepted',
    priority: 90,
  },
  {
    toStageSlug: 'won',
    trigger: 'outcome',
    config: { outcome: 'won' },
    priority: 100,
  },
  {
    toStageSlug: 'lost',
    trigger: 'sales_intent',
    config: { intent: 'CANCEL_REQUEST' },
    priority: 95,
  },
  {
    toStageSlug: 'lost',
    trigger: 'outcome',
    config: { outcome: 'lost' },
    priority: 100,
  },
  {
    toStageSlug: 'future',
    trigger: 'outcome',
    config: { outcome: 'future' },
    priority: 100,
  },
];

/**
 * Marble CRM stone B2B pipeline.
 * Prefer these over legacy ready-to-buy / factory keyword rules when marble
 * mid-funnel stages exist (or when includeMarbleTemplate is forced).
 */
export const MARBLE_CRM_PROGRESSION_RULES: SeedProgressionRule[] = [
  {
    toStageSlug: 'contacted',
    fromStageSlug: 'new',
    trigger: 'first_customer_reply',
    minConfidence: '0.75',
    priority: 10,
  },
  {
    toStageSlug: 'qualified',
    trigger: 'memory_qualified',
    minConfidence: '0.80',
    priority: 30,
  },
  {
    toStageSlug: 'photos_price_shared',
    fromStageSlug: 'qualified',
    trigger: 'artifact_sent',
    minConfidence: '0.75',
    priority: 40,
  },
  {
    toStageSlug: 'interested_follow_up',
    fromStageSlug: 'photos_price_shared',
    trigger: 'keyword_any',
    config: {
      keywords: [
        'interested hu',
        'interested hain',
        'price theek hai',
        'material pasand hai',
        'aur photos bhejo',
        'aur stock dikhao',
        'family se discuss karke batata hu',
        'client se discuss karke batata hu',
        'partner se discuss karke batata hu',
        'thoda time do',
        'baad mein confirm karta hu',
        'follow up karna',
        'call karna',
        'kal baat karte hain',
        'final karke batata hu',
      ],
    },
    minConfidence: '0.75',
    priority: 50,
  },
  {
    // Display name: Visit / Video Call Planned (stable slug kept for existing orgs)
    toStageSlug: 'ready_to_visit_factory',
    trigger: 'keyword_any',
    config: {
      keywords: [
        'factory aana hai',
        'factory aaunga',
        'factory aaenge',
        'factory visit karna hai',
        'visit plan karna hai',
        'kishangarh aana hai',
        'stock dekhna hai',
        'material dekhna hai',
        'godown dekhna hai',
        'video call karni hai',
        'video call par dikhao',
        'live stock dikhao',
        'video par material dikhao',
        'video selection karni hai',
      ],
    },
    minConfidence: '0.75',
    priority: 60,
  },
  {
    // Display name: Order Confirmation Pending ← from Material Selection
    toStageSlug: 'proposal',
    fromStageSlug: 'ready_to_buy_on_call',
    trigger: 'keyword_any',
    config: {
      keywords: [
        'material select ho gaya',
        'slab select ho gaya',
        'lot select ho gaya',
        'final quantity bhejo',
        'final rate batao',
        'best price batao',
        'quotation bhejo',
        'proforma invoice bhejo',
        'PI bhejo',
        'transport ke saath rate bhejo',
        'payment details bhejo',
        'bank details bhejo',
        'order final karna hai',
        'booking karni hai',
      ],
    },
    minConfidence: '0.80',
    priority: 80,
  },
  {
    toStageSlug: 'future',
    trigger: 'nurture_intent',
    config: { nurtureIntentSlug: 'future_requirement' },
    minConfidence: '0.80',
    priority: 90,
  },
];

/** @deprecated Prefer MARBLE_CRM_PROGRESSION_RULES — kept for orgs without marble stages. */
export const STONE_B2B_PROGRESSION_RULES: SeedProgressionRule[] = [
  {
    toStageSlug: 'ready_to_buy_on_call',
    trigger: 'nurture_intent',
    config: { nurtureIntentSlug: 'purchase_intent' },
    priority: 35,
  },
  {
    toStageSlug: 'ready_to_buy_on_call',
    trigger: 'keyword_any',
    config: {
      keywords: [
        'ready to buy',
        'call me',
        'phone call',
        'on call',
        'call pe',
        'call par',
        'phone pe baat',
        'call karo',
        'decide on call',
      ],
    },
    priority: 34,
  },
  {
    toStageSlug: 'ready_to_visit_factory',
    trigger: 'keyword_any',
    config: {
      keywords: [
        'factory visit',
        'visit factory',
        'factory aana',
        'factory aao',
        'site visit',
        'visit the factory',
        'factory dekhna',
        'factory dekhunga',
        'come to factory',
        'factory pe aana',
      ],
    },
    priority: 36,
  },
];

const MARBLE_STAGE_SLUGS = [
  'photos_price_shared',
  'interested_follow_up',
  'requirement_collected',
  'visit_video_call_scheduled',
] as const;

/** Generic rules that Marble replaces (Won/Lost/Negotiation stay outcome-only or manual). */
const GENERIC_SKIP_WHEN_MARBLE = new Set([
  'proposal|sales_intent|{"intent":"PROPOSAL_REQUEST"}',
  'proposal|artifact_sent|{}',
  'negotiation|sales_intent|{"intent":"CONTRACT_DISCUSSION"}',
  'negotiation|sales_intent|{"intent":"CUSTOM_PRICING_REQUEST"}',
  'negotiation|artifact_rejected|{}',
  'won|sales_intent|{"intent":"PAYMENT_CONFIRMATION"}',
  'won|artifact_accepted|{}',
  'lost|sales_intent|{"intent":"CANCEL_REQUEST"}',
  // contacted / qualified replaced by marble versions with fromStage / higher conf
  'contacted|first_customer_reply|{}',
  'qualified|memory_qualified|{}',
]);

function identityKey(rule: SeedProgressionRule): string {
  return `${rule.toStageSlug}|${rule.trigger}|${JSON.stringify(rule.config || {})}`;
}

export function buildDefaultProgressionRules(
  existingStageSlugs: Set<string>,
  options?: {
    includeStoneTemplate?: boolean;
    includeMarbleTemplate?: boolean;
  },
): SeedProgressionRule[] {
  const hasMarbleStages = MARBLE_STAGE_SLUGS.some((s) =>
    existingStageSlugs.has(s),
  );
  const includeMarble =
    options?.includeMarbleTemplate === true || hasMarbleStages;

  const includeStone =
    !includeMarble &&
    (options?.includeStoneTemplate === true ||
      existingStageSlugs.has('ready_to_buy_on_call') ||
      existingStageSlugs.has('ready_to_visit_factory'));

  /** Map canonical slugs → actual org slug when display names differ. */
  const resolveSlug = (canonical: string): string | null => {
    if (existingStageSlugs.has(canonical)) return canonical;
    if (canonical === 'future') {
      for (const s of existingStageSlugs) {
        if (s === 'future' || s.includes('future') || s.includes('nurture_later')) {
          return s;
        }
      }
    }
    return null;
  };

  const candidates = [
    ...(includeMarble
      ? GENERIC_PROGRESSION_RULES.filter(
          (r) => !GENERIC_SKIP_WHEN_MARBLE.has(identityKey(r)),
        )
      : GENERIC_PROGRESSION_RULES),
    ...(includeMarble ? MARBLE_CRM_PROGRESSION_RULES : []),
    ...(includeStone ? STONE_B2B_PROGRESSION_RULES : []),
  ];

  const out: SeedProgressionRule[] = [];
  for (const rule of candidates) {
    const resolved = resolveSlug(rule.toStageSlug);
    if (!resolved) continue;
    if (rule.fromStageSlug) {
      const fromResolved = resolveSlug(rule.fromStageSlug);
      if (!fromResolved) continue;
      out.push({
        ...rule,
        toStageSlug: resolved,
        fromStageSlug: fromResolved,
      });
      continue;
    }
    out.push({
      ...rule,
      toStageSlug: resolved,
    });
  }
  return out;
}
