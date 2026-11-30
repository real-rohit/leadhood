import type { DoubletickTemplateHeader } from '../../../modules/evolution/utils/doubletick-template-header.util.js';
import {
  pgTable,
  uuid,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  varchar,
  text,
  integer,
  boolean,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import {
  leads,
  type FollowupCampaignFilterSpec,
  type FollowupCampaignLeadQuery,
} from './leads.js';
import { whatsappInstances } from './whatsapp.js';
import { conversations } from './conversations.js';

export type BroadcastStatus =
  'draft' | 'scheduled' | 'running' | 'paused' | 'completed' | 'cancelled';

export type BroadcastTimezoneMode = 'strict' | 'customer_phone';

export type BroadcastMessageMode = 'same' | 'variants';

export type BroadcastType = 'evolution' | 'doubletick_template';

/** Stored in broadcasts.variants. Legacy rows may still be plain strings. */
export type BroadcastVariant = {
  body: string;
  productId?: string | null;
};

export type BroadcastRecipientStatus =
  'pending' | 'sending' | 'sent' | 'failed' | 'skipped';

export type BroadcastTimezoneSource =
  'strict' | 'phone_country' | 'phone_overlap' | 'fallback';

export const broadcasts = pgTable(
  'broadcasts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: varchar('name', { length: 255 }).notNull(),
    status: varchar('status', { length: 20 })
      .$type<BroadcastStatus>()
      .notNull()
      .default('draft'),
    leadQuery: jsonb('lead_query')
      .$type<FollowupCampaignLeadQuery>()
      .default({})
      .notNull(),
    filterSpec: jsonb('filter_spec')
      .$type<FollowupCampaignFilterSpec | null>()
      .default(null),
    productIds: jsonb('product_ids').$type<string[]>().default([]).notNull(),
    messageBody: text('message_body').notNull().default(''),
    messageMode: varchar('message_mode', { length: 20 })
      .$type<BroadcastMessageMode>()
      .notNull()
      .default('same'),
    variants: jsonb('variants')
      .$type<Array<string | BroadcastVariant>>()
      .default([])
      .notNull(),
    timezoneMode: varchar('timezone_mode', { length: 20 })
      .$type<BroadcastTimezoneMode>()
      .notNull()
      .default('strict'),
    strictTimezone: varchar('strict_timezone', { length: 64 })
      .notNull()
      .default('Asia/Kolkata'),
    /** If true, leftover leads move to sibling numbers when this number is out of quota. */
    allowOverflow: boolean('allow_overflow').notNull().default(false),
    /**
     * 'evolution' = Unofficial WA API (free-form text/media).
     * 'doubletick_template' = DoubleTick official Meta WABA template blast.
     * Default 'evolution' keeps all existing rows backward-compatible.
     */
    broadcastType: varchar('broadcast_type', { length: 20 })
      .$type<BroadcastType>()
      .notNull()
      .default('evolution'),
    /** DoubleTick only: Meta template name, e.g. "summer_sale_v2" */
    templateName: varchar('template_name', { length: 255 }),
    /** DoubleTick only: template language code, e.g. "en" */
    templateLanguage: varchar('template_language', { length: 20 }),
    /** DoubleTick only: per-broadcast header variable or media override. */
    templateHeader: jsonb('template_header').$type<DoubletickTemplateHeader>(),
    /** DoubleTick only: ordered body placeholder values for {{1}}, {{2}}, etc. */
    templatePlaceholders: jsonb('template_placeholders')
      .$type<string[]>()
      .default([])
      .notNull(),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    /** AI Employees v2 (migration 0306): the employee that created it (Stop all cancels these). Plain id. */
    createdByEmployeeId: uuid('created_by_employee_id'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('broadcasts_org_idx').on(table.organizationId),
    index('broadcasts_org_status_idx').on(table.organizationId, table.status),
  ],
);

export const broadcastChannels = pgTable(
  'broadcast_channels',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    broadcastId: uuid('broadcast_id')
      .notNull()
      .references(() => broadcasts.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    startTime: varchar('start_time', { length: 5 }),
    endTime: varchar('end_time', { length: 5 }),
    gapMinSeconds: integer('gap_min_seconds').notNull().default(20),
    gapMaxSeconds: integer('gap_max_seconds').notNull().default(30),
    /** Per-broadcast daily send cap for this number. Null = window+gap capacity. */
    maxPerDay: integer('max_per_day'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('broadcast_channels_broadcast_instance_uidx').on(
      table.broadcastId,
      table.whatsappInstanceId,
    ),
    index('broadcast_channels_broadcast_idx').on(table.broadcastId),
  ],
);

export const broadcastRecipients = pgTable(
  'broadcast_recipients',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    broadcastId: uuid('broadcast_id')
      .notNull()
      .references(() => broadcasts.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    assignedInstanceId: uuid('assigned_instance_id').references(
      () => whatsappInstances.id,
      { onDelete: 'set null' },
    ),
    originalInstanceId: uuid('original_instance_id').references(
      () => whatsappInstances.id,
      { onDelete: 'set null' },
    ),
    phoneE164: varchar('phone_e164', { length: 32 }),
    inferredTimezone: varchar('inferred_timezone', { length: 64 }),
    timezoneSource: varchar('timezone_source', { length: 20 })
      .$type<BroadcastTimezoneSource>()
      .notNull()
      .default('fallback'),
    variantIndex: integer('variant_index').notNull().default(0),
    status: varchar('status', { length: 20 })
      .$type<BroadcastRecipientStatus>()
      .notNull()
      .default('pending'),
    skipReason: varchar('skip_reason', { length: 64 }),
    error: text('error'),
    /** Set the instant DoubleTick's API accepts the send — not when it actually reaches WhatsApp. */
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** DoubleTick's provider-assigned message id, used to match later status webhooks back to this row. */
    providerMessageId: varchar('provider_message_id', { length: 255 }),
    /** First confirmed status webhook (sent/delivered/read) — the real "actually went out" time. */
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    deliveryStatus: varchar('delivery_status', { length: 16 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('broadcast_recipients_broadcast_lead_uidx').on(
      table.broadcastId,
      table.leadId,
    ),
    index('broadcast_recipients_broadcast_status_idx').on(
      table.broadcastId,
      table.status,
    ),
    index('broadcast_recipients_instance_status_idx').on(
      table.broadcastId,
      table.assignedInstanceId,
      table.status,
    ),
    index('broadcast_recipients_provider_message_id_idx').on(
      table.providerMessageId,
    ),
  ],
);

export type BroadcastEventType =
  'sent' | 'failed' | 'rate_limited' | 'delivered' | 'read' | 'skipped';

/** Append-only live log for a broadcast's dashboard panel — same shape as ops_form_events. */
export const broadcastEvents = pgTable(
  'broadcast_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    broadcastId: uuid('broadcast_id')
      .notNull()
      .references(() => broadcasts.id, { onDelete: 'cascade' }),
    recipientId: uuid('recipient_id').references(() => broadcastRecipients.id, {
      onDelete: 'set null',
    }),
    event: varchar('event', { length: 16 })
      .$type<BroadcastEventType>()
      .notNull(),
    /** Short human-readable line, e.g. "Sent to Harshit (+919818188817)". */
    detail: text('detail').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('broadcast_events_broadcast_idx').on(
      table.broadcastId,
      table.createdAt,
    ),
    index('broadcast_events_org_idx').on(table.organizationId),
  ],
);
