/**
 * What happens to a drafted reply after Validate (ai-agent.service.ts) has stopped it.
 *
 * Rule (owner, 3 Nov 2026): a draft that Validate stopped is never sent as written.
 * Wrong name / rate conflict (owner, 11 Nov 2026): the same single retry, told the mistake and the
 * right fact (the lead's name, the rate already given); the retry is checked again and any
 * blocking flag on it — the same mistake or another one — hands the chat to a person.
 *  - It gets one guided rewrite (the existing single attempt, §10u), checked in code only (§10an).
 *  - If the rewrite lands, the rewrite is sent (outcome `corrected`).
 *  - If the rewrite fails, throws, times out, returns nothing, or is rejected by a code check, the
 *    reply is HELD: nothing of the draft reaches the customer, the AI is paused for the chat and a
 *    "Flagged reply" task goes to a person (outcome `blocked`, reason tag `validator_blocked`).
 *  - If the rule judge itself could not run (provider error / timeout), the draft is held the same
 *    way, with no rewrite (there is no verdict to fix): reason tag `validator_unavailable`.
 *
 * Before this, a rule-judge flag whose rewrite did not land sent the original draft anyway
 * (`sent_despite_rule_flag`): 25 such replies reached customers between 27 Oct and 3 Nov 2026.
 */

/**
 * `wrong_name` / `rate_conflict` (audit R6, 2026-11-11): code checks that hold at once, with no
 * rewrite — a person checks the name or the rate (reply-consistency.util.ts).
 */
export type ValidateHoldTag =
  | 'validator_blocked'
  | 'validator_unavailable'
  | 'wrong_name'
  | 'rate_conflict';

export type ValidateCorrectionResult =
  | { kind: 'corrected'; message: string }
  | {
      kind: 'held';
      correctionRejected: string;
      /** The retry text when one came back but a check rejected it (both drafts go to the person). */
      retryDraft?: string;
    };

export interface ValidateCorrectionInput {
  /** One guided rewrite of the stopped draft. May return null or throw. */
  regenerate: () => Promise<string | null>;
  /**
   * Validate on the rewrite (code checks, incl. wrong name / rate conflict): null when it may be
   * sent, else why it was rejected. Never triggers a second rewrite.
   */
  checkCorrection: (corrected: string) => string | null | Promise<string | null>;
}

/**
 * Runs the single rewrite and decides: send the rewrite, or hold. Never returns the original
 * draft as something to send.
 */
export async function correctOrHold(
  input: ValidateCorrectionInput,
): Promise<ValidateCorrectionResult> {
  let corrected: string | null = null;
  try {
    corrected = await input.regenerate();
  } catch (err: any) {
    return {
      kind: 'held',
      correctionRejected: `Correction failed: ${err?.message || String(err)}`,
    };
  }
  const message = (corrected || '').trim();
  if (!message) {
    return { kind: 'held', correctionRejected: 'Correction returned no reply' };
  }
  let rejected: string | null;
  try {
    rejected = await input.checkCorrection(message);
  } catch (err: any) {
    rejected = `Correction check failed: ${err?.message || String(err)}`;
  }
  if (rejected) return { kind: 'held', correctionRejected: rejected, retryDraft: message };
  return { kind: 'corrected', message };
}

/**
 * Pause / escalation reason for a held reply. Starts with "Reply blocked by Validate" so
 * classifyEscalationReason keeps it in the `validate_flagged` category.
 */
export function validateHoldReason(
  tag: ValidateHoldTag,
  reason: string,
): string {
  return `Reply blocked by Validate (${tag}): ${reason}`;
}

/** Failure reason when the rule judge could not give a verdict (error / timeout). */
export function judgeUnavailableReason(error: string): string {
  return `Rule judge could not check this reply (${error}) — held for a person to reply`;
}
