import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { whatsappInstances } from './whatsapp.js';
import { marketingMaterials } from './marketing_materials.js';

export type StatusCaptionMode = 'none' | 'name' | 'description';
export type StatusPostSource = 'plan' | 'manual';
export type StatusPostType = 'image' | 'video' | 'text';
export type StatusPostStatus =
  | 'scheduled'
  | 'posting'
  | 'posted'
  | 'failed'
  | 'skipped'
  | 'cancelled';

/**
 * Daily WhatsApp Status plan for one Evolution number: at which times (in the plan's time
 * zone) a status goes up, on which days, and which Marketing Materials it rotates through.
 */
export const whatsappStatusPlans = pgTable(
  'whatsapp_status_plans',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** 'HH:mm' wall times, sorted; one status per time. */
    times: jsonb('times').$type<string[]>().notNull().default([]),
    /** 0 = Sunday … 6 = Saturday. */
    days: jsonb('days').$type<number[]>().notNull().default([0, 1, 2, 3, 4, 5, 6]),
    /** null = the organization's time zone. */
    timezone: varchar('timezone', { length: 64 }),
    /** Only materials with one of these tags; empty = every active photo/video. */
    materialTags: jsonb('material_tags').$type<string[]>().notNull().default([]),
    mediaTypes: jsonb('media_types')
      .$type<Array<'image' | 'video'>>()
      .notNull()
      .default(['image', 'video']),
    captionMode: varchar('caption_mode', { length: 16 })
      .$type<StatusCaptionMode>()
      .notNull()
      .default('description'),
    /** A HeyGen avatar video made in the last 24 hours takes the next slot before the library. */
    prioritizeHeygen: boolean('prioritize_heygen').notNull().default(true),
    /**
     * New stock first: a product added in the last 48 hours (with a photo) gets a branded
     * 9:16 video made automatically, and that video takes the next slot on this number.
     */
    autoNewStock: boolean('auto_new_stock').notNull().default(false),
    /** Only products in these categories count as new stock; empty = every category. */
    newStockCategoryIds: jsonb('new_stock_category_ids').$type<string[]>().notNull().default([]),
    /**
     * Caption for new-stock videos, typed by the owner. {name}, {category} and {details}
     * (thickness, slab count) are filled in. null = the built-in English caption.
     */
    newStockCaption: varchar('new_stock_caption', { length: 255 }),
    /** After each status, also post the same photo/video as a Story (Instagram / Facebook). */
    alsoInstagramStory: boolean('also_instagram_story').notNull().default(false),
    alsoFacebookStory: boolean('also_facebook_story').notNull().default(false),
    /** Videos also go up once as a Reel on the connected Instagram and Facebook accounts. */
    alsoReels: boolean('also_reels').notNull().default(false),
    updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('whatsapp_status_plans_instance_uq').on(table.whatsappInstanceId),
  ],
);

/** One status: a planned slot (filled at post time) or one added by hand. */
export const whatsappStatusPosts = pgTable(
  'whatsapp_status_posts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    planId: uuid('plan_id').references(() => whatsappStatusPlans.id, {
      onDelete: 'set null',
    }),
    /** Plan slot in plan wall time, e.g. '2026-11-04 10:00' (unique per plan). */
    slotKey: varchar('slot_key', { length: 24 }),
    source: varchar('source', { length: 8 }).$type<StatusPostSource>().notNull(),
    /** Chosen at post time for plan slots unless someone picked one. */
    materialId: uuid('material_id').references(() => marketingMaterials.id, {
      onDelete: 'set null',
    }),
    type: varchar('type', { length: 8 }).$type<StatusPostType>(),
    /** Caption for photo/video, body for text. null = from the plan's caption mode. */
    text: text('text'),
    backgroundColor: varchar('background_color', { length: 16 }),
    scheduledAt: timestamp('scheduled_at', { withTimezone: true }).notNull(),
    status: varchar('status', { length: 12 })
      .$type<StatusPostStatus>()
      .notNull()
      .default('scheduled'),
    /** WhatsApp key id of the posted status; replies quote it. */
    providerMessageId: varchar('provider_message_id', { length: 128 }),
    /** Every part's message id (a status to all contacts goes out 1,000 people at a time). */
    providerMessageIds: jsonb('provider_message_ids').$type<string[]>().notNull().default([]),
    /** People this status goes to, how many got it so far, and the last contact sent (sorted). */
    audienceTotal: integer('audience_total'),
    audienceSent: integer('audience_sent'),
    audienceCursor: varchar('audience_cursor', { length: 64 }),
    /** Failed tries of the next part; parts stop after 3. */
    chunkAttempts: integer('chunk_attempts').notNull().default(0),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    error: text('error'),
    replyCount: integer('reply_count').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    /** AI Employees v2 (migration 0306): the employee that scheduled it (Stop all cancels these). Plain id. */
    createdByEmployeeId: uuid('created_by_employee_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('whatsapp_status_posts_plan_slot_uq').on(table.planId, table.slotKey),
    index('whatsapp_status_posts_due_idx').on(table.status, table.scheduledAt),
    index('whatsapp_status_posts_instance_time_idx').on(
      table.whatsappInstanceId,
      table.scheduledAt,
    ),
    index('whatsapp_status_posts_provider_msg_idx').on(
      table.whatsappInstanceId,
      table.providerMessageId,
    ),
  ],
);

/** A customer's reply to one of our statuses (also posts made from the phone). */
export const whatsappStatusReplies = pgTable(
  'whatsapp_status_replies',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    /** null when the status was posted from the phone, not by the CRM. */
    statusPostId: uuid('status_post_id').references(() => whatsappStatusPosts.id, {
      onDelete: 'set null',
    }),
    statusMessageId: varchar('status_message_id', { length: 128 }).notNull(),
    conversationId: uuid('conversation_id'),
    messageId: uuid('message_id').notNull(),
    leadId: uuid('lead_id'),
    customerPhone: varchar('customer_phone', { length: 50 }).notNull(),
    customerName: varchar('customer_name', { length: 255 }),
    content: text('content'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('whatsapp_status_replies_message_uq').on(table.messageId),
    index('whatsapp_status_replies_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('whatsapp_status_replies_post_idx').on(table.statusPostId),
  ],
);
