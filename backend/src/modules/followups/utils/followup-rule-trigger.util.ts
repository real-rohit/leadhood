import { BadRequestException } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';

/** Triggers the follow-up rules engine runs (followup-rules-engine.service.ts). */
export const RUNNABLE_RULE_TRIGGERS = [
  'no_reply',
  'proposal_sent',
  'stage_change',
  'buying_signal',
] as const;
export type RunnableRuleTrigger = (typeof RUNNABLE_RULE_TRIGGERS)[number];
/** custom_ai: the AI agent's own follow-ups decide; the engine never schedules for it. */
export const RULE_TRIGGERS = [...RUNNABLE_RULE_TRIGGERS, 'custom_ai'] as const;

export function isRunnableTrigger(c: unknown): c is RunnableRuleTrigger {
  return (RUNNABLE_RULE_TRIGGERS as readonly string[]).includes(String(c));
}

const num = (x: unknown, d: number) =>
  x !== null && x !== '' && Number.isFinite(Number(x)) ? Number(x) : d;
const uuid = (x: unknown) =>
  typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x) ? x : null;

/** A real chat message (not an internal note, a system line or a deleted row). */
const CHAT_MESSAGE = sql`m.conversation_id = l.conversation_id AND m.deleted_at IS NULL AND m.is_internal = false AND m.sender_type <> 'system'`;

/** When the customer last wrote (NULL = never). */
const LAST_CUSTOMER_AT = sql`(SELECT max(m.created_at) FROM messages m WHERE ${CHAT_MESSAGE} AND m.sender_type = 'customer')`;

export type RuleTriggerParts = {
  /** When the trigger happened for this lead (NULL = it has not). */
  eventAt: SQL;
  /** Extra condition on the lead. */
  extra: SQL;
  /** A rule follow-up made after this time already answered this trigger (no repeat). */
  answeredSince: SQL;
};

/**
 * The trigger of a follow-up rule as SQL over `leads l`.
 * - no_reply: our message is the last one in the chat (the customer has not answered);
 *   at most once per silence: a new rule follow-up only after the customer writes again.
 * - proposal_sent: the latest proforma sent / viewed and not accepted (sent_at).
 * - stage_change: the latest stage move; with value.stageId only leads now in that stage.
 * - buying_signal: AI buying-signal score at least value.minScore (default 50); the time is the
 *   latest detected signal.
 */
export function ruleTriggerParts(
  condition: string,
  value: unknown,
): RuleTriggerParts {
  const v =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  switch (condition) {
    case 'no_reply':
      return {
        eventAt: sql`(SELECT m.created_at FROM messages m WHERE ${CHAT_MESSAGE}
          ORDER BY m.created_at DESC LIMIT 1)`,
        extra: sql`(SELECT m.sender_type FROM messages m WHERE ${CHAT_MESSAGE}
          ORDER BY m.created_at DESC LIMIT 1) IN ('user', 'ai')`,
        answeredSince: sql`COALESCE(${LAST_CUSTOMER_AT}, '-infinity'::timestamptz)`,
      };
    case 'proposal_sent': {
      const at = sql`(SELECT max(p.sent_at) FROM proforma_invoices p WHERE p.lead_id = l.id
        AND p.deleted_at IS NULL AND p.status IN ('sent', 'viewed'))`;
      return { eventAt: at, extra: sql`true`, answeredSince: at };
    }
    case 'stage_change': {
      const stageId = uuid(v.stageId);
      const at = sql`(SELECT max(a.created_at) FROM lead_activities a WHERE a.lead_id = l.id AND a.type = 'stage_change')`;
      return {
        eventAt: at,
        extra: stageId ? sql`l.stage_id = ${stageId}` : sql`true`,
        answeredSince: at,
      };
    }
    case 'buying_signal': {
      const min = Math.min(Math.max(num(v.minScore, 50), 0), 100);
      const at = sql`(SELECT max((h->>'at')::timestamptz) FROM jsonb_array_elements(
          CASE WHEN jsonb_typeof(l.ai_memory->'buying_signal_hits') = 'array'
            THEN l.ai_memory->'buying_signal_hits' ELSE '[]'::jsonb END) h
        WHERE h->>'at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}')`;
      return {
        eventAt: at,
        extra: sql`COALESCE(NULLIF(l.ai_memory->>'buying_signals', '')::numeric, 0) >= ${min}`,
        answeredSince: at,
      };
    }
    default:
      throw new BadRequestException(
        `A follow-up rule runs on ${RUNNABLE_RULE_TRIGGERS.join(', ')} (custom_ai is left to the AI agent)`,
      );
  }
}

/** Open lead with a chat: not deleted, open, not in a won / lost stage. */
export const OPEN_LEAD_WITH_CHAT = sql`l.deleted_at IS NULL AND l.is_open = true AND l.conversation_id IS NOT NULL
  AND (s.id IS NULL OR s.kind = 'open')`;

/** Someone already owns the next touch: an agent's follow-up, a campaign, or another rule. */
export const OTHER_FOLLOWUP_PLANNED = sql`EXISTS (SELECT 1 FROM lead_followups f WHERE f.lead_id = l.id
  AND f.status = 'scheduled' AND (f.type <> 'ai_initiated' OR f.campaign_id IS NOT NULL))`;

/** Fills {{customerName}}, {{agentName}}, {{productInterest}}; a missing value leaves no gap. */
export function renderRuleTemplate(
  template: string,
  vars: {
    customerName?: string | null;
    agentName?: string | null;
    productInterest?: string | null;
  },
): string {
  const map: Record<string, string> = {
    customername: (vars.customerName || '').trim(),
    agentname: (vars.agentName || '').trim(),
    productinterest: (vars.productInterest || '').trim(),
  };
  return template
    .replace(/\{\{\s*(\w+)\s*\}\}/g, (all, key: string) => {
      const k = key.toLowerCase();
      return k in map ? map[k] : all;
    })
    .replace(/[ \t]+([,.!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}
