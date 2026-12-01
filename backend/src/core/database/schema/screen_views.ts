import { index, integer, pgTable, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Which app screen a member opened and for how long (App usage page). Only the route pattern
 * (`/dashboard/leads/[id]`) is kept: never ids, query strings or anything shown on the screen.
 */
export const screenViews = pgTable(
  'screen_views',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Route pattern, e.g. /dashboard/leads/[id]. */
    routePattern: varchar('route_pattern', { length: 200 }).notNull(),
    /** classic | desktop (Desktop mode on). */
    shell: varchar('shell', { length: 12 }).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    /** Visible time on the screen (0..14400). */
    seconds: integer('seconds').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('screen_views_org_started_idx').on(t.organizationId, t.startedAt)],
);
