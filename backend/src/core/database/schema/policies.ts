import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  boolean,
  integer,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { products } from './products.js';
import { users } from './users.js';

/**
 * Chat brain v3, package P3: the policy store (docs/ai/continuous-learning-memory-architecture-2026-11.md §2.6).
 * Governed configuration enforced in code: price floor, discount limit, concession schedule, promises not
 * allowed, data not to share, hand-over conditions. Not memory, not vector search.
 *
 * One `policies` row per (org, kind, scope); every change writes a new `policy_versions` row (author + time)
 * and moves `active_version_id`. Old versions are never edited, so "who set 8% and when" stays answerable.
 * `pricing_rules` / `negotiation_rules` stay as they are: the read path falls back to them until the owner
 * saves (modules/policy/policy-legacy.util.ts), and an explicit import copies them in.
 */
export const POLICY_KINDS = [
  'price_floor',
  'discount_limit',
  'concession_schedule',
  'promises_not_allowed',
  'data_not_shared',
  'handover_conditions',
] as const;
export type PolicyKind = (typeof POLICY_KINDS)[number];

/** Who wrote a version: a person from the web, a person over MCP, the legacy import, or the system. */
export const POLICY_AUTHOR_KINDS = ['web', 'mcp', 'import', 'system'] as const;
export type PolicyAuthorKind = (typeof POLICY_AUTHOR_KINDS)[number];

export const policies = pgTable(
  'policies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 32 }).$type<PolicyKind>().notNull(),
    /** Scope: all null = the whole business. Narrower scope wins (product > family > customer type > org). */
    productId: uuid('product_id').references(() => products.id, {
      onDelete: 'cascade',
    }),
    /** Product family = product category slug, lower-case. */
    productFamily: varchar('product_family', { length: 255 }),
    /** Customer type = nurture segment slug, lower-case. */
    customerType: varchar('customer_type', { length: 255 }),
    activeVersionId: uuid('active_version_id'),
    isActive: boolean('is_active').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('policies_org_kind_idx').on(table.organizationId, table.kind),
    uniqueIndex('policies_scope_uq').on(
      table.organizationId,
      table.kind,
      sql`coalesce(${table.productId}::text, '')`,
      sql`coalesce(${table.productFamily}, '')`,
      sql`coalesce(${table.customerType}, '')`,
    ),
  ],
);

export const policyVersions = pgTable(
  'policy_versions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    policyId: uuid('policy_id')
      .notNull()
      .references(() => policies.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    /** The kind's value object (modules/policy/policy-values.util.ts validates and normalises it). */
    value: jsonb('value').$type<Record<string, unknown>>().notNull(),
    note: text('note'),
    authorId: uuid('author_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    authorKind: varchar('author_kind', { length: 16 })
      .$type<PolicyAuthorKind>()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('policy_versions_policy_version_uq').on(
      table.policyId,
      table.version,
    ),
    index('policy_versions_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
  ],
);

export type PolicyRow = typeof policies.$inferSelect;
export type PolicyVersionRow = typeof policyVersions.$inferSelect;
