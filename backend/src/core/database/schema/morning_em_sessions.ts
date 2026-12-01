import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * One Morning EM per member per org day: the facts shown (yesterday's calls, open work), what the
 * AI found in yesterday's call recordings, the member's plan for today and every answer they gave.
 */
export const morningEmSessions = pgTable(
  'morning_em_sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Org-local day, YYYY-MM-DD. */
    day: varchar('day', { length: 10 }).notNull(),
    /** open | done */
    status: varchar('status', { length: 16 }).notNull().default('open'),
    facts: jsonb('facts')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    /** pending | running | done */
    prepStatus: varchar('prep_status', { length: 16 })
      .notNull()
      .default('pending'),
    prep: jsonb('prep').$type<Record<string, unknown>>().notNull().default({}),
    plan: jsonb('plan').$type<Record<string, unknown>>().notNull().default({}),
    answers: jsonb('answers')
      .$type<Array<Record<string, unknown>>>()
      .notNull()
      .default([]),
    score: integer('score'),
    /** The member kept a calls plan under the org minimum after every warning. */
    flagged: boolean('flagged').notNull().default(false),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex('morning_em_sessions_member_day_uq').on(
      t.organizationId,
      t.userId,
      t.day,
    ),
    index('morning_em_sessions_org_day_idx').on(t.organizationId, t.day),
  ],
);
