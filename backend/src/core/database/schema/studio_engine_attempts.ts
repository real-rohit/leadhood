import { index, integer, jsonb, numeric, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/**
 * Video Studio tier routing (migration 0410): one row per engine tried for a tier clip. Rows of
 * one clip share chain_id (the tier job id is `tier:<chain_id>`); attempt 0 is the first engine,
 * 1 and 2 the fallbacks. Gives the per-provider fallback rate and the circuit breaker on the
 * Super Admin page. Super Admin only: provider names never reach customers from here.
 */
export const studioEngineAttempts = pgTable(
  'studio_engine_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    chainId: uuid('chain_id').notNull(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    tier: varchar('tier', { length: 20 }).notNull(),
    provider: varchar('provider', { length: 40 }).notNull(),
    model: varchar('model', { length: 160 }).notNull(),
    attempt: integer('attempt').notNull().default(0),
    /** started | ok | failed (failed = the next engine was tried, or the clip failed). */
    status: varchar('status', { length: 12 }).notNull(),
    jobId: text('job_id'),
    reason: text('reason'),
    /** The start request (prompt, shape, references) so a fallback after a poll failure can restart it. */
    request: jsonb('request').$type<Record<string, unknown>>(),
    creditsQuoted: numeric('credits_quoted', { precision: 14, scale: 4 }),
    providerCostUsd: numeric('provider_cost_usd', { precision: 14, scale: 6 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('studio_engine_attempts_chain_idx').on(t.chainId, t.attempt),
    index('studio_engine_attempts_provider_idx').on(t.provider, t.createdAt),
    index('studio_engine_attempts_org_idx').on(t.organizationId, t.createdAt),
  ],
);

export type StudioEngineAttempt = typeof studioEngineAttempts.$inferSelect;
