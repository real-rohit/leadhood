import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  index,
  pgEnum,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export const notificationTypeEnum = pgEnum('notification_type', [
  'workflow_alert',
  'lead_assigned',
  'message_received',
  'task_due',
  'ai_spend_cap_exceeded',
  'ai_tuneup_due',
  'ai_budget_alert',
  'hunt_match',
]);

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: varchar('title', { length: 255 }).notNull(),
    content: varchar('content', { length: 1000 }).notNull(),
    type: notificationTypeEnum('type').notNull(),
    readAt: timestamp('read_at', { withTimezone: true }),
    metadata: jsonb('metadata')
      .$type<Record<string, any>>()
      .default({})
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('notifications_organization_id_idx').on(table.organizationId),
    index('notifications_user_id_idx').on(table.userId),
    index('notifications_created_at_idx').on(table.createdAt),
  ],
);
