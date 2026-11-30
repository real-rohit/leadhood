import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Discovery engine v2, package D4 (modules/products/discovery-v2/media): owner-started background
 * runs over catalog media (kind `product_video_index`: product videos sampled into extra photo
 * vectors). Resumable through `pending`; budget and dry run like the truth-card jobs. RLS (0463).
 */
export const discoveryMediaJobs = pgTable(
  'discovery_media_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: varchar('kind', { length: 40 }).notNull(),
    /** queued | running | paused | done | failed | cancelled */
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    dryRun: boolean('dry_run').notNull().default(false),
    options: jsonb('options').$type<Record<string, unknown>>().notNull().default({}),
    /** Product ids still to do (the resume point). */
    pending: jsonb('pending').$type<string[]>().notNull().default([]),
    total: integer('total').notNull().default(0),
    processed: integer('processed').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    estimatedUsd: numeric('estimated_usd', { precision: 10, scale: 4 }),
    spentUsd: numeric('spent_usd', { precision: 10, scale: 4 }).notNull().default('0'),
    budgetUsd: numeric('budget_usd', { precision: 10, scale: 4 }).notNull().default('0'),
    summary: jsonb('summary').$type<Record<string, unknown>>().notNull().default({}),
    pauseReason: text('pause_reason'),
    error: text('error'),
    startedById: uuid('started_by_id').references(() => users.id, { onDelete: 'set null' }),
    startedVia: varchar('started_via', { length: 20 }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('discovery_media_jobs_org_idx').on(t.organizationId, t.createdAt),
    index('discovery_media_jobs_status_idx').on(t.organizationId, t.kind, t.status),
  ],
);

export type DiscoveryMediaJobRow = typeof discoveryMediaJobs.$inferSelect;
