import { index, jsonb, numeric, pgTable, timestamp, uniqueIndex, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { studioProjects } from './video_studio.js';

/**
 * One confirmed paid Video Studio run (migration 0412): the AI edit, a clip, a render or a
 * translation. Holds the estimate the person agreed to, what it really cost (sum of the
 * ai_usage_logs rows stamped with metadata.studioRunId), the idempotency key (a double click or a
 * retry finds this row instead of starting a second run) and the refund link. The ledger itself
 * stays ai_usage_logs: a refund is its own negative row there (operation_type video_studio_refund).
 */
export const studioRunCharges = pgTable(
  'studio_run_charges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => studioProjects.id, { onDelete: 'set null' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** process | render | clip | translation */
    kind: varchar('kind', { length: 20 }).notNull(),
    /** clip: the studio asset; translation: the studio_translations row. */
    targetId: uuid('target_id'),
    idempotencyKey: varchar('idempotency_key', { length: 120 }).notNull(),
    /** queued | running | done | failed | cancelled */
    status: varchar('status', { length: 20 }).notNull().default('queued'),
    estimateCredits: numeric('estimate_credits', { precision: 14, scale: 4 }).notNull().default('0'),
    actualCredits: numeric('actual_credits', { precision: 14, scale: 4 }),
    refundedCredits: numeric('refunded_credits', { precision: 14, scale: 4 }).notNull().default('0'),
    refundLogIds: jsonb('refund_log_ids').$type<string[]>().notNull().default([]),
    jobId: varchar('job_id', { length: 160 }),
    /** Project status before the run (a cancel while queued puts it back). */
    prevStatus: varchar('prev_status', { length: 30 }),
    errorCode: varchar('error_code', { length: 60 }),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('studio_run_charges_key_uq').on(t.organizationId, t.idempotencyKey),
    index('studio_run_charges_project_idx').on(t.projectId, t.createdAt),
    index('studio_run_charges_open_idx').on(t.status, t.updatedAt),
  ],
);

/** Product analytics of the Video Studio (migration 0412). Plain ids: an event outlives its project. */
export const studioEvents = pgTable(
  'studio_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id'),
    projectId: uuid('project_id'),
    event: varchar('event', { length: 40 }).notNull(),
    step: varchar('step', { length: 40 }),
    errorCode: varchar('error_code', { length: 60 }),
    props: jsonb('props').$type<Record<string, unknown>>().notNull().default({}),
    ts: timestamp('ts', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('studio_events_event_ts_idx').on(t.event, t.ts),
    index('studio_events_project_idx').on(t.projectId, t.event),
    index('studio_events_org_ts_idx').on(t.organizationId, t.ts),
  ],
);

export type StudioRunChargeRow = typeof studioRunCharges.$inferSelect;
export type StudioEventRow = typeof studioEvents.$inferSelect;
