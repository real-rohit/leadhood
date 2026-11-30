import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
  boolean,
  integer,
  text,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { whatsappInstances } from './whatsapp.js';

export const whatsappGroups = pgTable(
  'whatsapp_groups',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    whatsappInstanceId: uuid('whatsapp_instance_id')
      .notNull()
      .references(() => whatsappInstances.id, { onDelete: 'cascade' }),
    providerInstanceId: varchar('provider_instance_id', { length: 255 }).notNull(),
    groupJid: varchar('group_jid', { length: 255 }).notNull(),
    subject: varchar('subject', { length: 512 }).notNull().default(''),
    description: text('description'),
    pictureUrl: varchar('picture_url', { length: 2048 }),
    ownerJid: varchar('owner_jid', { length: 255 }),
    weAreAdmin: boolean('we_are_admin').notNull().default(false),
    participantCount: integer('participant_count').notNull().default(0),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    lastMessagePreview: varchar('last_message_preview', { length: 512 }),
    unreadCount: integer('unread_count').notNull().default(0),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    /** Group actions (group-action.util.ts): what the AI does with this group's messages. */
    actionConfig: jsonb('action_config').$type<Record<string, unknown>>().default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('whatsapp_groups_org_inst_jid_uidx').on(
      t.organizationId,
      t.providerInstanceId,
      t.groupJid,
    ),
    index('whatsapp_groups_org_admin_idx').on(
      t.organizationId,
      t.weAreAdmin,
      t.lastMessageAt,
    ),
  ],
);

export const whatsappGroupMessages = pgTable(
  'whatsapp_group_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    groupId: uuid('group_id')
      .notNull()
      .references(() => whatsappGroups.id, { onDelete: 'cascade' }),
    providerMessageId: varchar('provider_message_id', { length: 255 }).notNull(),
    senderJid: varchar('sender_jid', { length: 255 }),
    senderPhone: varchar('sender_phone', { length: 50 }),
    senderName: varchar('sender_name', { length: 255 }),
    fromMe: boolean('from_me').notNull().default(false),
    content: text('content').notNull().default(''),
    messageType: varchar('message_type', { length: 50 }).notNull().default('text'),
    mediaUrl: varchar('media_url', { length: 2048 }),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    uniqueIndex('whatsapp_group_messages_group_pmid_uidx').on(
      t.groupId,
      t.providerMessageId,
    ),
    index('whatsapp_group_messages_group_created_idx').on(
      t.groupId,
      t.createdAt,
    ),
  ],
);
