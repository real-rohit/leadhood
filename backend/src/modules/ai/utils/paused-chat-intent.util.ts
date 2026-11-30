/**
 * sales_intent stage rules (PAYMENT_CONFIRMATION → Closing, PROPOSAL_REQUEST → proposal, …) read the
 * message intent. The live AI turn analyses every inbound message it answers; a chat the team took
 * over (paused_by_human / paused_by_system) never reaches that turn, so the memory-extraction job
 * runs one intent-only analysis on the newest customer lines for those chats instead.
 */
export interface PausedChatMessage {
  senderType: string;
  content: string | null | undefined;
}

const MAX_TEXT = 1500;

/** The customer text to analyse for a chat the AI is not answering; null = nothing to do. */
export function pausedChatIntentText(p: {
  aiStatus: string | null | undefined;
  recentMessages: PausedChatMessage[];
}): string | null {
  if (!p.aiStatus || p.aiStatus === 'active') return null;
  const customer = (p.recentMessages ?? [])
    .filter((m) => m.senderType === 'customer')
    .map((m) => String(m.content ?? '').trim())
    .filter((t) => t && !/^\[(image|video|audio|document|sticker)\]$/i.test(t));
  if (!customer.length) return null;
  const text = customer.slice(-3).join('\n').trim();
  return text ? text.slice(-MAX_TEXT) : null;
}

/** Normalise a message-analysis intent for stage rules and lead_states.extracted_data. */
export function intentForStageRules(
  intent: unknown,
  confidence: unknown,
): { intent: string; confidence: number } | null {
  const slug = typeof intent === 'string' ? intent.trim() : '';
  if (!slug || slug === 'UNKNOWN') return null;
  const n = typeof confidence === 'number' ? confidence : Number(confidence);
  const c = !Number.isFinite(n) ? 1 : n > 1 ? Math.min(n / 100, 1) : Math.max(0, n);
  return { intent: slug, confidence: c };
}
