import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  pgEnum,
  jsonb,
  index,
  uniqueIndex,
  boolean,
  integer,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

export const whatsappInstanceStatusEnum = pgEnum('whatsapp_instance_status', [
  'QR_REQUIRED',
  'CONNECTING',
  'CONNECTED',
  'DISCONNECTED',
  'ERROR',
]);

export const whatsappInstances = pgTable(
  'whatsapp_instances',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    phoneNumber: varchar('phone_number', { length: 50 }),
    provider: varchar('provider', { length: 50 })
      .notNull()
      .default('evolution'),
    providerInstanceId: varchar('provider_instance_id', { length: 255 })
      .notNull()
      .unique(),
    status: whatsappInstanceStatusEnum('status')
      .notNull()
      .default('QR_REQUIRED'),
    qrCode: varchar('qr_code', { length: 65535 }),
    lastConnectedAt: timestamp('last_connected_at', { withTimezone: true }),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    metadata: jsonb('metadata').$type<Record<string, any>>().default({}),
    isDefault: boolean('is_default').notNull().default(false),
    isDefaultAgentNotifier: boolean('is_default_agent_notifier')
      .notNull()
      .default(false),
    /**
     * Number roles (plan 9.3). Operations notifications = isDefaultAgentNotifier (one per org).
     * isSalesNumber: the number talks to leads and customers (default; one number may hold every
     * role). isOtpSender: the number that sends security codes (Super Admin gate OTP); one per org.
     */
    isSalesNumber: boolean('is_sales_number').notNull().default(true),
    isOtpSender: boolean('is_otp_sender').notNull().default(false),
    aiMode: varchar('ai_mode', { length: 50 }).notNull().default('active'),
    /**
     * 'full' = normal CRM number. 'status_only' = the CRM only posts WhatsApp Status from it and
     * never reads, stores or answers its messages (webhook gets connection events only).
     */
    purpose: varchar('purpose', { length: 16 })
      .$type<'full' | 'status_only'>()
      .notNull()
      .default('full'),
    /** When false, CRM will not auto-send follow-ups from this number. */
    followupsEnabled: boolean('followups_enabled').notNull().default(true),
    /** Null = use env/channel defaults. */
    followupMaxPerHour: integer('followup_max_per_hour'),
    followupMinGapSeconds: integer('followup_min_gap_seconds'),
    followupMaxPerDay: integer('followup_max_per_day'),
    /** Local HH:mm send window. Null = any time. */
    followupStartTime: varchar('followup_start_time', { length: 5 }),
    followupEndTime: varchar('followup_end_time', { length: 5 }),
    followupTimezone: varchar('followup_timezone', { length: 64 }),
    ownedByUserId: uuid('owned_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /**
     * WhatsApp Cloud API number health from Meta (quality rating, messaging limit, display-name
     * status, account state): see MetaCloudNumberHealth. Null until the first check.
     */
    health: jsonb('health').$type<Record<string, any>>(),
    healthCheckedAt: timestamp('health_checked_at', { withTimezone: true }),
    /**
     * Deaf-number watchdog (Evolution): ok | deaf (auto restart done) | needs_relink (scan QR
     * again). A number can show "open" while WhatsApp acks none of its sends.
     */
    ackHealth: varchar('ack_health', { length: 24 }).$type<
      'ok' | 'deaf' | 'needs_relink'
    >(),
    deafSince: timestamp('deaf_since', { withTimezone: true }),
    lastAutoRestartAt: timestamp('last_auto_restart_at', {
      withTimezone: true,
    }),
    ackCheckedAt: timestamp('ack_checked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('whatsapp_instances_org_idx').on(table.organizationId),
    index('whatsapp_instances_provider_id_idx').on(table.providerInstanceId),
  ],
);

/**
 * Send-via allowlist: agents may message from these instances without
 * becoming the instance owner (ownedByUserId still drives auto-assign).
 */
export const whatsappInstanceAllowedUsers = pgTable(
  'whatsapp_instance_allowed_users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('whatsapp_instance_allowed_users_unique').on(
      table.userId,
      table.whatsappInstanceId,
    ),
    index('whatsapp_instance_allowed_users_user_idx').on(
      table.organizationId,
      table.userId,
    ),
    index('whatsapp_instance_allowed_users_instance_idx').on(
      table.whatsappInstanceId,
    ),
  ],
);

export const whatsappWebhookLogs = pgTable(
  'whatsapp_webhook_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    providerInstanceId: varchar('provider_instance_id', {
      length: 255,
    }).notNull(),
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
    index('whatsapp_webhooks_provider_id_idx').on(table.providerInstanceId),
    index('whatsapp_webhooks_status_idx').on(table.processingStatus),
  ],
);
