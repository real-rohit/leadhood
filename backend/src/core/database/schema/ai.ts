import {
  pgTable,
  uuid,
  varchar,
  text,
  timestamp,
  jsonb,
  integer,
  pgEnum,
  index,
  real,
  numeric,
} from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';
import { conversations } from './conversations.js';
import { leads } from './leads.js';

export const aiProviderEnum = pgEnum('ai_provider', [
  'openai',
  'gemini',
  'claude',
  'self_hosted',
  'groq',
  // Video Studio voice / video vendors (migration 0316).
  'elevenlabs',
  'kling',
  'runway',
  'luma',
  'fal',
  'replicate',
  // Higgsfield as a platform video key (migration 0378).
  'higgsfield',
  // HeyGen as a platform avatar-video key (migration 0440).
  'heygen',
]);

export const aiUsageLogs = pgTable(
  'ai_usage_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    provider: aiProviderEnum('provider').notNull(),
    model: varchar('model', { length: 255 }).notNull(),
    operationType: varchar('operation_type', { length: 255 }).notNull(), // e.g., 'intent_classification', 'workflow_generation'
    promptTokens: integer('prompt_tokens').notNull().default(0),
    completionTokens: integer('completion_tokens').notNull().default(0),
    totalTokens: integer('total_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    latencyMs: integer('latency_ms').notNull().default(0),
    costEstimate: varchar('cost_estimate', { length: 50 })
      .notNull()
      .default('0.00'), // Storing as string to avoid floating point issues if necessary, but numeric is better. Let's use numeric string.
    metadata: jsonb('metadata').$type<Record<string, any>>().default({}), // for storing prompt snippets or extracted entities if needed
    // Roadmap R2 scalar columns (migration 0258): who the call was for and how it was billed, so
    // monitoring never has to open the jsonb. Ids are plain uuids (no FK: a log outlives its lead).
    leadId: uuid('lead_id'),
    conversationId: uuid('conversation_id'),
    /** One id per processed customer turn (understand + reply loop + validate share it). */
    turnId: uuid('turn_id'),
    /** serviceForOperation(operationType): replies | checks | decisions | ... */
    service: varchar('service', { length: 20 }),
    /** Tokens written to a prompt / context cache in this call (billed once, at a premium). */
    cacheCreatedTokens: integer('cache_created_tokens').notNull().default(0),
    /** Claude stop_reason / Gemini finishReason ("length" means a cut-off reply). */
    finishReason: varchar('finish_reason', { length: 40 }),
    /** Date of the price table the cost was computed with. */
    pricingVersion: varchar('pricing_version', { length: 20 }),
    /** Hash of the tool names (in order) sent with the call; null when no tools. */
    toolsHash: varchar('tools_hash', { length: 64 }),
    /** Resolved reply language of the turn (english | hindi | hinglish). */
    language: varchar('language', { length: 16 }),
    /** AI Employees v2 (migration 0306): the employee and run the call was made for. Plain ids. */
    employeeId: uuid('employee_id'),
    runId: uuid('run_id'),
    /** AI credits charged for this call (migration 0316; see ai-credits.util.ts). */
    credits: numeric('credits', { precision: 14, scale: 4 }),
    /** platform | byok | exempt | org: whose key ran the call and whether credits count. */
    billedBy: varchar('billed_by', { length: 10 }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('ai_usage_logs_organization_id_idx').on(table.organizationId),
    index('ai_usage_logs_operation_type_idx').on(table.operationType),
    index('ai_usage_logs_created_at_idx').on(table.createdAt),
    index('ai_usage_logs_org_created_idx').on(table.organizationId, table.createdAt),
    index('ai_usage_logs_org_op_created_idx').on(
      table.organizationId,
      table.operationType,
      table.createdAt,
    ),
    index('ai_usage_logs_lead_id_idx').on(table.leadId),
  ],
);

export const escalationArbiterLogs = pgTable(
  'escalation_arbiter_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    leadId: uuid('lead_id').references(() => leads.id, {
      onDelete: 'set null',
    }),
    triggerType: varchar('trigger_type', { length: 64 }).notNull(),
    proposedPauseReason: text('proposed_pause_reason'),
    outcome: varchar('outcome', { length: 32 }).notNull(),
    decision: varchar('decision', { length: 32 }),
    confidence: real('confidence'),
    rootCause: varchar('root_cause', { length: 64 }),
    evidence: jsonb('evidence').$type<string[]>().default([]),
    fixesApplied: jsonb('fixes_applied').$type<Record<string, unknown>>(),
    handoff: jsonb('handoff').$type<Record<string, unknown>>(),
    preFlags: jsonb('pre_flags').$type<unknown[]>().default([]),
    reasoning: text('reasoning'),
    stateHash: varchar('state_hash', { length: 64 }),
    inputPacket: jsonb('input_packet').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index('escalation_arbiter_logs_org_idx').on(table.organizationId),
    index('escalation_arbiter_logs_lead_idx').on(table.leadId),
    index('escalation_arbiter_logs_conv_idx').on(table.conversationId),
    index('escalation_arbiter_logs_created_at_idx').on(table.createdAt),
  ],
);
