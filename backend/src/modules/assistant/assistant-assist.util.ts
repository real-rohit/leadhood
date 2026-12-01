/**
 * Pure parts of POST /assistant/assist (spec §3.7): intent → which rule tools run and whether the
 * model adds a line, the cache key, and the one-line model prompt. The service does the I/O.
 */
import { createHash } from 'node:crypto';
import type { AssistantBlock, AssistantLanguage, LeadPack } from './assistant.types.js';
import { packBrief } from './assistant-pack.util.js';
import { tr } from '../task-engine/i18n/translate.js';
import { APP_LANGUAGE_PROMPT_NAMES } from '../../shared/i18n/app-languages.js';

export const ASSIST_INTENTS = ['reply', 'objection', 'coach', 'overview', 'next_step', 'price', 'products', 'call_prep', 'follow_up', 'template', 'timeline', 'stock'] as const;
export type AssistIntent = (typeof ASSIST_INTENTS)[number];

/** Intents whose answer is rule cards only (no model call, ever). */
export const RULE_ONLY_INTENTS: ReadonlySet<AssistIntent> = new Set(['overview', 'next_step', 'price', 'products', 'call_prep', 'follow_up', 'template', 'timeline', 'stock']);

/** Intents that get the rule cards first and then ONE model line (streamed). */
export const LLM_INTENTS: ReadonlySet<AssistIntent> = new Set(['reply', 'objection', 'coach']);

export function isAssistIntent(v: unknown): v is AssistIntent {
  return typeof v === 'string' && (ASSIST_INTENTS as readonly string[]).includes(v);
}

/** Companion tools to run for an intent, in order. */
export function toolsForIntent(intent: AssistIntent): string[] {
  switch (intent) {
    case 'overview':
      return ['next_move', 'lead_dossier'];
    case 'next_step':
      return ['next_move'];
    case 'price':
      return ['price_check'];
    case 'products':
      return ['products'];
    case 'call_prep':
      return ['call_prep'];
    case 'follow_up':
      return ['schedule_followup'];
    case 'template':
      return ['send_template_pick'];
    case 'timeline':
      return ['lead_timeline'];
    case 'stock':
      return ['stock_lookup'];
    case 'reply':
    case 'coach':
      return ['next_move'];
    case 'objection':
      return ['objection_help', 'next_move'];
    default:
      return ['next_move'];
  }
}

export type AssistKeyInput = { leadId: string; intent: string; version: string; messageText?: string | null; currentDraft?: string | null; instruction?: string | null; variant?: string | null; language?: string | null };

/** Stable key per lead version + intent + the member's inputs (1 h model-line cache, 10 min cards). */
export function assistCacheKey(input: AssistKeyInput): string {
  const raw = [input.leadId, input.intent, input.version, input.messageText ?? '', input.currentDraft ?? '', input.instruction ?? '', input.variant ?? '', input.language ?? ''].join('\u0001');
  return createHash('sha1').update(raw).digest('hex').slice(0, 24);
}

/** True when the pack says the bot still answers this chat (no reply suggestion then). */
export function botHandlesChat(pack: Pick<LeadPack, 'card'>): boolean {
  return pack.card.aiStatus === 'active';
}

const LANGUAGE_RULE: Record<AssistantLanguage | 'other', string> = {
  ...(Object.fromEntries(
    Object.entries(APP_LANGUAGE_PROMPT_NAMES).map(([k, name]) => [k, `Write in ${name}, the way the customer writes.`]),
  ) as Record<AssistantLanguage, string>),
  hindi: 'Write in Hindi (Devanagari), the way the customer writes.',
  hinglish: 'Write in Hinglish (Hindi words in Roman letters with simple English mixed in), the way the customer writes.',
  english: 'Write in simple, polite English.',
  other: 'Write in simple, polite English.',
};

/**
 * The one model line for reply / objection / coach: system + user prompt. English, static part first
 * so the provider cache holds it. Never asks for a price: numbers come only from price_check.
 */
export function buildAssistPrompt(input: { intent: AssistIntent; pack: LeadPack; messageText?: string | null; currentDraft?: string | null; instruction?: string | null; memberName?: string | null; businessName?: string | null }): { system: string; user: string } {
  const lang = input.pack.language;
  const system = [
    'You help a salesperson answer a customer on WhatsApp. Reply with ONE short message (1–3 sentences) the salesperson can send as is.',
    'Rules: never invent a price, rate, discount, stock or delivery date — if the customer asks for one, say the salesperson will send it; never promise anything not in the context; no greetings longer than two words; no markdown, no quotes around the text.',
    LANGUAGE_RULE[lang] ?? LANGUAGE_RULE.other,
    input.intent === 'objection' ? 'The customer raised an objection: acknowledge it in one clause, then give one concrete reason or next step.' : input.intent === 'coach' ? 'Say what the salesperson should reply now, as the message itself.' : 'Answer what the customer asked and move to the next step (visit, sample, call).',
  ].join('\n');
  const user = [
    `Business: ${input.businessName || 'our business'}. Salesperson: ${input.memberName || 'the member'}.`,
    'Lead context:',
    packBrief(input.pack, 900),
    input.messageText ? `Customer message to answer: "${input.messageText.slice(0, 600)}"` : '',
    input.currentDraft ? `The salesperson already typed: "${input.currentDraft.slice(0, 400)}" — improve it, keep their meaning.` : '',
    input.instruction ? `Instruction from the salesperson: ${input.instruction.slice(0, 300)}` : '',
    'Write the message now.',
  ]
    .filter(Boolean)
    .join('\n');
  return { system, user };
}

/** The model's text as a `draft` block (no hold: the member sends it through the composer). */
export function draftBlockFrom(pack: LeadPack, text: string, why: string, cacheKey: string, hasNumber: boolean): AssistantBlock {
  return {
    type: 'draft',
    lead: pack.card,
    variants: [{ id: 'suggested', label: 'suggested', text, language: pack.language === 'other' ? 'english' : pack.language }],
    why,
    actionId: null,
    providerInstanceId: pack.card.providerInstanceId ?? null,
    hasNumber,
    cacheKey,
    sources: pack.sources.slice(0, 3),
  };
}

/** Rule-made chips for the follow_up intent when no time was given (member language; parseWhen reads all three). */
export const FOLLOW_UP_WHEN_CHIP_KEYS = ['assistant.followup.chip.tomorrow11', 'assistant.followup.chip.tomorrowEvening', 'assistant.followup.chip.friday11', 'assistant.followup.chip.nextWeek'] as const;

export function followUpWhenChips(lang: AssistantLanguage): string[] {
  return FOLLOW_UP_WHEN_CHIP_KEYS.map((k) => tr(lang, k));
}
