import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  index,
  uniqueIndex,
  jsonb,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';

/** active → done (final check passed) or stopped (the person stopped it). */
export type BrowserPlaybookRunStatus = 'active' | 'done' | 'stopped';

/**
 * Setup helper runs (migration 0312). Steps are code (modules/browser-agent/playbooks); `state` keeps
 * what the run collected so it resumes from the last passed check on any device. Never a secret.
 */
export const browserPlaybookRuns = pgTable(
  'browser_playbook_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    playbookKey: varchar('playbook_key', { length: 40 }).notNull(),
    status: varchar('status', { length: 16 })
      .$type<BrowserPlaybookRunStatus>()
      .notNull()
      .default('active'),
    currentStep: varchar('current_step', { length: 40 }),
    state: jsonb('state')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    startedVia: varchar('started_via', { length: 16 }).notNull().default('web'),
    startedByKind: varchar('started_by_kind', { length: 16 })
      .notNull()
      .default('human'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('browser_playbook_runs_one_active')
      .on(t.organizationId, t.playbookKey)
      .where(sql`${t.status} = 'active'`),
    index('browser_playbook_runs_org_idx').on(t.organizationId, t.updatedAt),
  ],
);
