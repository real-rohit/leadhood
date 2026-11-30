import {
  pgTable,
  uuid,
  varchar,
  timestamp,
  integer,
  boolean,
  index,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { leads } from './leads.js';
import { conversations } from './conversations.js';

/**
 * Unified ledger of agent phone calls — both CRM-attached recordings and
 * non-CRM (unmatched) metadata-only syncs from the mobile device.
 * Idempotent upsert key: (organizationId, userId, sourceFingerprint).
 */
export const agentPhoneCallEvents = pgTable(
  'agent_phone_call_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    phone: varchar('phone', { length: 32 }),
    /** incoming | outgoing | unknown — from Android CallLog type only */
    direction: varchar('direction', { length: 16 }).notNull().default('unknown'),
    isCrm: boolean('is_crm').notNull().default(false),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    conversationId: uuid('conversation_id').references(() => conversations.id, {
      onDelete: 'set null',
    }),
    calledAt: timestamp('called_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    durationSeconds: integer('duration_seconds'),
    fileName: varchar('file_name', { length: 512 }),
    sourceFingerprint: varchar('source_fingerprint', { length: 256 }).notNull(),
    /**
     * The phone's hangup ("live") fingerprint this CallLog row absorbed. One
     * physical call is first sent at hangup and again from Android CallLog;
     * this keeps them one row and makes a re-sent live entry idempotent.
     */
    liveFingerprint: varchar('live_fingerprint', { length: 256 }),
    hasRecording: boolean('has_recording').notNull().default(false),
    /**
     * Phone-side recording/upload state for a call-log row: found | pending |
     * uploading | failed | not_found. not_found = the app checked the OEM folder for 24h and no
     * file matched (recorder off, Google Dialer, wrong folder). null = old app.
     */
    recordingStatus: varchar('recording_status', { length: 16 }),
    activityId: uuid('activity_id'),
    noteId: uuid('note_id'),
    /**
     * recording = file/queue ledger (existing). call_log = phone CallLog spine.
     * Call-log rows are metadata only and must not inflate Non-CRM counts.
     */
    source: varchar('source', { length: 16 }).notNull().default('recording'),
    /** Why this dial is or is not a CRM call. */
    reasonCode: varchar('reason_code', { length: 64 }),
    fileFingerprint: varchar('file_fingerprint', { length: 256 }),
    /** Agent-confirmed mistake, distinct from the system reason. */
    agentReason: varchar('agent_reason', { length: 64 }),
    correctedLeadId: uuid('corrected_lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    correctedPhone: varchar('corrected_phone', { length: 32 }),
    reportedAt: timestamp('reported_at', { withTimezone: true }),
    /** Agent's own words about what went wrong. */
    reportNote: varchar('report_note', { length: 500 }),
    /** null = never reported. open | resolved | dismissed once an agent reports. */
    reportStatus: varchar('report_status', { length: 16 }),
    resolvedBy: uuid('resolved_by').references(() => users.id, {
      onDelete: 'set null',
    }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolutionNote: varchar('resolution_note', { length: 500 }),
    /**
     * Why this recording landed on this lead: filename_phone | call_log |
     * dial_session | contact_name | … Without it a wrong match is unexplainable.
     */
    matchMethod: varchar('match_method', { length: 48 }),
    /** More than one lead/chat shared the number, so the pick was a guess. */
    matchAmbiguous: boolean('match_ambiguous').notNull().default(false),
    /** How many CRM records shared the number at import time. */
    matchCandidates: integer('match_candidates'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex('agent_phone_call_events_org_user_fp_uidx').on(
      table.organizationId,
      table.userId,
      table.sourceFingerprint,
    ),
    index('agent_phone_call_events_org_called_at_idx').on(
      table.organizationId,
      table.calledAt,
    ),
    index('agent_phone_call_events_org_user_called_at_idx').on(
      table.organizationId,
      table.userId,
      table.calledAt,
    ),
    index('agent_phone_call_events_org_is_crm_idx').on(
      table.organizationId,
      table.isCrm,
    ),
    index('agent_phone_call_events_org_source_called_idx').on(
      table.organizationId,
      table.source,
      table.calledAt,
    ),
    index('agent_phone_call_events_org_report_status_idx').on(
      table.organizationId,
      table.reportStatus,
      table.reportedAt,
    ),
    index('agent_phone_call_events_org_ambiguous_idx').on(
      table.organizationId,
      table.matchAmbiguous,
      table.calledAt,
    ),
  ],
);

export type AgentPhoneCallEvent = typeof agentPhoneCallEvents.$inferSelect;
export type NewAgentPhoneCallEvent = typeof agentPhoneCallEvents.$inferInsert;
