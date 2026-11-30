import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { opsForms, opsFormSubmissions } from './operations.js';

/**
 * Operations costing (docs/ops-costing-plan.md): owner-defined cost heads with a
 * dated rate history, form fields mapped to heads, and the cost lines booked from
 * slips. Flag-gated (OPS_COSTING / enabledModules.opsCosting). Stock tables and
 * Task Engine are never touched; no money enters Task Engine scoring.
 */

/** A cost head: any name and unit the owner chooses (labour, machine hour…). */
export const opsCostHeads = pgTable(
  'ops_cost_heads',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 120 }).notNull(),
    unit: varchar('unit', { length: 32 }).notNull(),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    /** Soft delete: booked lines keep pointing here; no new lines are booked. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('ops_cost_heads_org_name')
      .on(t.organizationId, sql`lower(${t.name})`)
      .where(sql`${t.deletedAt} IS NULL`),
  ],
);

/** Rate history: the rate on a day is the latest effective_from on or before it. */
export const opsCostRates = pgTable(
  'ops_cost_rates',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    headId: uuid('head_id')
      .notNull()
      .references(() => opsCostHeads.id, { onDelete: 'cascade' }),
    rate: numeric('rate', { precision: 14, scale: 4 }).notNull(),
    effectiveFrom: date('effective_from').notNull(),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('ops_cost_rates_head_from').on(t.headId, t.effectiveFrom),
  ],
);

/** A form answer (or the time between two answers) booked as quantity of a head. */
export const opsCostMappings = pgTable(
  'ops_cost_mappings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id, { onDelete: 'cascade' }),
    headId: uuid('head_id')
      .notNull()
      .references(() => opsCostHeads.id, { onDelete: 'cascade' }),
    /** field = a number answer; duration = hours between field_key and end_field_key. */
    quantityMode: varchar('quantity_mode', { length: 16 })
      .notNull()
      .default('field'),
    fieldKey: varchar('field_key', { length: 120 }).notNull(),
    endFieldKey: varchar('end_field_key', { length: 120 }),
    /** Optional: only when this answer equals condition_equals (per-machine rate). */
    conditionFieldKey: varchar('condition_field_key', { length: 120 }),
    conditionEquals: varchar('condition_equals', { length: 240 }),
    /** Duration only: longer than this books nothing (gap duration_too_long). NULL = no limit. */
    maxDurationHours: numeric('max_duration_hours', {
      precision: 10,
      scale: 2,
    }),
    active: boolean('active').notNull().default(true),
    createdBy: uuid('created_by'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('ops_cost_mappings_unique').on(
      t.formId,
      t.fieldKey,
      t.headId,
      sql`coalesce(${t.conditionFieldKey}, '')`,
      sql`lower(coalesce(${t.conditionEquals}, ''))`,
    ),
    index('ops_cost_mappings_org_idx').on(t.organizationId),
  ],
);

/** One booked cost: quantity × the rate valid on booked_on, frozen at booking. */
export const opsCostLines = pgTable(
  'ops_cost_lines',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    headId: uuid('head_id').references(() => opsCostHeads.id, {
      onDelete: 'set null',
    }),
    mappingId: uuid('mapping_id').references(() => opsCostMappings.id, {
      onDelete: 'set null',
    }),
    /** form (B2); manual is reserved for B3. */
    source: varchar('source', { length: 16 }).notNull().default('form'),
    formId: uuid('form_id').references(() => opsForms.id, {
      onDelete: 'cascade',
    }),
    submissionId: uuid('submission_id').references(
      () => opsFormSubmissions.id,
      {
        onDelete: 'cascade',
      },
    ),
    slot: integer('slot'),
    /** N when one quantity is split over N items (equal split). */
    shareCount: integer('share_count'),
    /** Normalised item number; NULL = general. */
    itemKey: varchar('item_key', { length: 160 }),
    itemLabel: varchar('item_label', { length: 160 }),
    quantity: numeric('quantity', { precision: 14, scale: 4 }).notNull(),
    unit: varchar('unit', { length: 32 }).notNull(),
    /** NULL = no rate on booked_on yet (cost not fully known). */
    rate: numeric('rate', { precision: 14, scale: 4 }),
    amount: numeric('amount', { precision: 14, scale: 2 }),
    rateEffectiveFrom: date('rate_effective_from'),
    bookedOn: date('booked_on').notNull(),
    /** active | superseded (a slip edit re-derives its lines). */
    status: varchar('status', { length: 16 }).notNull().default('active'),
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    repricedAt: timestamp('repriced_at', { withTimezone: true }),
    note: varchar('note', { length: 240 }),
    /** Cost-level values of the slip (same as ops_stock_moves.dimensions). */
    dimensions: jsonb('dimensions').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    index('ops_cost_lines_item_idx')
      .on(t.organizationId, t.itemKey)
      .where(sql`${t.status} = 'active'`),
    index('ops_cost_lines_submission_idx').on(t.submissionId),
    index('ops_cost_lines_booked_idx').on(t.organizationId, t.bookedOn),
  ],
);

/** Which item a slip (and each repeat slot) is about; slot 0 = the only item. */
export const opsCostSlipItems = pgTable(
  'ops_cost_slip_items',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    submissionId: uuid('submission_id')
      .notNull()
      .references(() => opsFormSubmissions.id, { onDelete: 'cascade' }),
    slot: integer('slot').notNull().default(0),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id, { onDelete: 'cascade' }),
    itemKey: varchar('item_key', { length: 160 }),
    itemLabel: varchar('item_label', { length: 160 }),
    itemSubmissionId: uuid('item_submission_id').references(
      () => opsFormSubmissions.id,
      {
        onDelete: 'set null',
      },
    ),
    /** field | lookup | none */
    resolvedVia: varchar('resolved_via', { length: 16 }).notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('ops_cost_slip_items_slip_slot').on(t.submissionId, t.slot),
    index('ops_cost_slip_items_item_idx').on(t.organizationId, t.itemKey),
  ],
);

export type OpsCostGap = { mappingId: string | null; reason: string };

/** Per-slip booking state: retry finds failed ones; gaps make "cost not fully known". */
export const opsCostBookings = pgTable(
  'ops_cost_bookings',
  {
    submissionId: uuid('submission_id')
      .primaryKey()
      .references(() => opsFormSubmissions.id, { onDelete: 'cascade' }),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    formId: uuid('form_id')
      .notNull()
      .references(() => opsForms.id, { onDelete: 'cascade' }),
    /** ok | failed */
    status: varchar('status', { length: 16 }).notNull(),
    gaps: jsonb('gaps').$type<OpsCostGap[]>().notNull().default([]),
    error: varchar('error', { length: 500 }),
    attempts: integer('attempts').notNull().default(1),
    bookedAt: timestamp('booked_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [index('ops_cost_bookings_status_idx').on(t.organizationId, t.status)],
);
