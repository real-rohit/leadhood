import { pgTable, uuid, varchar, timestamp, jsonb } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { leads } from './leads.js';

export const businessActionLogs = pgTable('business_action_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  organizationId: uuid('organization_id')
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  leadId: uuid('lead_id')
    .notNull()
    .references(() => leads.id, { onDelete: 'cascade' }),
  actionType: varchar('action_type', { length: 255 }).notNull(),
  version: varchar('version', { length: 50 }).notNull(),
  status: varchar('status', { length: 50 }).notNull(), // 'DISPATCHED', 'SUCCESS', 'FAILED'
  payload: jsonb('payload').$type<Record<string, any>>().default({}).notNull(),
  errorDetails: jsonb('error_details').$type<Record<string, any>>(),
  createdAt: timestamp('created_at', { withTimezone: true })
    .defaultNow()
    .notNull(),
});
