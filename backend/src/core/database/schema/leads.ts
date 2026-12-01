import {
  pgTable,
  uuid,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  pgEnum,
  varchar,
  text,
  decimal,
  integer,
  boolean,
  primaryKey,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { marketingMaterials } from './marketing_materials.js';
import { users } from './users.js';
import { conversations } from './conversations.js';
import { products, productCategories } from './products.js';
import { nurtureSegments, nurtureEngagementStatuses } from './nurture.js';
import { customers, type CustomerPurchaseProduct } from './customers.js';

export const leadStageKindEnum = pgEnum('lead_stage_kind', [
  'open',
  'won',
  'lost',
  'future',
]);

export const leadStages = pgTable(
  'lead_stages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    /** Stable rename-safe id for auto-move rules (e.g. ready_to_buy_on_call). */
    slug: varchar('slug', { length: 255 }),
    color: varchar('color', { length: 50 }),
    order: integer('order').default(0).notNull(),
    /** Terminal vs open pipeline — replaces name.includes('won'|'lost') matching. */
    kind: leadStageKindEnum('kind').notNull().default('open'),
    /**
     * AI orchestration redesign, Phase 3 (see ai-orchestration-redesign/02-plan.md at repo root):
     * machine-checkable facts that must be true before a lead is allowed to advance OUT of this
     * stage. Each entry: { key: string, label: string }. `key` is looked up against the lead's
     * `lead_states.facts` (see leads.ts leadStates.facts) by `propose-stage-change.gate.ts` — a
     * missing or falsy fact blocks the move with a structured reason instead of silently allowing a
     * deal to skip ahead. Empty array = no gate (any evidence is accepted). MCP-editable (same
     * surface as the rest of the org's stage config) — these are drafts seeded from stage names and
     * marble/granite domain context; the org owner should review/adjust via MCP.
     */
    exitCriteria: jsonb('exit_criteria')
      .$type<Array<{ key: string; label: string }>>()
      .default([])
      .notNull(),
    /**
     * AI orchestration redesign — replacement for Goal Engine's dead terminal-handoff trigger (see
     * ai-orchestration-redesign/06-current-state-and-resume-guide.md §10c and
     * 04-market-research-and-best-practices.md §8). Orthogonal to `kind` (which is terminal-vs-open
     * pipeline bookkeeping — won/lost/future/open), this marks "a lead REACHING this stage means a
     * human should take over," the deterministic "qualified" trigger researched there (Decagon's
     * "route to a human once discovery criteria are satisfied", Intercom's data-attribute
     * "Escalation Rules"). Checked by `StageProgressionService.evaluate` only on an actual AUTOMATED
     * move into this stage — not on a manual/human-driven stage change, since a human who just moved
     * the lead themselves is already aware. Deliberately shipped `false` everywhere (same discipline
     * as exit criteria) — which stage(s) mean "qualified" is a content decision for the org
     * owner, not something to guess from a stage name.
     */
    handoffToHuman: boolean('handoff_to_human').default(false).notNull(),
    /** §10bt: entering this stage means the lead is qualified (funnel / ad-ROI reports). Won always counts. */
    countsAsQualified: boolean('counts_as_qualified').default(false).notNull(),
    /**
     * §10bb: when this stage's exit criteria are all met, the lead moves here automatically. Only for
     * the straight parts of the pipeline — branch stages are reached by auto-move rules. Null = off.
     */
    autoAdvanceToStageId: uuid('auto_advance_to_stage_id'),
    /**
     * §10bc: what the AI should do while a lead is in this stage (e.g. the closing script for a
     * "Negotiation" stage). Goes into every reply prompt as [CURRENT STAGE]. Replaces the old
     * process engine's closing mode. Null/empty = no stage-specific instructions.
     */
    aiInstructions: text('ai_instructions'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('lead_stages_org_idx').on(table.organizationId),
    uniqueIndex('lead_stages_org_slug_uidx').on(
      table.organizationId,
      table.slug,
    ),
  ],
);

export const stageProgressionTriggerEnum = pgEnum('stage_progression_trigger', [
  'first_customer_reply',
  'memory_qualified',
  'sales_intent',
  'nurture_intent',
  'keyword_any',
  'artifact_sent',
  'artifact_accepted',
  'artifact_rejected',
  'outcome',
]);

export type StageProgressionRuleConfig = {
  intent?: string;
  nurtureIntentSlug?: string;
  keywords?: string[];
  outcome?: 'won' | 'lost' | 'future';
};

export const stageProgressionRules = pgTable(
  'stage_progression_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    toStageSlug: varchar('to_stage_slug', { length: 255 }).notNull(),
    fromStageSlug: varchar('from_stage_slug', { length: 255 }),
    trigger: stageProgressionTriggerEnum('trigger').notNull(),
    config: jsonb('config')
      .$type<StageProgressionRuleConfig>()
      .default({})
      .notNull(),
    minConfidence: decimal('min_confidence', { precision: 3, scale: 2 })
      .default('0.75')
      .notNull(),
    priority: integer('priority').default(0).notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    forwardOnly: boolean('forward_only').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('stage_progression_rules_org_idx').on(table.organizationId),
    index('stage_progression_rules_org_trigger_idx').on(
      table.organizationId,
      table.trigger,
    ),
  ],
);

export const leadPriorityEnum = pgEnum('lead_priority', [
  'low',
  'medium',
  'high',
  'urgent',
]);

export const leadReviewStatusEnum = pgEnum('lead_review_status', [
  'none',
  'pending_review',
  'resolved',
]);

export interface AiMemory {
  summary: string;
  budget: string | null;
  estimated_value?: number | null;
  budget_confidence?: number;
  timeline: string | null;
  timeline_confidence?: number;
  location?: string | null;
  location_confidence?: number;
  property_type?: string | null;
  property_type_confidence?: number;
  contact_name?: string | null;
  contact_name_confidence?: number;
  competitors: string[];
  objections: {
    price: string | null;
    trust: string | null;
    timing: string | null;
  };
  commitments: string[];
  /** Buying-signal score 0–100, from the org's configured signals (§10az) — not an LLM guess. */
  buying_signals: number;
  /** Evidence for the score: each configured signal detected, once per lead. */
  buying_signal_hits?: Array<{ intent: string; weight: number; at: string }>;
  last_handoff_reason: string | null;
  decision_makers: string[];
  next_action: string | null;
  next_action_delay_minutes?: number | null;
  planned_message?: string | null; // The customer-facing WhatsApp message to send at followup time (NOT the internal next_action instruction)
  intent?: string | null;
  intent_confidence?: number;
  followup_count?: number;
  /** Product IDs already pitched on automated follow-ups — rotate to a new one each send. */
  followup_shared_product_ids?: string[];
  /** Set when silence follow-up cap parks the lead to Future / nurture later. */
  autoParkedNoResponseAt?: string;
  autoParkReason?: string;
  /** Messenger/IG PSID kept after social→WhatsApp phone merge / bridge. */
  social_sender_id?: string;
  /** Original acquisition channel after merge onto a WhatsApp talk thread. */
  origin_channel?: 'whatsapp' | 'instagram' | 'messenger';
  /** Soft-deleted social conversation id after full merge onto WA. */
  merged_from_conversation_id?: string;
  /** Channel we bridged from when continuing nurture on Evolution/WA. */
  evolution_bridge_from_channel?: string;
  last_updated: string;
}

export type LeadSegmentSource = 'human' | 'ai' | 'import' | 'phone';

/**
 * leads.nurture_meta. Writers never store `candidate: null` / `conflict: null`: rebuild
 * `segment` without the key (partial indexes and the review filter test jsonb_typeof = 'object').
 */
export interface LeadNurtureMeta {
  segment?: {
    /** Confidence of the type now in segment_id (1 for human / phone). */
    confidence?: number;
    /** Quoted customer line that justified it ("label:<label>" for a label, "phone country code" for phone). */
    evidence?: string | null;
    evidenceFound?: boolean;
    provider?: string | null;
    model?: string | null;
    /** ISO, last classifier run (written even when nothing changed). */
    classifiedAt?: string;
    /** Customer messages seen at the last run (K counter). */
    customerMsgCount?: number;
    /** Confirmed type a provisional guess sits on top of (mode fallback). */
    previousSegmentId?: string | null;
    /** Last non-applied guess (two-run agreement); key ABSENT when none. */
    candidate?: { slug: string; confidence: number; at: string; runs: number };
    /** AI disagrees with a staff label; key ABSENT when none. */
    conflict?: {
      aiSlug: string;
      aiSegmentId: string;
      aiConfidence: number;
      humanSignal: string;
      humanSlug: string;
      evidence: string | null;
      at: string;
    };
    /** ≤5, "not this type" for 30 days. */
    rejected?: Array<{ slug: string; at: string }>;
    aiGuessBeforeHuman?: { slug: string; confidence: number } | null;
    humanSetAt?: string | null;
    humanSetBy?: string | null;
    /** "last type check failed". */
    lastError?: { at: string; message: string } | null;
    /** A staff-set type contradicts the lead's phone country code (recorded once, not re-classified). */
    phoneMismatchAt?: string | null;
    /** A chat label / tag names a type staff rejected ("not this type", 30 days) — left alone. */
    labelIgnored?: { slug: string; signal: string; at: string } | null;
    /** One-off backfill marker (backfill_segment_sources): the source was inferred, undo by marker. */
    sourceBackfill?: { marker: string; at: string; via: string } | null;
  };
  /** intentId -> last seen ISO (expiry). */
  intents?: Record<string, string>;
}

export const leads = pgTable(
  'leads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    previousLeadId: uuid('previous_lead_id').references(
      (): AnyPgColumn => leads.id,
      { onDelete: 'set null' },
    ),
    dealSequence: integer('deal_sequence').default(1).notNull(),
    /** True while stage.kind is open — enforces one open deal per conversation. */
    isOpen: boolean('is_open').default(true).notNull(),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    name: varchar('name', { length: 255 }).notNull(),
    email: varchar('email', { length: 255 }),
    phone: varchar('phone', { length: 50 }),
    company: varchar('company', { length: 255 }),
    value: decimal('value', { precision: 12, scale: 2 })
      .default('0.00')
      .notNull(),
    tags: jsonb('tags').$type<string[]>().default([]).notNull(),
    stageId: uuid('stage_id').references(() => leadStages.id, {
      onDelete: 'set null',
    }),

    priority: leadPriorityEnum('priority').notNull().default('medium'),
    reviewStatus: leadReviewStatusEnum('review_status')
      .notNull()
      .default('none'),
    customerData: jsonb('customer_data')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    industryData: jsonb('industry_data')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    aiMemory: jsonb('ai_memory')
      .$type<Partial<AiMemory>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    segmentId: uuid('segment_id').references(() => nurtureSegments.id, {
      onDelete: 'set null',
    }),
    /**
     * AI orchestration redesign, segmentation rebuild slice 2 (see
     * ai-orchestration-redesign/02-plan.md §4/§4a and orchestration-v2/resolve-segment-classification-action.util.ts).
     * Null = classified at or above the auto-apply confidence threshold (or never classified).
     * 'provisional' = classified between the provisional and auto-apply thresholds — segmentId was
     * still written (better than leaving a lead unsegmented), but should show a review badge in the
     * dashboard rather than being treated as a confident classification.
     */
    segmentClassificationStatus: varchar('segment_classification_status', {
      length: 20,
    }),
    /** Who set segment_id last: staff (locked for the AI), the classifier, an import or the phone rule. NULL = unknown, treated as AI-set. */
    segmentSource: varchar('segment_source', {
      length: 16,
    }).$type<LeadSegmentSource>(),
    /** Classifier working memory (confidence, evidence, candidate, conflict, rejected types, intent expiry). */
    nurtureMeta: jsonb('nurture_meta')
      .$type<LeadNurtureMeta>()
      .default({})
      .notNull(),
    intentIds: jsonb('intent_ids').$type<string[]>().default([]).notNull(),
    engagementStatusId: uuid('engagement_status_id').references(
      () => nurtureEngagementStatuses.id,
      { onDelete: 'set null' },
    ),
    nurtureSummary: jsonb('nurture_summary')
      .$type<{
        who: string;
        wants: string;
        stuck: string;
        last_topic: string;
        updated_at?: string;
      }>()
      .default({ who: '', wants: '', stuck: '', last_topic: '' })
      .notNull(),
    nfdDueAt: timestamp('nfd_due_at', { withTimezone: true }),
    nurtureDeliveryState: varchar('nurture_delivery_state', { length: 50 })
      .default('none')
      .notNull(),
    /** Where the lead came from — see leads/utils/lead-source.util.ts (§10br). */
    source: varchar('source', { length: 32 }),
    /**
     * WhatsApp opt-in (AI send guard, migration 0310). NULL = normal; 'none' = listed / scraped,
     * one soft intro only until they write; 'opted_out' = the AI never messages them again.
     */
    optinStatus: varchar('optin_status', { length: 16 }).$type<
      'none' | 'opted_out'
    >(),
  },
  (table) => [
    index('leads_organization_id_idx').on(table.organizationId),
    index('leads_stage_id_idx').on(table.stageId),
    index('leads_priority_idx').on(table.priority),
    index('leads_review_status_idx').on(table.reviewStatus),
    index('leads_assigned_user_idx').on(table.assignedUserId),
    index('leads_conversation_idx').on(table.conversationId),
    index('leads_customer_idx').on(table.customerId),
    // At most one open (non-deleted) lead per conversation — allows Deal #2 after Won.
    uniqueIndex('leads_one_open_per_conversation_uidx')
      .on(table.conversationId)
      .where(
        sql`${table.deletedAt} IS NULL AND ${table.conversationId} IS NOT NULL AND ${table.isOpen} = true`,
      ),
    index('leads_org_segment_idx').on(table.organizationId, table.segmentId),
    index('leads_org_engagement_idx').on(
      table.organizationId,
      table.engagementStatusId,
    ),
    index('leads_org_nfd_idx').on(table.organizationId, table.nfdDueAt),
    index('leads_intent_ids_idx').on(table.intentIds),
    index('leads_org_source_idx').on(table.organizationId, table.source),
  ],
);

/** Immutable purchase snapshot created when a lead is Won / marked customer. */
export const customerPurchases = pgTable(
  'customer_purchases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid('customer_id')
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    closedAt: timestamp('closed_at', { withTimezone: true }).notNull(),
    value: decimal('value', { precision: 12, scale: 2 })
      .default('0.00')
      .notNull(),
    currency: varchar('currency', { length: 10 }).default('INR'),
    products: jsonb('products')
      .$type<CustomerPurchaseProduct[]>()
      .default([])
      .notNull(),
    summary: text('summary'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('customer_purchases_lead_uidx').on(table.leadId),
    index('customer_purchases_customer_closed_idx').on(
      table.customerId,
      table.closedAt,
    ),
    index('customer_purchases_org_closed_idx').on(
      table.organizationId,
      table.closedAt,
    ),
  ],
);

export const leadActivities = pgTable(
  'lead_activities',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    type: varchar('type', { length: 50 }).notNull(), // 'stage_change', 'assignment', 'note_added', 'product_interest_updated', 'call', 'email', 'meeting', 'other'
    description: text('description').notNull(),
    performedById: uuid('performed_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    metadata: jsonb('metadata')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    /** Channel the change came through when not the app itself, e.g. 'mcp'. */
    via: varchar('via', { length: 16 }),
    /** Client on that channel, e.g. 'Claude'. */
    viaClient: varchar('via_client', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    /**
     * When it happened: metadata.calledAt for calls, else created_at.
     * Set by the DB trigger lead_activities_set_occurred_at (migration 0356);
     * never write it from app code.
     */
    occurredAt: timestamp('occurred_at', { withTimezone: true }),
  },
  (table) => [
    index('lead_activities_org_idx').on(table.organizationId),
    index('lead_activities_lead_idx').on(table.leadId),
    index('lead_activities_org_lead_type_created_idx').on(
      table.organizationId,
      table.leadId,
      table.type,
      table.createdAt,
    ),
    index('lead_activities_call_org_occurred_idx')
      .on(table.organizationId, table.occurredAt)
      .where(sql`${table.type} = 'call'`),
  ],
);

export const leadProducts = pgTable(
  'lead_products',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    quantity: integer('quantity').default(1).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.leadId, table.productId] }),
    index('lead_products_org_idx').on(table.organizationId),
    index('lead_products_lead_idx').on(table.leadId),
    index('lead_products_product_idx').on(table.productId),
  ],
);

/**
 * Product enquiry line items on a lead.
 * AI may draft rows (source=ai, status=needs_review) but NEVER opens sourcing.
 * Humans review: map_catalog | request_sourcing | reject.
 */
export const leadEnquiryStatusEnum = pgEnum('lead_enquiry_status', [
  'needs_review',
  'mapped',
  'sourcing',
  'sourced',
  'rejected',
]);

export const leadEnquirySourceEnum = pgEnum('lead_enquiry_source', [
  'ai',
  'agent',
  'form',
  'import',
]);

export const leadEnquiryReviewDecisionEnum = pgEnum(
  'lead_enquiry_review_decision',
  ['map_catalog', 'request_sourcing', 'reject'],
);

export type LeadEnquiryMarketQuote = {
  price?: number | string | null;
  currency?: string | null;
  unit?: string | null;
  vendorName?: string | null;
  leadTime?: string | null;
  notes?: string | null;
  photoUrls?: string[];
};

export const leadEnquiries = pgTable(
  'lead_enquiries',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    /** Catalog match when mapped; null while unmapped / sourcing. */
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'set null',
    }),
    /** What the customer asked for (free text). */
    requestedName: varchar('requested_name', { length: 500 }).notNull(),
    quantity: decimal('quantity', { precision: 14, scale: 2 }),
    unit: varchar('unit', { length: 64 }),
    timeline: varchar('timeline', { length: 255 }),
    neededBy: timestamp('needed_by', { withTimezone: true }),
    status: leadEnquiryStatusEnum('status').notNull().default('needs_review'),
    source: leadEnquirySourceEnum('source').notNull().default('agent'),
    reviewDecision: leadEnquiryReviewDecisionEnum('review_decision'),
    rejectionReason: varchar('rejection_reason', { length: 255 }),
    /** AI hint only — never used to auto-route sourcing. */
    suggestedProductId: uuid('suggested_product_id').references(
      () => products.id,
      { onDelete: 'set null' },
    ),
    matchConfidence: decimal('match_confidence', { precision: 5, scale: 4 }),
    reviewedById: uuid('reviewed_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    /** Points at tasks.id when reviewDecision=request_sourcing (no FK — circular schema). */
    sourcingTaskId: uuid('sourcing_task_id'),
    marketQuote: jsonb('market_quote').$type<LeadEnquiryMarketQuote>(),
    /**
     * Customer reference photos (WhatsApp/etc) linked to this enquiry.
     * Prefer storageKey; url is optional fallback.
     */
    referencePhotos: jsonb('reference_photos')
      .$type<Array<{ url?: string; storageKey?: string }>>()
      .default([])
      .notNull(),
    /** Dedup key for AI upserts (normalized name + unit). */
    fingerprint: varchar('fingerprint', { length: 255 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('lead_enquiries_org_idx').on(table.organizationId),
    index('lead_enquiries_lead_idx').on(table.leadId),
    index('lead_enquiries_status_idx').on(table.status),
    index('lead_enquiries_lead_fingerprint_idx').on(
      table.leadId,
      table.fingerprint,
    ),
  ],
);

export const leadNotes = pgTable(
  'lead_notes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    content: text('content').notNull(),
    createdById: uuid('created_by_id').references(() => users.id, {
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
    index('lead_notes_org_idx').on(table.organizationId),
    index('lead_notes_lead_idx').on(table.leadId),
  ],
);

export const followupStatusEnum = pgEnum('followup_status', [
  'scheduled',
  'sent',
  'responded',
  'completed',
  'snoozed',
  'cancelled',
]);

export const followupTypeEnum = pgEnum('followup_type', [
  'ai_initiated',
  'human_initiated',
  'rule_triggered',
]);

export const leadFollowups = pgTable(
  'lead_followups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    assignedToId: uuid('assigned_to_id').references(() => users.id, {
      onDelete: 'set null',
    }),

    type: followupTypeEnum('type').notNull().default('human_initiated'),
    status: followupStatusEnum('status').notNull().default('scheduled'),

    subject: text('subject').notNull(),
    plannedMessage: text('planned_message'),
    aiRationale: text('ai_rationale'),

    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    snoozedUntil: timestamp('snoozed_until', { withTimezone: true }),

    outcome: varchar('outcome', { length: 100 }),
    triggeredByRuleId: uuid('triggered_by_rule_id'),
    campaignId: uuid('campaign_id').references(
      (): AnyPgColumn => followupCampaigns.id,
      { onDelete: 'set null' },
    ),
    /** Marketing library item this follow-up must send (chosen in the app or via MCP). */
    marketingMaterialId: uuid('marketing_material_id').references(
      (): AnyPgColumn => marketingMaterials.id,
      { onDelete: 'set null' },
    ),
    /** AI Employees v2 (migration 0306): the employee that scheduled it (Stop all cancels these). Plain id. */
    createdByEmployeeId: uuid('created_by_employee_id'),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('followups_org_idx').on(table.organizationId),
    index('followups_lead_idx').on(table.leadId),
    index('followups_due_at_idx').on(table.dueAt),
    index('followups_scheduled_due_idx')
      .on(table.dueAt)
      .where(sql`${table.status} = 'scheduled'`),
    index('followups_status_idx').on(table.status),
    index('followups_campaign_idx').on(table.campaignId),
  ],
);

export const followupRules = pgTable(
  'followup_rules',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    ruleName: varchar('rule_name', { length: 255 }).notNull(),
    triggerCondition: varchar('trigger_condition', { length: 100 }).notNull(),
    triggerValue: jsonb('trigger_value')
      .$type<Record<string, any>>()
      .default({}),
    delayHours: integer('delay_hours').default(24).notNull(),
    messageTemplate: text('message_template'),
    aiAssisted: boolean('ai_assisted').default(true).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    priority: integer('priority').default(50).notNull(),
    /**
     * When the rule was switched on (migration 0366). The engine acts only on events after it;
     * NULL = not running (switched off, or saved before the engine existed).
     */
    liveSince: timestamp('live_since', { withTimezone: true }),

    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('followup_rules_org_idx').on(table.organizationId),
    index('followup_rules_active_idx').on(table.isActive),
  ],
);

/** Classic GET /leads query params stored on a campaign (no page/limit). */
export type FollowupCampaignLeadQuery = {
  search?: string;
  stageId?: string;
  assignedUserId?: string;
  priority?: string;
  productId?: string;
  tag?: string;
  startDate?: string;
  endDate?: string;
  hasBudget?: string;
  instanceId?: string;
  segmentId?: string;
  engagementStatusId?: string;
  intentId?: string;
  nurtureDeliveryState?: string;
  metaAdId?: string;
  metaCampaignId?: string;
  metaMatched?: string;
  adIntent?: string;
  leadType?: string;
  phoneCountryCode?: string;
  customerSilentMinDays?: string;
};

export type FollowupCampaignFilterSpec = {
  filters: Array<{
    field: string;
    source: string;
    op: string;
    value?: string | number | boolean | string[];
    aliases?: string[];
  }>;
  logic: 'AND' | 'OR';
  explanation?: string;
  unmappedTerms?: string[];
};

export type FollowupProductSource = 'products' | 'category';

export type FollowupAudience = 'campaign_only' | 'all_leads';

export const followupCampaigns = pgTable(
  'followup_campaigns',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    /** Higher wins when a lead matches more than one campaign. */
    priority: integer('priority').default(0).notNull(),
    leadQuery: jsonb('lead_query')
      .$type<FollowupCampaignLeadQuery>()
      .default({})
      .notNull(),
    filterSpec: jsonb('filter_spec')
      .$type<FollowupCampaignFilterSpec | null>()
      .default(null),
    productSource: varchar('product_source', { length: 20 })
      .$type<FollowupProductSource>()
      .notNull()
      .default('products'),
    productIds: jsonb('product_ids').$type<string[]>().default([]).notNull(),
    categoryId: uuid('category_id').references(() => productCategories.id, {
      onDelete: 'set null',
    }),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** How many auto follow-ups this campaign may send per matching lead. */
    maxFollowupsPerLead: integer('max_followups_per_lead').notNull().default(1),
    /** Minutes to wait after a campaign send (or last customer msg for the first) before the next. */
    gapMinutes: integer('gap_minutes').notNull().default(90),
    /**
     * Email marketing (migration 0373): 'whatsapp' (default) sends the AI WhatsApp follow-up;
     * 'email' sends `emailTemplateId` to the lead's email instead (email-marketing module).
     */
    channel: varchar('channel', { length: 16 })
      .$type<'whatsapp' | 'email'>()
      .notNull()
      .default('whatsapp'),
    emailTemplateId: uuid('email_template_id'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('followup_campaigns_org_idx').on(table.organizationId),
    index('followup_campaigns_org_active_idx').on(
      table.organizationId,
      table.isActive,
    ),
  ],
);

export const leadConversationStates = pgTable(
  'lead_conversation_states',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    currentNodeId: varchar('current_node_id', { length: 255 }),
    extractedData: jsonb('extracted_data').notNull().default({}),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('lead_conversation_states_lead_idx').on(table.leadId)],
);

export const leadStates = pgTable(
  'lead_states',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' })
      .unique(),
    extractedData: jsonb('extracted_data')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    /**
     * AI orchestration redesign, Phase 1 (see ai-orchestration-redesign/02-plan.md at repo root):
     * the single unified "what we know about this customer" store, replacing the split between this
     * table's own `extractedData` and `leads.aiMemory`. New code should read/write `facts`, not the
     * two old fields. `leads.aiMemory` is NOT deprecated yet — it turned out to be load-bearing for
     * the followups module (followup-message-generator/lifecycle/monitor all depend on its specific
     * `AiMemory` shape), which was outside this redesign's original audit scope. Its fate is decided
     * in a later phase, after that module is actually reviewed — do not assume it's safe to drop.
     */
    facts: jsonb('facts').$type<Record<string, any>>().default({}).notNull(),
    objections: jsonb('objections').$type<string[]>().default([]).notNull(),
    commitments: jsonb('commitments').$type<string[]>().default([]).notNull(),
    preferredLanguage: varchar('preferred_language', { length: 50 }),
    runtimeContext: jsonb('runtime_context')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index('lead_states_lead_idx').on(table.leadId)],
);

export const savedLeadFilters = pgTable(
  'saved_lead_filters',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    name: varchar('name', { length: 255 }).notNull(),
    filterSpec: jsonb('filter_spec').$type<Record<string, unknown>>().notNull(),
    isShared: boolean('is_shared').default(false).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('saved_lead_filters_org_idx').on(table.organizationId),
    index('saved_lead_filters_user_idx').on(table.createdById),
  ],
);

export const leadInsightFieldClusters = pgTable(
  'lead_insight_field_clusters',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' })
      .unique(),
    fieldHash: varchar('field_hash', { length: 128 }).notNull(),
    canonicalFields: jsonb('canonical_fields')
      .$type<
        Array<{
          key: string;
          source: string;
          type: string;
          label: string;
          ops?: string[];
          aliases?: string[];
          enumValues?: string[];
          description?: string;
        }>
      >()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('lead_insight_field_clusters_org_idx').on(table.organizationId),
  ],
);
