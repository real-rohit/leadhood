import { pgTable, uuid, varchar, text, timestamp, index } from 'drizzle-orm/pg-core';
import { organizations } from './organizations.js';

/** What a team member said about one AI reply on a bot review card (F3). */
export const BOT_REVIEW_VERDICTS = ['correct', 'wrong', 'person'] as const;
export type BotReviewVerdictKind = (typeof BOT_REVIEW_VERDICTS)[number];

/** Which reply engine wrote the reviewed reply: chat brain v3, or the old pipeline. */
export const BOT_REVIEW_ENGINES = ['v3', 'old'] as const;
export type BotReviewEngine = (typeof BOT_REVIEW_ENGINES)[number];

/**
 * One action on a bot review card (migration 0478): correct, wrong (+ the right answer) or give to a
 * person. Org-scoped with row-level security (read and write inside withOrg).
 */
export const botReviewVerdicts = pgTable(
  'bot_review_verdicts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** The review group (a Leadhood workspace group) the card was posted in. */
    groupId: uuid('group_id'),
    conversationId: uuid('conversation_id'),
    /** The AI reply the card showed (null when the AI sent nothing and handed over). */
    messageId: uuid('message_id'),
    customerMessageId: uuid('customer_message_id'),
    /** brain_v3_turns.id for a v3 reply. */
    turnRowId: uuid('turn_row_id'),
    engine: varchar('engine', { length: 8 }).$type<BotReviewEngine>().notNull(),
    verdict: varchar('verdict', { length: 16 }).$type<BotReviewVerdictKind>().notNull(),
    /** Wrong: what the team says the AI should have said. */
    rightAnswer: text('right_answer'),
    /** Short reason for the daily summary (the lesson as understood, else the staff text). */
    reason: text('reason'),
    actorUserId: uuid('actor_user_id'),
    actorPhone: varchar('actor_phone', { length: 20 }),
    actorRole: varchar('actor_role', { length: 32 }),
    /** text | poll | button */
    via: varchar('via', { length: 16 }).notNull().default('text'),
    /** learning_candidates.id the wrong became (P9). */
    candidateId: uuid('candidate_id'),
    /** saved | candidate_created | already_known | already_pending | already_rejected | learning_off | handover | … */
    outcome: varchar('outcome', { length: 32 }).notNull().default('saved'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('bot_review_verdicts_org_created_idx').on(table.organizationId, table.createdAt),
    index('bot_review_verdicts_turn_idx').on(table.organizationId, table.turnRowId),
  ],
);
