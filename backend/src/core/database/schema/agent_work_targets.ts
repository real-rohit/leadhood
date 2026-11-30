import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  integer,
  date,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Agent self-set / manager-assigned work targets (calls, tasks, etc.).
 * Distinct from AI conversation `goal_definitions`.
 */
export const agentWorkTargets = pgTable(
  'agent_work_targets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** calls | leads_contacted | tasks_completed | messages_sent */
    metric: varchar('metric', { length: 64 }).notNull(),
    /** day | week */
    periodType: varchar('period_type', { length: 16 }).notNull(),
    /** IST calendar date for day start, or Monday for week */
    periodStart: date('period_start').notNull(),
    targetValue: integer('target_value').notNull().default(0),
    /** Agent's own daily/weekly commit. */
    committedValue: integer('committed_value').notNull().default(0),
    /** Manager-assigned work given. */
    assignedValue: integer('assigned_value').notNull().default(0),
    setByUserId: uuid('set_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('agent_work_targets_org_user_metric_period_uidx').on(
      table.organizationId,
      table.userId,
      table.metric,
      table.periodType,
      table.periodStart,
    ),
    index('agent_work_targets_org_period_idx').on(
      table.organizationId,
      table.periodType,
      table.periodStart,
    ),
    index('agent_work_targets_user_idx').on(table.userId),
  ],
);

export type AgentWorkTarget = typeof agentWorkTargets.$inferSelect;
export type NewAgentWorkTarget = typeof agentWorkTargets.$inferInsert;
