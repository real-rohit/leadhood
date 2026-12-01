import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { leads } from './leads.js';
import { conversations } from './conversations.js';
import { playbookItems } from './learning.js';

/**
 * Chat brain v3, package P13: the move chooser (modules/learning/bandit). Migration 0466.
 * Org-scoped, row-level security on `app.current_org_id` (set per transaction by withOrg).
 * Groups point at P9 playbook items by id; nothing here changes an item.
 */

const tz = (name: string) => timestamp(name, { withTimezone: true });

export type MoveGroupStatus = 'active' | 'archived' | 'promoted';

/** A set of approved playbook items a person marked as alternatives of one another. */
export const moveAlternativeGroups = pgTable(
  'move_alternative_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    note: text('note'),
    status: varchar('status', { length: 16 })
      .$type<MoveGroupStatus>()
      .default('active')
      .notNull(),
    /** The approach served while there is no evidence (ties go to it). */
    defaultItemId: uuid('default_item_id').references(() => playbookItems.id, {
      onDelete: 'set null',
    }),
    createdBy: uuid('created_by'),
    promotedItemId: uuid('promoted_item_id'),
    promotedBy: uuid('promoted_by'),
    promotedAt: tz('promoted_at'),
    createdAt: tz('created_at').defaultNow().notNull(),
    updatedAt: tz('updated_at').defaultNow().notNull(),
  },
  (t) => [
    index('move_alternative_groups_org_status_idx').on(
      t.organizationId,
      t.status,
    ),
  ],
);

/** One arm: a playbook item in a group. Paused arms are never served until a person resumes them. */
export const moveAlternativeMembers = pgTable(
  'move_alternative_members',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => moveAlternativeGroups.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => playbookItems.id, { onDelete: 'cascade' }),
    /** A, B, C … in the order added. */
    label: varchar('label', { length: 8 }).notNull(),
    addedBy: uuid('added_by'),
    pausedAt: tz('paused_at'),
    pausedReason: text('paused_reason'),
    resumedAt: tz('resumed_at'),
    resumedBy: uuid('resumed_by'),
    createdAt: tz('created_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('move_alternative_members_item_uq').on(
      t.organizationId,
      t.itemId,
    ),
    index('move_alternative_members_group_idx').on(t.organizationId, t.groupId),
  ],
);

export type MoveBucket = {
  customerType?: string | null;
  productFamily?: string | null;
  stage?: string | null;
  channel?: string | null;
};

export type MoveFastSignals = {
  replied?: boolean;
  answered?: boolean;
  photo?: boolean;
  agreed?: boolean;
};

/**
 * Which arm a conversation got for one group (sticky: one open row per chat and group), with the
 * bucket and the serving probabilities at the moment of choice, and the rewards the job computed.
 */
export const moveChoices = pgTable(
  'move_choices',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => moveAlternativeGroups.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    chosenItemId: uuid('chosen_item_id')
      .notNull()
      .references(() => playbookItems.id, { onDelete: 'cascade' }),
    bucket: jsonb('bucket').$type<MoveBucket>().default({}).notNull(),
    bucketKey: text('bucket_key').notNull(),
    bucketLevel: integer('bucket_level').notNull(),
    /** itemId → probability this chat would get that item (serving probability, after the cap). */
    probabilities: jsonb('probabilities')
      .$type<Record<string, number>>()
      .default({})
      .notNull(),
    explored: boolean('explored').default(false).notNull(),
    seed: text('seed').notNull(),
    agentVersionId: uuid('agent_version_id'),
    firstTurnId: text('first_turn_id'),
    turnIds: text('turn_ids')
      .array()
      .default(sql`'{}'::text[]`)
      .notNull(),
    turnsServed: integer('turns_served').default(1).notNull(),
    chosenAt: tz('chosen_at').defaultNow().notNull(),
    lastServedAt: tz('last_served_at').defaultNow().notNull(),
    /** Set when the chosen item stopped being servable and the chat got another one. */
    supersededAt: tz('superseded_at'),
    fastReward: smallint('fast_reward'),
    fastSignals: jsonb('fast_signals')
      .$type<MoveFastSignals>()
      .default({})
      .notNull(),
    slowReward: smallint('slow_reward'),
    slowKind: varchar('slow_kind', { length: 16 }).$type<
      'visit' | 'proforma' | 'sale' | 'lost' | null
    >(),
    slowValue: numeric('slow_value', { precision: 16, scale: 2 }),
    harmCount: integer('harm_count').default(0).notNull(),
    harmKinds: jsonb('harm_kinds')
      .$type<Record<string, number>>()
      .default({})
      .notNull(),
    rewardComputedAt: tz('reward_computed_at'),
    /** helped / hurt already sent to P9's item counters (once per choice). */
    effectFed: varchar('effect_fed', { length: 8 }).$type<
      'helped' | 'hurt' | null
    >(),
  },
  (t) => [
    uniqueIndex('move_choices_open_uq')
      .on(t.organizationId, t.conversationId, t.groupId)
      .where(sql`${t.supersededAt} IS NULL`),
    index('move_choices_org_group_idx').on(
      t.organizationId,
      t.groupId,
      t.chosenAt,
    ),
    index('move_choices_org_lead_idx').on(t.organizationId, t.leadId),
  ],
);

/** Discounted Beta posterior per arm and bucket, rebuilt by the reward job (never edited by hand). */
export const moveArmStats = pgTable(
  'move_arm_stats',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => moveAlternativeGroups.id, { onDelete: 'cascade' }),
    itemId: uuid('item_id')
      .notNull()
      .references(() => playbookItems.id, { onDelete: 'cascade' }),
    bucketKey: text('bucket_key').notNull(),
    bucketLevel: integer('bucket_level').notNull(),
    alpha: doublePrecision('alpha').default(1).notNull(),
    beta: doublePrecision('beta').default(1).notNull(),
    /** Discounted amount of evidence (fast + slow weights) behind alpha / beta. */
    weight: doublePrecision('weight').default(0).notNull(),
    /** Chats with at least one observed reward (not discounted). */
    chats: integer('chats').default(0).notNull(),
    computedAt: tz('computed_at').defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('move_arm_stats_uq').on(
      t.organizationId,
      t.groupId,
      t.itemId,
      t.bucketKey,
    ),
  ],
);
