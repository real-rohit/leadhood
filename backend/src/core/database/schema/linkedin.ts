import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  index,
  uniqueIndex,
  jsonb,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';

/** rera / credai = builder lists, import = a CSV, apollo = an Apollo export, research = AI prospect research, manual / extension = added by a person. */
export type LinkedinTargetSource =
  | 'rera'
  | 'credai'
  | 'import'
  | 'apollo'
  | 'research'
  | 'manual'
  | 'extension';
/**
 * new → claimed (a person has it open) → sent (connection request sent by the person) →
 * accepted (became a lead) → messaged (first message sent by the person). skipped at any step.
 */
export type LinkedinTargetStatus =
  | 'new'
  | 'claimed'
  | 'sent'
  | 'accepted'
  | 'messaged'
  | 'skipped';

/**
 * LinkedIn outreach queue: real-estate builders' owners and purchase heads to connect with. The AI
 * writes the connection note and the first message; a person always presses LinkedIn's own
 * Send button (the extension only fills the note box). Leadhood never sends anything on LinkedIn.
 */
export const linkedinTargets = pgTable(
  'linkedin_targets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Clean profile link https://www.linkedin.com/in/<slug>/; null until someone finds the profile. */
    profileUrl: text('profile_url'),
    /** The /in/<slug> part, lower case; one row per profile. */
    profileSlug: varchar('profile_slug', { length: 200 }),
    name: varchar('name', { length: 200 }).notNull(),
    title: varchar('title', { length: 300 }),
    company: varchar('company', { length: 300 }),
    city: varchar('city', { length: 120 }),
    /** A project of theirs (from RERA), so the note can name it. */
    project: varchar('project', { length: 300 }),
    source: varchar('source', { length: 12 })
      .$type<LinkedinTargetSource>()
      .notNull(),
    /** Anything else the list said (website, RERA number, email…), shown to the AI. */
    notes: text('notes'),
    /** AI connection notes (max 300 characters each). */
    drafts: jsonb('drafts').$type<string[]>().notNull().default([]),
    /** AI first messages, written once the person accepted. */
    messageDrafts: jsonb('message_drafts').$type<string[]>().notNull().default([]),
    status: varchar('status', { length: 12 })
      .$type<LinkedinTargetStatus>()
      .notNull()
      .default('new'),
    claimedBy: uuid('claimed_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    /** The note the person sent (after any edit); empty when sent without a note. */
    finalNote: text('final_note'),
    sentBy: uuid('sent_by').references(() => users.id, { onDelete: 'set null' }),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    leadId: uuid('lead_id').references(() => leads.id, { onDelete: 'set null' }),
    finalMessage: text('final_message'),
    messagedAt: timestamp('messaged_at', { withTimezone: true }),
    /** person | ai_not_fit | no_profile | expired */
    skipReason: varchar('skip_reason', { length: 40 }),
    doneBy: uuid('done_by').references(() => users.id, { onDelete: 'set null' }),
    addedBy: uuid('added_by').references(() => users.id, {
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
    uniqueIndex('linkedin_targets_org_slug_uidx')
      .on(table.organizationId, table.profileSlug)
      .where(sql`profile_slug IS NOT NULL`),
    index('linkedin_targets_org_status_idx').on(
      table.organizationId,
      table.status,
      table.createdAt,
    ),
    index('linkedin_targets_sent_idx').on(
      table.organizationId,
      table.sentBy,
      table.sentAt,
    ),
  ],
);
