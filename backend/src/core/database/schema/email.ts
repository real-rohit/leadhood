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
  date,
  primaryKey,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * Mail domains we receive for (our own MX). organizationId NULL = platform
 * domain (ventaiq.si): any org's addresses and user mailboxes can live on it.
 * The SMTP service only accepts RCPT TO on an address that exists on one of these.
 */
export const emailDomains = pgTable(
  'email_domains',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    domain: varchar('domain', { length: 253 }).notNull(),
    dkimSelector: varchar('dkim_selector', { length: 63 }).notNull(),
    /** PEM, encrypted with mcp-crypto (enc:v1:…) */
    dkimPrivateKey: text('dkim_private_key').notNull(),
    /** base64 SPKI — the p= value of the DKIM TXT record */
    dkimPublicKey: text('dkim_public_key').notNull(),
    /** Optional SMTP relay (SES / any SMTP): { url (encrypted), mode: 'fallback' | 'always' } */
    relay: jsonb('relay').$type<{
      url?: string;
      mode?: 'fallback' | 'always';
    } | null>(),
    /**
     * A customer's own domain used only to SEND as (sales@theirdomain.com). We never receive
     * for it (their MX stays theirs); verifiedAt is set once their SPF include + DKIM TXT check out.
     */
    sendOnly: boolean('send_only').notNull().default(false),
    /** general | cold. Cold campaigns send only from addresses on a cold domain (never the main one). */
    purpose: varchar('purpose', { length: 12 }).notNull().default('general'),
    verifiedAt: timestamp('verified_at', { withTimezone: true }),
    lastCheck: jsonb('last_check').$type<Record<string, unknown> | null>(),
    /** Amazon SES identity state (BYODKIM with our key + custom MAIL FROM); null = never synced. */
    sesStatus: jsonb('ses_status').$type<Record<string, unknown> | null>(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex('email_domains_domain_uidx').on(table.domain)],
);

/**
 * One address = one row (sales@…, support@…, rahul@…).
 * - createLeads: mail becomes a CRM inbox conversation / lead (the "email channel").
 * - mailboxEnabled: mail is kept in a mailbox (Mail page) for the owner user / org.
 * - userId set = a member's personal Leadhood mailbox (login OTP also goes here).
 * The id is the providerInstanceId on email messages, like a WhatsApp instance.
 */
export const emailAddresses = pgTable(
  'email_addresses',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    domainId: uuid('domain_id')
      .notNull()
      .references(() => emailDomains.id, { onDelete: 'cascade' }),
    /** full lowercase address */
    address: varchar('address', { length: 254 }).notNull(),
    displayName: varchar('display_name', { length: 255 }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'cascade' }),
    createLeads: boolean('create_leads').notNull().default(false),
    /** Official Leadhood box (support@, billing@…): only super admins see, open and change it. */
    adminOnly: boolean('admin_only').notNull().default(false),
    /** mailbox = a real @ventaiq.si box · forward = a <slug>-<8 hex>@ventaiq.si address a customer forwards their own mail to */
    kind: varchar('kind', { length: 20 }).notNull().default('mailbox'),
    /** forward: the customer's own address (sales@theirdomain.com) — treated as "us", shown as the sender when verified */
    sourceAddress: varchar('source_address', { length: 254 }),
    /** forward: pending provider confirmation (Gmail/Zoho/Hostinger code + link) until the first real mail */
    verification: jsonb('verification').$type<{
      provider: string;
      code?: string | null;
      link?: string | null;
      subject?: string | null;
      receivedAt: string;
    } | null>(),
    lastReceivedAt: timestamp('last_received_at', { withTimezone: true }),
    mailboxEnabled: boolean('mailbox_enabled').notNull().default(true),
    /** Copy every received mail to this outside address (user's personal email). */
    forwardTo: varchar('forward_to', { length: 254 }),
    forwardEnabled: boolean('forward_enabled').notNull().default(false),
    aiMode: varchar('ai_mode', { length: 20 }).notNull().default('active'),
    /** Agent who gets new leads from this address (else routing rules / unassigned). */
    assignedUserId: uuid('assigned_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    signature: text('signature'),
    /** First cold mail from this address: the warm-up daily cap counts from here. */
    coldWarmupStartedAt: timestamp('cold_warmup_started_at', { withTimezone: true }),
    active: boolean('active').notNull().default(true),
    createdById: uuid('created_by_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('email_addresses_address_uidx').on(table.address),
    index('email_addresses_org_idx').on(table.organizationId),
    index('email_addresses_user_idx').on(table.userId),
  ],
);

/** Mail kept in a mailbox (not the CRM lead inbox). One row per mailbox copy. */
export const mailboxMessages = pgTable(
  'mailbox_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    addressId: uuid('address_id')
      .notNull()
      .references(() => emailAddresses.id, { onDelete: 'cascade' }),
    folder: varchar('folder', { length: 20 }).notNull().default('inbox'), // inbox | sent | spam | trash
    direction: varchar('direction', { length: 10 }).notNull(), // in | out
    messageIdHeader: varchar('message_id_header', { length: 998 }),
    inReplyTo: varchar('in_reply_to', { length: 998 }),
    references: jsonb('references').$type<string[]>().default([]).notNull(),
    /** normalized subject + participants hash — groups a thread */
    threadKey: varchar('thread_key', { length: 64 }),
    fromAddress: varchar('from_address', { length: 254 }).notNull(),
    fromName: varchar('from_name', { length: 255 }),
    to: jsonb('to')
      .$type<Array<{ address: string; name?: string }>>()
      .default([])
      .notNull(),
    cc: jsonb('cc')
      .$type<Array<{ address: string; name?: string }>>()
      .default([])
      .notNull(),
    subject: varchar('subject', { length: 998 }),
    text: text('text'),
    html: text('html'),
    htmlKey: varchar('html_key', { length: 512 }),
    attachments: jsonb('attachments')
      .$type<
        Array<{
          key: string;
          fileName: string;
          mimeType: string;
          size: number;
          cid?: string;
        }>
      >()
      .default([])
      .notNull(),
    auth: jsonb('auth').$type<Record<string, unknown>>().default({}).notNull(),
    spamScore: integer('spam_score'),
    rawKey: varchar('raw_key', { length: 512 }),
    sendStatus: varchar('send_status', { length: 20 }), // out only: pending | sent | failed
    sendError: text('send_error'),
    sentByUserId: uuid('sent_by_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    readAt: timestamp('read_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    index('mailbox_messages_box_idx').on(
      table.addressId,
      table.folder,
      table.receivedAt,
    ),
    index('mailbox_messages_msgid_idx').on(table.messageIdHeader),
    index('mailbox_messages_thread_idx').on(table.addressId, table.threadKey),
  ],
);

/** Every mail the SMTP service handed us (accepted, spam, dropped) — audit + spam release. */
export const emailInboundLogs = pgTable(
  'email_inbound_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    messageIdHeader: varchar('message_id_header', { length: 998 }),
    mailFrom: varchar('mail_from', { length: 254 }),
    fromAddress: varchar('from_address', { length: 254 }),
    recipients: jsonb('recipients').$type<string[]>().default([]).notNull(),
    subject: varchar('subject', { length: 998 }),
    spamScore: integer('spam_score'),
    status: varchar('status', { length: 20 }).notNull(), // delivered | spam | dropped | error
    detail: text('detail'),
    payload: jsonb('payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('email_inbound_logs_org_created_idx').on(
      table.organizationId,
      table.createdAt,
    ),
    index('email_inbound_logs_status_idx')
      .on(table.status)
      .where(sql`${table.status} = 'spam'`),
  ],
);

/** One-time login codes (login with personal email or username@ventaiq.si). */
export const loginOtps = pgTable(
  'login_otps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    codeHash: varchar('code_hash', { length: 128 }).notNull(),
    sentTo: jsonb('sent_to').$type<string[]>().default([]).notNull(),
    attempts: integer('attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    requestIp: varchar('request_ip', { length: 64 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('login_otps_user_created_idx').on(table.userId, table.createdAt),
  ],
);

/**
 * Delivery events of mail we sent out (our own send record + SES → SNS notifications):
 * send | delivery | bounce (permanent) | soft_bounce | complaint | reject | delay.
 * Bounce / complaint rates per org and domain come from here.
 */
export const emailEvents = pgTable(
  'email_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id').references(() => organizations.id, {
      onDelete: 'cascade',
    }),
    /** From domain of the mail */
    domain: varchar('domain', { length: 253 }),
    type: varchar('type', { length: 20 }).notNull(),
    recipient: varchar('recipient', { length: 254 }).notNull(),
    /** Our Message-ID (no <>) */
    messageId: varchar('message_id', { length: 998 }),
    /** SES MessageId */
    providerMessageId: varchar('provider_message_id', { length: 255 }),
    provider: varchar('provider', { length: 20 }).notNull().default('ses'),
    bounceType: varchar('bounce_type', { length: 40 }),
    bounceSubType: varchar('bounce_sub_type', { length: 60 }),
    detail: text('detail'),
    payload: jsonb('payload').$type<Record<string, unknown> | null>(),
    occurredAt: timestamp('occurred_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('email_events_org_occurred_idx').on(
      table.organizationId,
      table.occurredAt,
    ),
    index('email_events_provider_msg_idx').on(table.providerMessageId),
    // SNS delivers at least once: the same notification twice is one event.
    uniqueIndex('email_events_dedupe_uidx').on(
      table.providerMessageId,
      table.type,
      table.recipient,
    ),
  ],
);

/**
 * Org-level do-not-send list: hard bounces, complaints, or added by hand. Checked before every
 * send that leaves our server; the owner may remove an address (it then gets mail again).
 */
export const emailSuppressions = pgTable(
  'email_suppressions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    address: varchar('address', { length: 254 }).notNull(),
    /** bounce | complaint | manual */
    reason: varchar('reason', { length: 20 }).notNull(),
    detail: text('detail'),
    eventId: uuid('event_id').references(() => emailEvents.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('email_suppressions_org_address_uidx').on(
      table.organizationId,
      table.address,
    ),
  ],
);

/** Mails (recipients) per org per UTC day that left our server — the daily cap. */
export const emailSendCounters = pgTable(
  'email_send_counters',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    day: date('day').notNull(),
    sent: integer('sent').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.day] })],
);
