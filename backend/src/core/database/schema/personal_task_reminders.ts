import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  integer,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { conversations } from './conversations.js';
import { notifications } from './notifications.js';

export const personalTaskReminders = pgTable(
  'personal_task_reminders',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: varchar('client_id', { length: 128 }).notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    description: varchar('description', { length: 2000 }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    notificationId: uuid('notification_id').references(() => notifications.id, {
      onDelete: 'set null',
    }),
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
    pushDeliveredAt: timestamp('push_delivered_at', { withTimezone: true }),
    nextPushAt: timestamp('next_push_at', { withTimezone: true }),
    pushAttempts: integer('push_attempts').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('personal_reminders_owner_client_idx').on(
      t.organizationId,
      t.userId,
      t.clientId,
    ),
    index('personal_reminders_due_idx')
      .on(t.dueAt)
      .where(sql`${t.deletedAt} IS NULL AND ${t.notifiedAt} IS NULL`),
    index('personal_reminders_push_idx')
      .on(t.nextPushAt)
      .where(
        sql`${t.deletedAt} IS NULL AND ${t.notifiedAt} IS NOT NULL AND ${t.pushDeliveredAt} IS NULL`,
      ),
  ],
);
