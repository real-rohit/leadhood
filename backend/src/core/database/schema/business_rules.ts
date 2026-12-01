import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  boolean,
  decimal,
  integer,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { products } from './products.js';
import { users } from './users.js';
import { nurtureSegments } from './nurture.js';

// 1. Business Description
export const businessProfiles = pgTable(
  'business_profiles',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' })
      .unique(),
    companyName: varchar('company_name', { length: 255 }).notNull(),
    industry: varchar('industry', { length: 255 }),
    description: text('description'),
    targetAudience: text('target_audience'),
    toneOfVoice: varchar('tone_of_voice', { length: 100 }), // 'professional', 'friendly', 'authoritative'
    agentIdentityName: varchar('agent_identity_name', { length: 100 }), // e.g., "Palak"
    agentPersona: text('agent_persona'), // description of the persona
    /**
     * Single-agent architecture (2026-09-24) — free-form prompt override, migrated from the removed
     * `ai_agent_profiles.prompt` column now that an org runs one AI identity, not several profiles.
     * See ai-orchestration-redesign/06-current-state-and-resume-guide.md §10s.
     */
    advancedPrompt: text('advanced_prompt'),
    /** What the AI is for: 'sales' (default) or 'support' — helps people, never sells (customer-type-mode.util.ts). */
    aiPurpose: varchar('ai_purpose', { length: 20 }).$type<'sales' | 'support'>().default('sales').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('business_profiles_org_idx').on(table.organizationId)],
);

// 2. Pricing Rules (Tied to products or global)
export const pricingRules = pgTable(
  'pricing_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'cascade',
    }), // Nullable for global rules
    ruleType: varchar('rule_type', { length: 50 }).notNull(), // 'minimum_price_floor', 'volume_discount'
    condition: jsonb('condition')
      .$type<Record<string, any>>()
      .default({})
      .notNull(), // e.g., { "minQuantity": 100 }
    discountPercentage: decimal('discount_percentage', {
      precision: 5,
      scale: 2,
    }),
    discountAmount: decimal('discount_amount', { precision: 12, scale: 2 }),
    minimumPrice: decimal('minimum_price', { precision: 12, scale: 2 }), // The absolute floor price for AI negotiation
    isActive: boolean('is_active').default(true).notNull(),
    // AI orchestration redesign, Phase 2 (see ai-orchestration-redesign/02-plan.md): versioning/audit
    // fields on the config tables the live chat prompt and MCP tools both read.
    version: integer('version').default(1).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('pricing_rules_org_idx').on(table.organizationId),
    index('pricing_rules_product_idx').on(table.productId),
  ],
);

// 4. Escalation Rules
export const escalationRules = pgTable(
  'escalation_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    rule: text('rule').notNull(),
    priority: varchar('priority', { length: 20 }).default('medium'), // 'low', 'medium', 'high', 'urgent'
    isActive: boolean('is_active').default(true).notNull(),
    version: integer('version').default(1).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('escalation_rules_org_idx').on(table.organizationId)],
);

// 5. Negotiation Rules
export const negotiationRules = pgTable(
  'negotiation_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' })
      .unique(),
    maxDiscountPercent: decimal('max_discount_percent', {
      precision: 5,
      scale: 2,
    }).default('10.00'),
    autoApprovalDiscountPercent: decimal('auto_approval_discount_percent', {
      precision: 5,
      scale: 2,
    }).default('5.00'),
    approvalRequiredAmount: decimal('approval_required_amount', {
      precision: 12,
      scale: 2,
    }),
    allowCustomPricing: boolean('allow_custom_pricing')
      .default(false)
      .notNull(),
    allowProductSubstitution: boolean('allow_product_substitution')
      .default(true)
      .notNull(),
    allowPaymentPlanNegotiation: boolean('allow_payment_plan_negotiation')
      .default(true)
      .notNull(),
    version: integer('version').default(1).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('negotiation_rules_org_idx').on(table.organizationId)],
);

// 6. Approval Requests
export const approvalRequests = pgTable(
  'approval_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    artifactId: uuid('artifact_id').notNull(),
    requestedDiscount: decimal('requested_discount', {
      precision: 5,
      scale: 2,
    }).notNull(),
    approvedDiscount: decimal('approved_discount', { precision: 5, scale: 2 }),
    status: varchar('status', { length: 50 }).default('pending').notNull(), // 'pending', 'approved', 'rejected', 'countered'
    reason: text('reason'),
    requestedBy: varchar('requested_by', { length: 50 })
      .default('AI')
      .notNull(),
    decisionMakerId: uuid('decision_maker_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('approval_requests_org_idx').on(table.organizationId),
    index('approval_requests_artifact_idx').on(table.artifactId),
  ],
);

// 7. Objection Playbooks
export const objectionPlaybooks = pgTable(
  'objection_playbooks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    objectionType: varchar('objection_type', { length: 50 }).notNull(),
    responseFramework: varchar('response_framework', { length: 500 }),
    goal: text('goal'),
    instructions: text('instructions').notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    isCustom: boolean('is_custom').default(false).notNull(),
    /**
     * AI orchestration redesign (see ai-orchestration-redesign/02-plan.md). Null = applies to every
     * segment (today's behavior, unchanged). Set = this objection response is specific to one
     * customer segment — e.g. a builder's "too expensive" objection needs a different response than
     * a home buyer's, per the real per-segment scripts found in the "Ankit Singhal" production
     * process (same-lot/wastage framing for builders vs. "material lasts 30-40 years" for home
     * buyers). Matches the nullable-for-global pattern already used elsewhere in L2.
     */
    segmentId: uuid('segment_id').references(() => nurtureSegments.id, {
      onDelete: 'cascade',
    }),
    version: integer('version').default(1).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('objection_playbooks_org_idx').on(table.organizationId),
    index('objection_playbooks_segment_idx').on(table.segmentId),
  ],
);

/**
 * A single field a segment (or, in the merged view — see
 * orchestration-v2/resolve-required-fields.util.ts — a stage too) needs collected. Exported so
 * callers outside this schema file (the field-resolution util, tests) can reference the shape
 * without re-declaring it.
 */
export interface SegmentRequiredField {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'array';
  enumValues?: string[];
  description?: string;
}

/**
 * AI orchestration redesign (see ai-orchestration-redesign/02-plan.md). Per-(org, segment)
 * qualification config — the answer to "can stage exit-criteria alone handle very different
 * customer types?" (no — this is the second axis, segment, alongside stage). Replaces what the
 * live Goal Engine currently encodes as a giant hand-written node description + hardcoded
 * extractionSchema per segment branch (see the "Ankit Singhal" production process: 7+ segments,
 * each with its own required fields, script/tone, and handoff contact). One row per segment;
 * MCP-editable like the rest of L2.
 */
export const segmentPlaybooks = pgTable(
  'segment_playbooks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    segmentId: uuid('segment_id')
      .notNull()
      .references(() => nurtureSegments.id, { onDelete: 'cascade' }),
    /** Fields to extract for this segment — replaces a goal-engine node's extractionSchema. */
    requiredFields: jsonb('required_fields')
      .$type<SegmentRequiredField[]>()
      .default([])
      .notNull(),
    /** Segment-specific tone/script guidance — replaces a goal-engine node's giant description. */
    toneGuidance: text('tone_guidance'),
    /**
     * What this customer type IS to the engine (orchestration-v2/customer-type-mode.util.ts):
     * sell (default) = normal selling; collect = the contact sells TO us (vendor / supplier) — the AI
     * never pitches and records offerings instead; ignore = the AI pauses on these chats.
     */
    mode: varchar('mode', { length: 16 })
      .$type<'sell' | 'collect' | 'ignore' | 'support'>()
      .default('sell')
      .notNull(),
    /**
     * A contact of this type writes while the AI is off on the chat (tasks/utils/paused-reply-gate):
     * auto = the usual rules; off = never a task; low / normal = a task of that priority even when
     * the chat carries an AI stop label (e.g. a supplier the team wants to hear from).
     */
    replyTask: varchar('reply_task', { length: 16 })
      .$type<'auto' | 'off' | 'low' | 'normal'>()
      .default('auto')
      .notNull(),
    handoffContactName: varchar('handoff_contact_name', { length: 255 }),
    handoffContactPhone: varchar('handoff_contact_phone', { length: 50 }),
    isActive: boolean('is_active').default(true).notNull(),
    version: integer('version').default(1).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('segment_playbooks_org_idx').on(table.organizationId),
    uniqueIndex('segment_playbooks_org_segment_uidx').on(
      table.organizationId,
      table.segmentId,
    ),
  ],
);

// 8. Custom AI Intents
export const customIntents = pgTable(
  'custom_intents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .references(() => organizations.id, { onDelete: 'cascade' })
      .notNull(),
    intentName: text('intent_name').notNull(),
    description: text('description').notNull(),
    scoreWeight: integer('score_weight').default(10).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    version: integer('version').default(1).notNull(),
    updatedBy: uuid('updated_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('custom_intents_org_idx').on(table.organizationId)],
);

// NOTE: `flow_graphs` (per-`ai_agent_profiles` node/edge flow builder) previously lived here —
// deleted during the single-agent AI orchestration removal (2026-09-24, see
// ai-orchestration-redesign/06-current-state-and-resume-guide.md §10s). Its frontend
// (flow-builder/ConfigSidebar.tsx, CustomNodes.tsx) was already fully orphaned (zero imports)
// before this removal.

// NOTE: an orphaned `processes` table (nodes/edges jsonb, unused) previously lived here — deleted
// during the AI orchestration redesign (see ai-orchestration-redesign/03-task-tracker.md Phase 4).
// It was never queried anywhere in the codebase; confirmed via findings doc §12 follow-up. The
// process/goal engine's own tables (process_definitions etc.) were dropped in migration 0231.
