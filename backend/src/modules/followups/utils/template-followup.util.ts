/** A template the follow-up may send (approved, auto follow-up on, purpose set). */
export type TemplateFollowupCandidate = {
  id: string;
  name: string;
  purpose: string | null;
  /** DoubleTick buttons as stored on the template row ({ text, type }[]). */
  buttons?: unknown;
};

export type TemplateFollowupDecision<T extends TemplateFollowupCandidate> =
  | { action: 'send'; template: T }
  | { action: 'defer'; until: Date; reason: string }
  | { action: 'skip'; reason: string };

/** The same template goes to one customer at most once in this many days. */
export const TEMPLATE_REPEAT_DAYS = 7;

/** Quick-reply button labels of a template, lower-cased and trimmed. */
export function templateButtonTexts(buttons: unknown): string[] {
  if (!Array.isArray(buttons)) return [];
  return buttons
    .map((b) => (b && typeof b === 'object' ? String((b as { text?: unknown }).text ?? '') : ''))
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Window-closed follow-up on official WhatsApp: decide whether to send a paid template now.
 *  · at most `maxPerSilence` template follow-ups since the customer's last message;
 *  · at least `gapHours` between two of them (else wait);
 *  · never a template sent to this customer in the last 7 days (`recentTemplateIds`);
 *  · never a template whose question the customer already answered: they replied to it, or
 *    tapped / typed one of its buttons (`answeredTemplateIds`, `answeredButtonTexts`);
 *  · best purpose first; within a purpose, not the same template as last time.
 */
export function pickTemplateFollowup<T extends TemplateFollowupCandidate>(input: {
  candidates: T[];
  purposes: string[];
  sentSinceReply: number;
  lastSentAt: Date | null;
  lastSentTemplateId: string | null;
  maxPerSilence: number;
  gapHours: number;
  recentTemplateIds?: string[];
  answeredTemplateIds?: string[];
  answeredButtonTexts?: string[];
  now?: Date;
}): TemplateFollowupDecision<T> {
  const now = input.now ?? new Date();
  if (input.maxPerSilence <= 0) return { action: 'skip', reason: 'template follow-ups set to 0' };
  if (input.sentSinceReply >= input.maxPerSilence) {
    return { action: 'skip', reason: `template limit reached (${input.maxPerSilence} since last reply)` };
  }
  if (input.lastSentAt) {
    const until = new Date(input.lastSentAt.getTime() + input.gapHours * 60 * 60 * 1000);
    if (until > now) return { action: 'defer', until, reason: `template gap ${input.gapHours}h` };
  }

  const recent = new Set(input.recentTemplateIds || []);
  const answeredIds = new Set(input.answeredTemplateIds || []);
  const answeredTexts = new Set((input.answeredButtonTexts || []).map((t) => t.trim().toLowerCase()));
  const answered = (c: T) =>
    answeredIds.has(c.id) || templateButtonTexts(c.buttons).some((t) => answeredTexts.has(t));

  let blockedReason: string | null = null;
  for (const purpose of input.purposes) {
    const matches = input.candidates.filter((c) => c.purpose === purpose);
    if (!matches.length) continue;
    const allowed = matches.filter((c) => !recent.has(c.id) && !answered(c));
    if (!allowed.length) {
      blockedReason ??= matches.some(answered)
        ? 'customer already answered this question'
        : `same template sent in the last ${TEMPLATE_REPEAT_DAYS} days`;
      continue;
    }
    const fresh = allowed.find((c) => c.id !== input.lastSentTemplateId);
    return { action: 'send', template: fresh || allowed[0] };
  }
  return { action: 'skip', reason: blockedReason || 'no approved template for this follow-up' };
}
