/**
 * F4: automatic templates must not ask what the customer already told us, and automatic sales
 * follow-ups wait while a chat is with the team. Pure rules (the DB read is in handed-over.util.ts).
 *
 * A window-closed template ("which use do you need the material for?") went to a lead whose need was
 * known (quantity, product, city, a rate already quoted by the team the day before). The check reads
 * the template's own text with P14's slot finder, in English, Hindi and Hinglish, and the business's
 * own words (business vocabulary): no trade word lives here.
 */
import { sql } from 'drizzle-orm';
import {
  EMPTY_BUSINESS_VOCABULARY,
  type BusinessVocabulary,
} from '../../products/business-vocabulary/business-vocabulary.util.js';
import type { KnownSlot } from '../context-v3/contracts.js';
import { slotsAsked } from '../context-v3/followup-context.util.js';

/** Questions that only make sense before the requirement is known. */
const DISCOVERY_SLOTS: KnownSlot[] = ['use', 'product', 'quantity', 'city'];

/** A money figure in a message (any currency mark the business writes). */
const MONEY = /(₹|\brs\.?\s?|\binr\s?|\$|\busd\s?|\baed\s?|€|£|रु\.?|रुपये)\s?\d|\d[\d,]*(\.\d+)?\s?(\/-|rupees|rupaye|रुपये)/i;

export function hasMoneyFigure(text: string | null | undefined): boolean {
  return MONEY.test(String(text || ''));
}

export interface TemplateKnownInput {
  /** The template body (variables may stay as {{…}}). */
  text: string;
  /** Slots the lead already answered (P14 LeadKnowledge.known). */
  known: Partial<Record<KnownSlot, string>>;
  /** We (team or AI) already quoted a rate in this chat. */
  rateQuoted: boolean;
  vocab?: BusinessVocabulary;
}

/**
 * Why this template would ask what is already known, or null when it may go. A discovery question
 * ("for which use…", "how much…", "which city…") is also out once the requirement is known (product
 * and quantity) or a rate was already quoted: the chat is past discovery.
 */
export function templateAsksKnown(input: TemplateKnownInput): string | null {
  const asked = slotsAsked(input.text, input.vocab ?? EMPTY_BUSINESS_VOCABULARY);
  if (!asked.length) return null;
  const answered = asked.filter((s) => input.known[s]);
  if (answered.length) return `asks what the customer already told us (${answered.join(', ')})`;
  const discovery = asked.filter((s) => DISCOVERY_SLOTS.includes(s));
  if (!discovery.length) return null;
  if (input.rateQuoted) return `asks a first question (${discovery.join(', ')}) after a rate was already quoted`;
  if (input.known.product && input.known.quantity)
    return `asks a first question (${discovery.join(', ')}) after the requirement is known`;
  return null;
}

/** Hand-over task sources: the AI paused the chat for a person (escalation pause, reply while paused). */
export const HANDOVER_TASK_SOURCES = ['escalation_pause', 'customer_reply_while_paused'] as const;

/** Paused-by states of a conversation that mean "the team has it". */
export function aiPausedForTeam(aiStatus: string | null | undefined): boolean {
  return /^paused/i.test(String(aiStatus || ''));
}

/** The DB side: is this chat with the team right now (AI paused + an open hand-over task)? */
export async function isHandedOverToTeam(
  db: { execute: (q: any) => Promise<any> },
  organizationId: string,
  conversationId: string,
): Promise<boolean> {
  const res: any = await db.execute(sql`
    SELECT true AS handed_over FROM conversations c
    WHERE c.id = ${conversationId} AND c.organization_id = ${organizationId}
      AND c.ai_status::text ILIKE 'paused%'
      AND EXISTS (
        SELECT 1 FROM tasks t
        WHERE t.organization_id = ${organizationId} AND t.conversation_id = c.id
          AND t.task_type = 'escalation_follow_up'
          AND t.source IN ('escalation_pause', 'customer_reply_while_paused')
          AND t.status::text IN ('todo', 'in_progress', 'blocked')
          AND t.deleted_at IS NULL)
    LIMIT 1`);
  const rows = Array.isArray(res) ? res : res?.rows ?? [];
  return rows[0]?.handed_over === true;
}
