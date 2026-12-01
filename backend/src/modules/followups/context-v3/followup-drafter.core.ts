/**
 * P14 follow-up drafter core: one prompt built from the customer file, deal memory and the prepared next
 * move; one model call; code checks; one rewrite with fix notes when a check fails. No Nest and no DB, so
 * the backend and the golden-set runner use the same code (the caller passes the model and the gate).
 */
import type {
  CustomerLanguage,
  DraftHit,
  FollowupDraft,
  FollowupDraftInput,
} from './contracts.js';
import {
  checkFollowupDraft,
  fixNotes,
  FOLLOWUP_MAX_CHARS,
} from './followup-context.util.js';

/** One structured model call. */
export interface DraftModel {
  readonly model: string;
  generate(
    system: string,
    prompt: string,
    schema: Record<string, unknown>,
  ): Promise<{
    data: { message?: string; reason_given?: string } | null;
    costUsd: number;
  }>;
}

/** Extra checks (the policy gate in the backend). Returns hits; never throws. */
export type DraftGate = (text: string) => Promise<DraftHit[]>;

export const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    reason_given: {
      type: 'string',
      description:
        'The one true, specific reason this message gives the customer to reply (for our log, in English).',
    },
    message: {
      type: 'string',
      description:
        'The WhatsApp message to the customer, in their language. Plain text, no emojis, no sign-off.',
    },
  },
  required: ['reason_given', 'message'],
  additionalProperties: false,
} as const;

const LANG_LINE: Record<CustomerLanguage, string> = {
  english: 'English',
  hinglish: 'Hinglish (Hindi in Roman letters, the way the customer writes)',
  hindi: 'Hindi in Devanagari',
};

export function buildDraftSystem(input: FollowupDraftInput): string {
  return `You are a top salesperson${input.businessName ? ` at ${input.businessName}` : ''} writing ONE WhatsApp follow-up to a customer who went quiet.
You know this customer: read the customer file, the deal memory and the chat before writing.

Rules (every one is checked by code after you write):
- Never ask anything already answered. KNOWN lists what the customer already told us; use it ("for your flooring in Gurugram"), never ask it again in any words.
- Give one true, specific reason to reply now, taken from the facts: an answer to their open question, a photo or option that fits what they said, a price we quoted, a promise we made, the next small step (a call time, a visit slot). Never a bare check-in ("just following up", "any update?").
- If they asked for a call later or said "not now / after Diwali", offer a fixed time or date to talk ("Kal 4 baje call karun?"), not "okay".
- If they asked about freight or delivery, answer with what the facts say, or offer to share it on a call; never invent a figure.
- Name: ${input.customerName ? `you may use "${input.customerName}" once` : 'use no name (we do not know their real name)'}. Never use a handle or a placeholder.
- Language: ${LANG_LINE[input.language]}. Do not switch languages.
- At most one question, easy to answer (yes/no or a choice of two). Under ${Math.floor(FOLLOWUP_MAX_CHARS / 2)} characters is best; never over ${FOLLOWUP_MAX_CHARS}.
- Do not repeat any of OUR UNANSWERED MESSAGES; take a new angle.
- Only state prices, stock, dates and offers that appear in the facts below. No new discount, no delivery promise.
- No emojis. No signature. No internal notes.
${input.ruleBlock || ''}`.trim();
}

export function buildDraftPrompt(input: FollowupDraftInput): string {
  const known = Object.entries(input.known)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join('\n');
  const chat = input.chat
    .slice(-20)
    .map(
      (m) =>
        `${m.role.toUpperCase()}: ${m.text.replace(/\s+/g, ' ').slice(0, 300)}`,
    )
    .join('\n');
  return [
    input.customerFileText ||
      '<customer_file>(nothing saved yet)</customer_file>',
    `DEAL MEMORY:\n${input.dealSummary || '(nothing quoted or promised yet)'}`,
    input.preparedText ? input.preparedText : '',
    input.nextMove ? `PREPARED NEXT MOVE: ${input.nextMove}` : '',
    `KNOWN (never ask again):\n${known || '(nothing yet)'}`,
    input.trueReason
      ? `TRUE REASON TO WRITE NOW (use it, word it naturally): ${input.trueReason}`
      : '',
    input.plannedIdea
      ? `WHAT THIS FOLLOW-UP WAS PLANNED FOR (an idea, not text to copy): ${input.plannedIdea.slice(0, 300)}`
      : '',
    input.productName
      ? `A photo of "${input.productName}" is attached to this message; mention it in a few words.`
      : '',
    `RECENT CHAT (oldest first):\n${chat || '(no messages)'}`,
    `OUR UNANSWERED MESSAGES (sent after their last message):\n${input.unanswered.map((u) => `- ${u.replace(/\s+/g, ' ').slice(0, 200)}`).join('\n') || '(none)'}`,
    'Write the follow-up now.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Draft, check, rewrite once with fix notes. Returns the best draft; `hits` empty means it passed every
 * check. The caller decides what to do with a draft that still has hits (the live path does not send it).
 */
export async function draftFollowup(
  input: FollowupDraftInput & { rawName: string | null },
  model: DraftModel,
  gate?: DraftGate,
): Promise<FollowupDraft> {
  const system = buildDraftSystem(input);
  let prompt = buildDraftPrompt(input);
  let cost = 0;
  let best: { message: string; reason: string; hits: DraftHit[] } | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const res = await model.generate(system, prompt, DRAFT_SCHEMA);
    cost += res.costUsd || 0;
    const message = String(res.data?.message || '').trim();
    const reason = String(res.data?.reason_given || '').trim();
    const hits = checkFollowupDraft({
      text: message,
      known: input.known,
      rawName: input.rawName,
      cleanName: input.customerName,
      language: input.language,
      unanswered: input.unanswered,
      vocab: input.vocab,
    });
    if (message && gate) hits.push(...(await gate(message).catch(() => [])));
    if (!best || hits.length < best.hits.length)
      best = { message, reason, hits };
    if (!hits.length) {
      return {
        message,
        reasonGiven: reason,
        language: input.language,
        model: model.model,
        costUsd: cost,
        hits: [],
        attempts: attempt,
      };
    }
    prompt = `${buildDraftPrompt(input)}\n\nYOUR LAST DRAFT:\n${message || '(empty)'}\n\nFIX THESE AND WRITE IT AGAIN:\n${fixNotes(hits, input.language)}`;
  }
  return {
    message: best?.message || '',
    reasonGiven: best?.reason || '',
    language: input.language,
    model: model.model,
    costUsd: cost,
    hits: best?.hits || [{ kind: 'no_reason', detail: 'empty' }],
    attempts: 2,
  };
}
