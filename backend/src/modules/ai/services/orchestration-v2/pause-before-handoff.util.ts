/**
 * Pause-before-promise (roadmap R6). Every escalation path used to send the "team will reach out"
 * holding message first and pause the AI after; when the pause threw, the customer kept a promise
 * nobody owned and the bot kept replying. Now the chat is paused (and hard human-owned) BEFORE any
 * holding message. One retry without the agent notification; a second failure reports through
 * `onFailed` (the caller logs an ai_mistakes guard:handoff-failed row) and returns false so the
 * caller sends no promise.
 */

export interface PauseBeforeHandoffParams<O extends Record<string, unknown>> {
  organizationId: string;
  conversationId: string;
  reason: string;
  options: O;
  logger?: { warn: (msg: string) => void; error: (msg: string) => void };
  onFailed?: (error: unknown) => Promise<void> | void;
}

export type PauseAiFn<O> = (
  organizationId: string,
  userId: null,
  conversationId: string,
  reason: string,
  aiStatus: 'paused_by_system',
  options: O,
) => Promise<unknown>;

export async function pauseBeforeHandoff<O extends Record<string, unknown>>(
  pauseAi: PauseAiFn<O>,
  p: PauseBeforeHandoffParams<O>,
): Promise<boolean> {
  try {
    await pauseAi(p.organizationId, null, p.conversationId, p.reason, 'paused_by_system', p.options);
    return true;
  } catch (first: any) {
    p.logger?.warn(
      `[Handoff] pauseAi failed for ${p.conversationId} (${first?.message || first}) — retrying without agent notification`,
    );
    try {
      await pauseAi(p.organizationId, null, p.conversationId, p.reason, 'paused_by_system', {
        ...p.options,
        skipAgentNotification: true,
      } as O);
      return true;
    } catch (second: any) {
      p.logger?.error(
        `[Handoff] pauseAi failed twice for ${p.conversationId}: ${second?.message || second} — no holding message sent`,
      );
      try {
        await p.onFailed?.(second);
      } catch {
        /* best effort */
      }
      return false;
    }
  }
}

/** Reason text → escalation category for the pause (was a hardcoded 'handoff'). */
export function escalationCategoryForReason(reason: string | null | undefined): 'handoff' | 'angry' {
  return /\b(?:angry|anger|gussa|gusse|abus|rude|furious|frustrat|shout|threat|complain)/i.test(String(reason || ''))
    ? 'angry'
    : 'handoff';
}

/**
 * Tool result for escalate_to_human when the pause failed twice: the model must not promise a
 * callback nobody owns. It answers the customer itself and points at the team's number instead.
 */
export const HANDOFF_UNCONFIRMED_TOOL_RESULT = {
  success: false,
  message:
    'Handoff NOT confirmed: the chat could not be handed to the team right now. Do not say the team will call, contact or get back to the customer. Answer what you can yourself; if the customer needs a person, give the team phone number from the business profile and invite them to call or WhatsApp it.',
} as const;

/** Same as a system note for the next model round of this turn. */
export const HANDOFF_UNCONFIRMED_SYSTEM_NOTE =
  '[HANDOFF NOT CONFIRMED] The escalate_to_human call did not go through. Do not promise a callback or that the team will reach out. Answer the customer yourself; if a person is needed, share the team phone number from the business profile and invite them to call or WhatsApp it. Reply in the customer\'s language.';

const CALLBACK_PROMISE =
  /\b(?:team|manager|sales\s+team|expert|executive|senior|colleague|sir|madam|someone|koi|we|hum)\s+(?:member\s+)?(?:(?:will|shall|aapko|apko|aapse|apse|jaldi|abhi|turant|shortly|soon|zaroor|jarur|definitely|aaj|kal|hi)\s+){0,3}(?:call|contact|reach\s+out|get\s+back|revert|connect|message|baat|sampark|phone|ring)\b|\b(?:we|hum)(?:'ll|\s+(?:will|shall))\s+(?:call|contact|get\s+back|reach\s+out|revert)\b|\b(?:aapko|apko|aapse|apse)\s+(?:call|contact|sampark)\s+(?:kiya\s+jaa?[ye]?e?ga|karenge|karegi|karega|hoga|aa[ye]?e?ga|kar(?:enge|te\s+hain))\b|\bcall\s*back\b|\bcallback\b|(?:टीम|मैनेजर)\s+(?:आपको|आपसे)?\s*(?:कॉल|संपर्क|बात)\s+(?:करेगी|करेगा|करेंगे)|आपको\s+(?:कॉल|संपर्क)\s+(?:किया\s+जाएगा|करेंगे)/i;

/**
 * "Team aapko call karegi" style promise in a draft. Checked only on a turn whose handoff was not
 * confirmed: with the AI still live and no human owning the chat, such a line is a promise nobody
 * keeps. Returns the offending phrase, or null.
 */
export function findCallbackPromise(reply: string): string | null {
  const m = String(reply || '').match(CALLBACK_PROMISE);
  return m ? m[0] : null;
}

/** Marker on leadState.runtimeContext: the pause must be retried on the next customer turn. */
export const PENDING_HANDOFF_RETRY_KEY = 'pendingHandoffRetry';

export interface PendingHandoffRetry {
  reason: string;
  /** ISO time of the failed attempt. */
  at: string;
  attempts: number;
}

export function readPendingHandoffRetry(runtimeContext: Record<string, unknown> | null | undefined): PendingHandoffRetry | null {
  const v = runtimeContext?.[PENDING_HANDOFF_RETRY_KEY] as Partial<PendingHandoffRetry> | undefined;
  if (!v || typeof v !== 'object' || typeof v.reason !== 'string' || !v.reason) return null;
  return { reason: v.reason, at: typeof v.at === 'string' ? v.at : new Date(0).toISOString(), attempts: Number(v.attempts) || 1 };
}
