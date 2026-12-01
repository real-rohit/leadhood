import {
  pgTable,
  uuid,
  varchar,
  integer,
  jsonb,
  timestamp,
  index,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Remote debugging reports sent by the agent app (e.g. why the call-log
 * reconcile did not attach a recording) so issues can be traced without
 * holding the agent's phone. Short retention — pruned after 14 days.
 */
export const mobileDiagnostics = pgTable(
  'mobile_diagnostics',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** reconcile | … */
    kind: varchar('kind', { length: 32 }).notNull(),
    appBuild: integer('app_build'),
    deviceLabel: varchar('device_label', { length: 120 }),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('mobile_diagnostics_org_user_created_idx').on(
      table.organizationId,
      table.userId,
      table.createdAt,
    ),
  ],
);

export type MobileDiagnostic = typeof mobileDiagnostics.$inferSelect;
