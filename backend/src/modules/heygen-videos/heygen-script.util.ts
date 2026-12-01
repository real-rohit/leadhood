import { WORDS_PER_SECOND } from './heygen-videos.util.js';

export const SCRIPT_LANGUAGES = ['hinglish', 'hindi', 'english'] as const;
export type ScriptLanguage = (typeof SCRIPT_LANGUAGES)[number];
export const SCRIPT_SECONDS = [15, 30, 60] as const;

export interface ScriptFacts {
  business: { name: string; description?: string | null; industry?: string | null; city?: string | null };
  product?: {
    name: string;
    category?: string | null;
    description?: string | null;
    price?: string | null;
    details?: Record<string, string>;
  } | null;
  /** What the owner wants the video to be about, in their words. */
  idea?: string | null;
}

export const SCRIPT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short video title in English (max 60 characters)' },
    script: { type: 'string', description: 'Exactly the words the avatar says, nothing else' },
  },
  required: ['title', 'script'],
};

const LANGUAGE_RULE: Record<ScriptLanguage, string> = {
  hinglish:
    'Write in everyday spoken Hinglish: Hindi in Latin letters with the English words Indian shop owners really use (marble, granite, slab, finish, showroom, size). Not textbook Hindi.',
  hindi: 'Write in simple spoken Hindi in Devanagari script. Keep common trade words (marble, granite, slab) as people say them.',
  english: 'Write in simple, warm Indian English, the way a shop owner talks to a customer.',
};

/**
 * The org's content language (Social → AI planner → Content language, free text) as a script
 * language. Unknown text = Hinglish, the old default.
 */
export function scriptLanguageFrom(text: string | null | undefined): ScriptLanguage {
  const s = (text || '').toLowerCase();
  if (!s) return 'hinglish';
  if (s.includes('hinglish') || s.includes('latin')) return 'hinglish';
  if (s.includes('hindi') || s.includes('devanagari')) return 'hindi';
  if (s.includes('english')) return 'english';
  return 'hinglish';
}

export function targetWords(seconds: number): number {
  return Math.round(seconds * WORDS_PER_SECOND);
}

/** Longest owner style text the script writer takes. */
export const MAX_INSTRUCTIONS_CHARS = 2000;

export function scriptSystemPrompt(language: ScriptLanguage, instructions?: string | null): string {
  const own = (instructions || '').trim().slice(0, MAX_INSTRUCTIONS_CHARS);
  return [
    'You write short spoken scripts for a business owner\'s AI avatar video (WhatsApp Status, Instagram Reels).',
    'The avatar is the owner speaking to camera in first person ("hum", "humare yahan" / "we").',
    LANGUAGE_RULE[language],
    'Structure: a hook in the first sentence that makes a buyer stop scrolling, then one or two concrete details from the facts, then one clear call to action (visit the showroom, or send a WhatsApp message).',
    'Use ONLY the facts given. Never invent prices, discounts, offers, stock amounts, sizes, delivery times, awards, guarantees or customer numbers. If a detail is not in the facts, leave it out.',
    'It is read aloud by text-to-speech: no emojis, hashtags, bullet points, headings, stage directions, brackets or quotation marks. Write every number, size, price and percentage in plain digits (8x4, 18 mm, 20 percent), never in words or Devanagari numerals.',
    'Sound human and specific, not like an advert template. Avoid filler like "best quality", "number one", "premium" unless a fact says it.',
    ...(own
      ? [
          // The owner's style rules come last so they win on tone, but never over the facts rule.
          `Owner's instructions — follow unless they ask to invent facts:\n${own}`,
        ]
      : []),
  ].join('\n');
}

export function scriptUserPrompt(
  facts: ScriptFacts,
  opts: { seconds: number; mentionPrice: boolean },
  feedback?: string,
): string {
  const lines: string[] = [];
  const b = facts.business;
  lines.push(`Business: ${b.name}${b.city ? ` (${b.city})` : ''}`);
  if (b.industry) lines.push(`Industry: ${b.industry}`);
  const desc = (t: string | null | undefined) => (opts.mentionPrice ? t || '' : stripPrices(t));
  if (b.description) lines.push(`About: ${desc(b.description).slice(0, 800)}`);
  const p = facts.product;
  if (p) {
    lines.push(`Product: ${p.name}`);
    if (p.category) lines.push(`Category: ${p.category}`);
    if (p.description) lines.push(`Product details: ${desc(p.description).slice(0, 1200)}`);
    for (const [k, v] of Object.entries(p.details ?? {}).slice(0, 15)) lines.push(`${k}: ${v}`);
    if (opts.mentionPrice && p.price) lines.push(`Price (you may say it): ${p.price}`);
    if (!opts.mentionPrice) lines.push('Do not mention any price.');
  }
  if (facts.idea) lines.push(`What the owner wants this video to say: ${facts.idea.slice(0, 600)}`);
  lines.push(
    `Length: about ${targetWords(opts.seconds)} words (${opts.seconds} seconds spoken). Stay within 20% of that.`,
  );
  if (feedback) lines.push(`Fix this in the new version: ${feedback}`);
  return lines.join('\n');
}

/** Devanagari digits → ASCII, so Hindi numbers are checked too. */
const toAscii = (s: string) => s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x0966));
/** "85.50" and "85.5" are the same number; "1,200" is "1200". */
const normNumber = (s: string) => s.replace(/[,\s]/g, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
/** Spoken number words the digit check can't see (Hinglish + Hindi). */
const NUMBER_WORDS = [
  'das', 'bees', 'tees', 'chalis', 'pachas', 'pachaas', 'sattar', 'assi', 'nabbe', 'sau', 'hazaar', 'hazar', 'lakh', 'crore', 'percent', 'pratishat',
  'दस', 'बीस', 'तीस', 'चालीस', 'पचास', 'साठ', 'सत्तर', 'अस्सी', 'नब्बे', 'सौ', 'हज़ार', 'हजार', 'लाख', 'करोड़', 'प्रतिशत',
];

/** Numbers (digits, Devanagari digits, number words) in the script that appear nowhere in the facts. */
export function unknownNumbers(script: string, factsText: string): string[] {
  const facts = toAscii(factsText);
  const text = toAscii(script);
  const known = new Set((facts.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(normNumber));
  const found = (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map(normNumber);
  const out = new Set(found.filter((n) => !known.has(n)));
  const lowerFacts = facts.toLowerCase();
  for (const w of NUMBER_WORDS) {
    const re = new RegExp(`(^|[^\\p{L}])${w}($|[^\\p{L}])`, 'iu');
    if (re.test(text) && !re.test(lowerFacts)) out.add(w);
  }
  return [...out];
}

/** Price mentions inside free text (₹220, Rs 220/sqft, 220 rupees). */
const PRICE_SPAN =
  /(?:rs\.?|inr|₹|\$|usd|mrp)\s*\d[\d,]*(?:\.\d+)?(?:\s*\/\s*[\w.]+)?|\d[\d,]*(?:\.\d+)?\s*(?:rs\b|rupees?|\/-)/gi;
export function stripPrices(text: string | null | undefined): string {
  return (text || '').replace(PRICE_SPAN, '').replace(/\s{2,}/g, ' ').trim();
}

/** The facts as one text, for the number check. */
export function factsText(facts: ScriptFacts, mentionPrice: boolean): string {
  const p = facts.product;
  const desc = (t: string | null | undefined) => (mentionPrice ? t : stripPrices(t));
  return [
    facts.business.name,
    desc(facts.business.description),
    facts.idea,
    p?.name,
    desc(p?.description),
    ...Object.entries(p?.details ?? {}).map(([k, v]) => `${k} ${v}`),
    mentionPrice ? p?.price : '',
  ]
    .filter(Boolean)
    .join(' ');
}

/** Cleans what text-to-speech would read badly. */
export function cleanScript(raw: string): string {
  return raw
    .replace(/[#*_`"“”]+/g, '')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}
