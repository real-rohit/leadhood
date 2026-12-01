import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  pgEnum,
  jsonb,
  index,
  boolean,
  integer,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { encryptedToken } from './encrypted-token-column.js';

export const messengerInstanceStatusEnum = pgEnum('messenger_instance_status', [
  'PENDING',
  'CONNECTED',
  'DISCONNECTED',
  'ERROR',
]);

export const messengerInstances = pgTable(
  'messenger_instances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    appId: varchar('app_id', { length: 255 }),
    appSecret: varchar('app_secret', { length: 255 }),
    pageId: varchar('page_id', { length: 255 }).notNull(),
    /** Encrypted at rest; reads give the plain token (see encrypted-token-column). */
    pageAccessToken: encryptedToken('page_access_token'),
    verifyToken: varchar('verify_token', { length: 255 }),
    status: messengerInstanceStatusEnum('status').notNull().default('PENDING'),
    aiMode: varchar('ai_mode', { length: 50 }).notNull().default('active'),
    followupsEnabled: boolean('followups_enabled').notNull().default(true),
    followupMaxPerHour: integer('followup_max_per_hour'),
    followupMinGapSeconds: integer('followup_min_gap_seconds'),
    followupMaxPerDay: integer('followup_max_per_day'),
    followupStartTime: varchar('followup_start_time', { length: 5 }),
    followupEndTime: varchar('followup_end_time', { length: 5 }),
    followupTimezone: varchar('followup_timezone', { length: 64 }),
    lastConnectedAt: timestamp('last_connected_at', { withTimezone: true }),
    metadata: jsonb('metadata').$type<Record<string, any>>().default({}),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('messenger_instances_org_idx').on(table.organizationId),
    // Webhook routing looks a page up by id. Not unique: old data may hold a page twice.
    index('messenger_instances_page_id_idx').on(table.pageId),
  ],
);

export const messengerWebhookLogs = pgTable(
  'messenger_webhook_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pageId: varchar('page_id', { length: 255 }).notNull(),
    eventType: varchar('event_type', { length: 100 }).notNull(),
    payload: jsonb('payload').notNull(),
    processingStatus: varchar('processing_status', { length: 50 })
      .notNull()
      .default('pending'),
    error: varchar('error', { length: 65535 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('messenger_webhooks_page_id_idx').on(table.pageId),
    index('messenger_webhooks_status_idx').on(table.processingStatus),
  ],
);
