import { sql } from 'drizzle-orm';
import { conversations } from '../../../core/database/schema/conversations.js';

/**
 * NULL-safe screens for the Escalation Monitor. A bare `NOT (a OR b)` is NULL
 * when every operand is NULL, so a paused chat with no category and no pause
 * reason silently dropped out of every list. COALESCE(..., false) keeps them.
 */
export const notApiFailure = () =>
  sql`NOT COALESCE((${conversations.escalationCategory} = 'api_failure' OR ${conversations.aiPauseReason} LIKE 'AI provider unavailable%'), false)`;

export const notOptedOut = () =>
  sql`NOT COALESCE((${conversations.aiPauseReason} ILIKE 'Customer opted out%' OR ${conversations.aiPauseReason} ILIKE '%CANCEL_REQUEST%' OR ${conversations.escalationReason} ILIKE 'Customer opted out%' OR ${conversations.escalationReason} ILIKE '%opted out%'), false)`;

export const notLostAgentAutoResume = () =>
  sql`NOT COALESCE((${conversations.aiPauseReason} LIKE 'Agent replied — AI auto-resumes%' AND ${conversations.escalationCategory} IS NULL AND ${conversations.escalatedAt} IS NULL), false)`;

/**
 * A paused chat with no category, no pause reason and no escalation time is a
 * legacy junk pause (10 such rows locally), not an escalation. Prod's hidden
 * real rows all carry escalated_at.
 */
export const carriesEscalationData = () =>
  sql`(${conversations.escalatedAt} IS NOT NULL OR ${conversations.escalationCategory} IS NOT NULL OR ${conversations.aiPauseReason} IS NOT NULL)`;
