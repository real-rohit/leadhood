import {
  pgTable,
  uuid,
  varchar,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { whatsappInstances } from './whatsapp.js';

/**
 * A deterministic, phone-number-based classification rule — for segments that don't need an LLM
 * guess at all because the signal is structural (e.g. "international_buyer" = any non-+91 number).
 * Mirrors what the old Goal Engine node did as a hardcoded shortcut ("STEP 1 — INTERNATIONAL
 * SHORTCUT: if is_international = true, set lead_type and STOP") — except representable in the
 * nurture_segments system itself instead of being locked inside Goal Engine's DAG.
 */
export interface SegmentPhoneRule {
  /**
   * 'not_country_code': matches when the phone's calling code is NOT any of `countryCodes` (e.g.
   * international_buyer: not_country_code ['91']).
   * 'country_code_in': matches when the phone's calling code IS one of `countryCodes` (e.g. a future
   * CIS/Poland-type segment: country_code_in ['7','994','998','374','995','375','996','992','373','48']).
   */
  type: 'not_country_code' | 'country_code_in';
  /** Calling codes without a leading '+' (e.g. '91', '994', '48'). */
  countryCodes: string[];
}

/**
 * Structured classification signal for a segment, beyond the freeform `description`.
 * Root cause of poor classification accuracy (see ai-orchestration-redesign/02-plan.md §4a):
 * the classifier prompt previously had nothing but a one-line description per segment.
 */
export interface SegmentClassificationCriteria {
  /** Real or representative customer phrases that clearly indicate this segment. */
  exampleQuotes?: string[];
  /** Short, concrete signals (role words, order-size hints, terminology) distinguishing this segment. */
  keySignals?: string[];
  /** One line on how this segment differs from the segment(s) it's most often confused with. */
  distinguishesFrom?: string;
  /** A deterministic phone-based rule, checked before the LLM guesses — see SegmentPhoneRule. */
  phoneRule?: SegmentPhoneRule;
  /**
   * Chat labels / lead tags that mean this type (e.g. ["Type: Vendor", "Supplier"]). A matching
   * rule, not a signal: never sent to the model; the AI never overrides a type a label implies.
   */
  labelAliases?: string[];
}

export const nurtureSegments = pgTable(
  'nurture_segments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: varchar('slug', { length: 255 }).notNull(),
    label: varchar('label', { length: 255 }).notNull(),
    description: text('description'),
    classificationCriteria: jsonb('classification_criteria')
      .$type<SegmentClassificationCriteria>()
      .default({}),
    sortOrder: integer('sort_order').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('nurture_segments_org_slug_uidx').on(
      table.organizationId,
      table.slug,
    ),
    index('nurture_segments_org_active_idx').on(
      table.organizationId,
      table.isActive,
    ),
  ],
);

export const nurtureIntents = pgTable(
  'nurture_intents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: varchar('slug', { length: 255 }).notNull(),
    label: varchar('label', { length: 255 }).notNull(),
    description: text('description'),
    sortOrder: integer('sort_order').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('nurture_intents_org_slug_uidx').on(
      table.organizationId,
      table.slug,
    ),
    index('nurture_intents_org_active_idx').on(
      table.organizationId,
      table.isActive,
    ),
  ],
);

export const nurtureEngagementStatuses = pgTable(
  'nurture_engagement_statuses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    slug: varchar('slug', { length: 255 }).notNull(),
    label: varchar('label', { length: 255 }).notNull(),
    description: text('description'),
    isTerminal: boolean('is_terminal').default(false).notNull(),
    sortOrder: integer('sort_order').default(0).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('nurture_statuses_org_slug_uidx').on(
      table.organizationId,
      table.slug,
    ),
    index('nurture_statuses_org_active_idx').on(
      table.organizationId,
      table.isActive,
    ),
  ],
);

export const nurtureChannelSettings = pgTable(
  'nurture_channel_settings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' })
      .unique(),
    sessionKeeperEnabled: boolean('session_keeper_enabled')
      .default(true)
      .notNull(),
    sessionKeeperMaxTouches: integer('session_keeper_max_touches')
      .default(3)
      .notNull(),
    sessionKeeperGapMinutes: integer('session_keeper_gap_minutes')
      .default(90)
      .notNull(),
    windowClosedAction: varchar('window_closed_action', { length: 50 })
      .default('escalate_human')
      .notNull(),
    evolutionBridgeInstanceId: uuid('evolution_bridge_instance_id').references(
      () => whatsappInstances.id,
      { onDelete: 'set null' },
    ),
    bridgeIntroTemplate: text('bridge_intro_template').default(
      'Hi{% if name %} {{name}}{% endif %} — continuing our chat about {{last_topic}}. {{body}}',
    ),
    playbookEnabled: boolean('playbook_enabled').default(false).notNull(),
    /** windowClosedAction=template: paid template follow-ups per silence streak. */
    templateFollowupMaxPerSilence: integer('template_followup_max_per_silence')
      .default(2)
      .notNull(),
    /** windowClosedAction=template: minimum hours between two template follow-ups. */
    templateFollowupGapHours: integer('template_followup_gap_hours')
      .default(48)
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('nurture_channel_settings_org_idx').on(table.organizationId),
  ],
);

/** Platform strategy enums — business-agnostic (Phase 1B). */
export type NurturePlaybookStrategy =
  | 'soft_checkin'
  | 'send_related_catalog'
  | 'share_link'
  | 'ask_meeting'
  | 'custom_message'
  | 'assign_human'
  | 'session_keeper_cta';

export interface NurturePlaybookStep {
  id: string;
  order: number;
  after_silent_hours: number;
  match_engagement_status_slugs: string[];
  match_attempt_min: number;
  match_attempt_max: number | null;
  strategy: NurturePlaybookStrategy;
  strategy_config: Record<string, unknown>;
  caption_hint?: string | null;
}

/** One active playbook per segment per org (enforced by unique index on active rows via app + unique segment_id). */
export const nurturePlaybooks = pgTable(
  'nurture_playbooks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    segmentId: uuid('segment_id')
      .notNull()
      .references(() => nurtureSegments.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    isActive: boolean('is_active').default(true).notNull(),
    steps: jsonb('steps').$type<NurturePlaybookStep[]>().default([]).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('nurture_playbooks_org_segment_uidx').on(
      table.organizationId,
      table.segmentId,
    ),
    index('nurture_playbooks_org_active_idx').on(
      table.organizationId,
      table.isActive,
    ),
  ],
);
