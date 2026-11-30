import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';
import { users } from './users.js';

/**
 * AI Agent (Veda) turns where it refused, said it cannot, had no tool, hit a tool error or gave no
 * answer (agent-refusals.util.ts). Written by the agent loop; read by the super admin "Agent
 * refusals" page and MCP list_agent_refusals so the team keeps closing the gaps.
 */
export const agentRefusals = pgTable(
  'agent_refusals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    /** What the member asked (trimmed). */
    ask: text('ask').notNull(),
    /** What the agent answered (trimmed). */
    reply: text('reply').notNull(),
    /** no_capability | tool_error | no_tool_match | no_answer | round_limit | not_allowed | partial_data */
    category: varchar('category', { length: 32 }).notNull(),
    /** Short reason in plain words (which signal fired, the tool error). */
    reason: text('reason'),
    /** Best guess of the tool / intent that would have answered it. */
    missingTool: varchar('missing_tool', { length: 120 }),
    /** Tools the turn called, in order. */
    toolsUsed: jsonb('tools_used').$type<string[]>().default([]).notNull(),
    /** Normalized ask: similar asks share it and one status (agent_refusal_groups). */
    fingerprint: varchar('fingerprint', { length: 200 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('agent_refusals_created_idx').on(t.createdAt),
    index('agent_refusals_fingerprint_idx').on(t.fingerprint),
    index('agent_refusals_org_idx').on(t.organizationId, t.createdAt),
  ],
);

/** The team's status for one group of similar refusals (keyed by fingerprint). */
export const agentRefusalGroups = pgTable('agent_refusal_groups', {
  fingerprint: varchar('fingerprint', { length: 200 }).primaryKey(),
  /** new | planned | fixed | wont_do */
  status: varchar('status', { length: 16 }).notNull().default('new'),
  note: text('note'),
  updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type AgentRefusalRow = typeof agentRefusals.$inferSelect;
