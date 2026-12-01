import { sql } from 'drizzle-orm';
import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { leads } from './leads.js';
import { tasks } from './tasks.js';
import { conversations } from './conversations.js';
import { whatsappTemplates } from './whatsapp_templates.js';

/** Why a missed-task fallback was not sent (null = it was sent). */
export const FOLLOWUP_FALLBACK_SKIP_REASONS = [
  'stop_label',
  'closed_stage',
  'opted_out',
  'no_template',
  'daily_cap',
  'repeat_window',
  'send_failed',
  'agent_acted',
  'customer_type',
  // F4: the chat is with the team (AI paused, hand-over task open).
  'handed_over',
  // F4: every fitting template asks what the customer already told us.
  'asks_known',
] as const;
export type FollowupFallbackSkipReason =
  (typeof FOLLOWUP_FALLBACK_SKIP_REASONS)[number];

/**
 * Missed task → DoubleTick fallback: one row per lead task the agent let go overdue, whether an
 * approved Utility template went out from the official number or why it was skipped. Personal
 * (Evolution) numbers never send these.
 */
export const followupFallbacks = pgTable(
  'followup_fallbacks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => leads.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => tasks.id, {
      onDelete: 'set null',
    }),
    /** Agent the task belonged to when it was missed. */
    agentUserId: uuid('agent_user_id'),
    /** The customer's one CRM conversation (the template goes into it from the DoubleTick number). */
    sourceConversationId: uuid('source_conversation_id').references(
      () => conversations.id,
      {
        onDelete: 'set null',
      },
    ),
    /** DoubleTick instance (whatsapp_instances.id) the template went out from. */
    doubletickInstanceId: uuid('doubletick_instance_id'),
    customerPhone: varchar('customer_phone', { length: 50 }),
    templateId: uuid('template_id').references(() => whatsappTemplates.id, {
      onDelete: 'set null',
    }),
    templateName: varchar('template_name', { length: 512 }),
    messageId: uuid('message_id'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    /** Mirrors the message status (queued / sent / delivered / read / failed). */
    deliveryStatus: varchar('delivery_status', { length: 20 }),
    customerRepliedAt: timestamp('customer_replied_at', { withTimezone: true }),
    skippedReason: varchar('skipped_reason', {
      length: 32,
    }).$type<FollowupFallbackSkipReason | null>(),
    detail: varchar('detail', { length: 500 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('followup_fallbacks_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('followup_fallbacks_lead_idx').on(table.leadId),
    // One row per task: two overlapping runs can never both send for the same task.
    uniqueIndex('followup_fallbacks_task_uidx')
      .on(table.taskId)
      .where(sql`${table.taskId} IS NOT NULL`),
    index('followup_fallbacks_phone_idx').on(
      table.organizationId,
      table.customerPhone,
    ),
  ],
);
