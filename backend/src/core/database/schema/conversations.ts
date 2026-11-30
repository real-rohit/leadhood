import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  pgEnum,
  jsonb,
  index,
  uniqueIndex,
  integer,
  boolean,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { customers } from './customers.js';

export const aiStatusEnum = pgEnum('ai_status', [
  'active',
  'paused_by_system',
  'paused_by_human',
]);
export const conversationStatusEnum = pgEnum('conversation_status', [
  'open',
  'snoozed',
  'closed',
]);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerPhone: varchar('customer_phone', { length: 50 }).notNull(),
    customerId: uuid('customer_id').references(() => customers.id, {
      onDelete: 'set null',
    }),
    /**
     * Active open deal for AI/inbox. FK to leads.id added in migration SQL
     * (avoids circular schema import: leads → conversations → leads).
     */
    activeLeadId: uuid('active_lead_id'),
    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    status: conversationStatusEnum('status').notNull().default('open'),
    aiStatus: aiStatusEnum('ai_status').notNull().default('active'),
    unreadCount: integer('unread_count').default(0).notNull(),
    labels: jsonb('labels').$type<string[]>().default([]).notNull(),
    /** Set when a Lead Routing Rule placed this chat; the WhatsApp number owner then does not reclaim it. */
    routingRuleId: uuid('routing_rule_id'),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    /** Last customer / human-agent message. Inbox default sort uses this, not AI/followup. */
    lastHumanMessageAt: timestamp('last_human_message_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    escalatedAt: timestamp('escalated_at', { withTimezone: true }),
    escalationReason: varchar('escalation_reason', { length: 255 }),
    escalationCategory: varchar('escalation_category', { length: 50 }),
    aiPausedAt: timestamp('ai_paused_at', { withTimezone: true }),
    aiPausedBy: uuid('ai_paused_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    aiPauseReason: varchar('ai_pause_reason', { length: 255 }),
    // When set, the AI was auto-paused because a human agent replied from the
    // inbox. A delayed worker resumes the AI at this time (and replies if the
    // last message is from the customer). NULL for manual/escalation pauses.
    aiAutoResumeAt: timestamp('ai_auto_resume_at', { withTimezone: true }),
    // When set, the contact is blocked: incoming messages from this customer
    // are dropped (no conversation revive, no lead creation, no reply).
    blockedAt: timestamp('blocked_at', { withTimezone: true }),
    blockedById: uuid('blocked_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    /**
     * Soft-deleted social (Messenger/IG PSID) thread points at the surviving
     * WhatsApp conversation. Inbound on the old PSID must follow this pointer
     * instead of creating a duplicate lead. Not stored in leads.ai_memory —
     * that JSON is fully replaced by sales extraction / lead-details PATCH.
     */
    mergedIntoConversationId: uuid('merged_into_conversation_id'),
  },
  (table) => [
    index('conversations_organization_id_idx').on(table.organizationId),
    index('conversations_assigned_user_idx').on(table.assignedUserId),
    index('conversations_customer_phone_idx').on(table.customerPhone),
    index('conversations_customer_id_idx').on(table.customerId),
    index('conversations_active_lead_idx').on(table.activeLeadId),
    index('conversations_merged_into_idx').on(table.mergedIntoConversationId),
    index('conversations_org_human_msg_idx').on(
      table.organizationId,
      table.lastHumanMessageAt,
    ),
    // DoubleTick/Evolution multi-webhook fan-out cannot create 2 open threads
    // for the same org+phone (see ConversationResolver advisory lock).
    uniqueIndex('conversations_one_active_per_org_phone_uidx')
      .on(table.organizationId, table.customerPhone)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);

export const messageSenderTypeEnum = pgEnum('message_sender_type', [
  'user',
  'customer',
  'system',
  'ai',
]);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    senderType: messageSenderTypeEnum('sender_type').notNull(),
    content: varchar('content', { length: 65535 }).notNull(),
    isInternal: boolean('is_internal').default(false).notNull(),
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
    index('messages_organization_id_idx').on(table.organizationId),
    index('messages_conversation_id_idx').on(table.conversationId),
    index('messages_created_at_idx').on(table.createdAt),
    index('messages_conv_created_sender_idx').on(
      table.conversationId,
      table.createdAt,
      table.senderType,
    ),
    index('messages_live_org_created_idx')
      .on(table.organizationId, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    index('messages_live_org_conv_created_idx')
      .on(table.organizationId, table.conversationId, table.createdAt)
      .where(sql`${table.deletedAt} IS NULL`),
    // WhatsApp/DoubleTick delivery ACKs look up by provider id without
    // conversation_id. Without these, every receipt seq-scans messages.
    index('messages_org_provider_message_id_idx')
      .on(
        table.organizationId,
        sql`(${table.metadata} ->> 'providerMessageId')`,
      )
      .where(
        sql`${table.deletedAt} IS NULL AND coalesce(${table.metadata}->>'providerMessageId','') <> ''`,
      ),
    index('messages_org_meta_message_id_idx')
      .on(table.organizationId, sql`(${table.metadata} ->> 'messageId')`)
      .where(
        sql`${table.deletedAt} IS NULL AND coalesce(${table.metadata}->>'messageId','') <> ''`,
      ),
    index('messages_provider_message_ids_gin_idx')
      .using('gin', sql`(${table.metadata} -> 'providerMessageIds')`)
      .where(sql`${table.deletedAt} IS NULL`),
  ],
);
