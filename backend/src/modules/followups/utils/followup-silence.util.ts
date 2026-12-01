/**
 * Our own messages the customer has not answered: everything we sent after the customer's last
 * message. Follow-ups that keep asking the same question ("what business do you run?") to a
 * silent customer read as spam, so the follow-up writer gets these to avoid repeating them.
 */
export interface SilenceMessage {
  senderType: string;
  content: string | null;
  isInternal?: boolean | null;
}

/** Plain text of a stored message (image/media messages are JSON with a caption or text). */
export function followupMessageText(
  content: string | null | undefined,
): string {
  const raw = String(content || '').trim();
  if (!raw.startsWith('{')) return raw;
  try {
    const j = JSON.parse(raw) as Record<string, unknown>;
    const t = j.text ?? j.caption ?? j.body ?? j.message;
    return typeof t === 'string' ? t.trim() : '';
  } catch {
    return raw;
  }
}

/** Messages in time order (oldest first). Returns our unanswered texts, oldest first. */
export function unansweredOutboundTexts(
  ordered: SilenceMessage[],
  max = 4,
): string[] {
  const visible = ordered.filter((m) => !m.isInternal);
  let lastCustomer = -1;
  visible.forEach((m, i) => {
    if (m.senderType === 'customer') lastCustomer = i;
  });
  return visible
    .slice(lastCustomer + 1)
    .filter((m) => m.senderType !== 'customer' && m.senderType !== 'system')
    .map((m) => followupMessageText(m.content))
    .filter((t) => t.length > 0)
    .slice(-max);
}

/**
 * Which kind of follow-up to send, by how many of our messages are already unanswered.
 * The team does not follow up by hand, so the bot itself walks the ladder a good
 * salesperson uses: value → concrete offer with an easy time choice → polite "close the loop".
 */
export function followupStepHint(unansweredCount: number): string {
  if (unansweredCount <= 1) {
    return "STEP 1 (value): one concrete benefit or short example tied to the customer's own need, then one yes/no question.";
  }
  if (unansweredCount === 2) {
    return 'STEP 2 (concrete offer): a different angle from before — a ready, specific offer (short demo / call, visit, quote or price, a sample) with a choice of two times or options, e.g. "Tomorrow 11 am or 4 pm for a 5-minute call?".';
  }
  return 'STEP 3 (close the loop politely): a short, respectful message that makes replying easy and no-pressure, e.g. "If you do not need this right now, just tell me and I will not disturb you; or shall we talk later?" (written in the customer language). If such a message is already in OUR UNANSWERED MESSAGES, instead share one fresh useful thing (a result, a new offer) without any question pressure.';
}
