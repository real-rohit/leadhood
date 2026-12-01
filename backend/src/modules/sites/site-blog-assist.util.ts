import { lintCaption } from '../social/content/content-rules.util.js';
import { BLOG_LANGUAGES, type BlogLanguage } from './site-blog-ai.util.js';

/**
 * G10.4: the AI writing assistant inside the blog editor. Each action is small and its result is
 * checked before the owner sees it: numbers that are not in the owner's text or the CRM facts,
 * and stock phrases, are listed so the owner can check them before inserting.
 */

/** Work on the selected text. */
export const SELECTION_ACTIONS = [
  'simpler',
  'shorter',
  'longer',
  'friendlier',
  'grammar',
  'translate_english',
  'translate_hindi',
  'translate_hinglish',
  'list',
  'continue',
  // G11.2: the owner's own instruction for the selected text.
  'custom',
] as const;

/** Work on the whole post. */
export const POST_ACTIONS = [
  'outline',
  'intro',
  'conclusion',
  'faq',
  'tldr',
  'keyphrases',
  'seo_titles',
  'meta_descriptions',
] as const;

export type SelectionAction = (typeof SELECTION_ACTIONS)[number];
export type PostAction = (typeof POST_ACTIONS)[number];
export type AssistAction = SelectionAction | PostAction;
export const ASSIST_ACTIONS: readonly AssistAction[] = [
  ...SELECTION_ACTIONS,
  ...POST_ACTIONS,
];

/** Assistant actions a business can use per calendar month. */
export const ASSIST_PER_MONTH = 200;
export const MAX_SELECTION = 4000;
export const MAX_BODY = 12000;

export const isSelectionAction = (a: string): a is SelectionAction =>
  (SELECTION_ACTIONS as readonly string[]).includes(a);

/** What each action returns: text paragraphs, list items, question/answers, or options. */
export type AssistShape = 'paragraphs' | 'items' | 'faq' | 'options';
export const SHAPE: Record<AssistAction, AssistShape> = {
  simpler: 'paragraphs',
  shorter: 'paragraphs',
  longer: 'paragraphs',
  friendlier: 'paragraphs',
  grammar: 'paragraphs',
  translate_english: 'paragraphs',
  translate_hindi: 'paragraphs',
  translate_hinglish: 'paragraphs',
  list: 'items',
  continue: 'paragraphs',
  custom: 'paragraphs',
  outline: 'items',
  intro: 'paragraphs',
  conclusion: 'paragraphs',
  faq: 'faq',
  tldr: 'items',
  keyphrases: 'options',
  seo_titles: 'options',
  meta_descriptions: 'options',
};

const TASK: Record<AssistAction, string> = {
  simpler:
    'Rewrite the text in simpler words and shorter sentences. Keep every fact and number.',
  shorter:
    'Rewrite the text about half as long. Keep the key facts and numbers.',
  longer:
    'Expand the text with useful detail and explanation (general knowledge of the trade only; no new prices, sizes or claims about this business).',
  friendlier:
    'Rewrite the text in a warmer, friendlier tone, as the owner talking to a customer. Keep every fact and number.',
  grammar: 'Fix spelling, grammar and punctuation only. Change nothing else.',
  translate_english: 'Translate the text into simple Indian English.',
  translate_hindi:
    'Translate the text into Hindi (Devanagari script). Product names and units may stay in English.',
  translate_hinglish:
    'Translate the text into Hinglish: Hindi in Latin letters mixed with everyday English words, the way customers type on WhatsApp.',
  list: 'Turn the text into a short bullet list (3 to 8 items).',
  continue:
    'Write the next 1 or 2 paragraphs that follow naturally from the text.',
  custom:
    "Rewrite the text following the owner's instruction below. Keep every fact and number unless the instruction says otherwise.",
  outline:
    'Suggest 4 to 6 H2 section headings for this post, in order, that answer the reader fully. No "Introduction" or "Conclusion".',
  intro:
    'Write an opening paragraph (2 to 4 sentences) that answers the main question at once and tells the reader what the post covers. Use the focus keyphrase naturally.',
  conclusion:
    'Write a short closing paragraph (2 to 4 sentences) that sums up the advice and invites the reader to ask on WhatsApp.',
  faq: 'Write 3 to 5 questions buyers ask about this topic, with short answers. Answers may use only facts from the post or the FACTS list; when the answer needs a price, size or time you do not have, say what to ask the business instead.',
  tldr: 'Write a TL;DR: 3 to 5 short bullets with the main points of the post.',
  keyphrases:
    'Suggest 5 focus keyphrases (2 to 4 words each) that buyers in India would type into Google to find this post. Most specific first.',
  seo_titles:
    'Write 3 different SEO titles for this post, each under 60 characters, with the focus keyphrase near the start. No site name.',
  meta_descriptions:
    'Write 3 different meta descriptions for this post, each 120 to 155 characters, with the focus keyphrase, saying what the reader gets.',
};

export function assistSchema(action: AssistAction) {
  const shape = SHAPE[action];
  const list = { type: 'array', items: { type: 'string' } };
  if (shape === 'faq') {
    return {
      type: 'object',
      properties: {
        faq: {
          type: 'array',
          items: {
            type: 'object',
            properties: { q: { type: 'string' }, a: { type: 'string' } },
            required: ['q', 'a'],
          },
        },
      },
      required: ['faq'],
    };
  }
  return { type: 'object', properties: { [shape]: list }, required: [shape] };
}

export interface AssistInput {
  action: AssistAction;
  /** The selected text (selection actions). */
  text?: string;
  title?: string;
  /** The post's text (plain), for post actions and context. */
  body?: string;
  focusKeyphrase?: string;
  language?: string;
  /** G11.2: the owner's own instruction (action 'custom'). */
  instruction?: string;
}

export function languageOf(value: unknown): BlogLanguage {
  return BLOG_LANGUAGES.includes(value as BlogLanguage)
    ? (value as BlogLanguage)
    : 'English';
}

export function assistPrompt(
  input: AssistInput,
  ctx: {
    business: string;
    industry: string | null;
    facts: { id: string; label: string; text: string }[];
  },
): string {
  const language = languageOf(input.language);
  const translating = input.action.startsWith('translate_');
  return [
    `Business: ${ctx.business}${ctx.industry ? ` (${ctx.industry})` : ''}.`,
    input.title ? `Post title: ${input.title}` : '',
    input.focusKeyphrase ? `Focus keyphrase: ${input.focusKeyphrase}` : '',
    '',
    `Task: ${TASK[input.action]}`,
    input.action === 'custom' && input.instruction
      ? `Owner's instruction: ${input.instruction.replace(/\s+/g, ' ').slice(0, 300)}`
      : '',
    translating
      ? ''
      : `Write in ${language === 'English' ? 'simple Indian English' : language} unless the text is in another language; then keep its language.`,
    'Rules: no stock phrases ("look no further", "one-stop shop", "top-notch", "unparalleled", "in today\'s world"); no hype; never invent prices, sizes, stock, delivery times, guarantees, certifications or customer names.',
    '',
    input.text ? `TEXT:\n${input.text}` : '',
    !input.text && input.body ? `POST:\n${input.body}` : '',
    input.text && input.body && !isSelectionAction(input.action)
      ? `POST:\n${input.body}`
      : '',
    ctx.facts.length
      ? `\nFACTS\n${ctx.facts.map((f) => `- ${f.label}: ${f.text}`).join('\n')}`
      : '',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

const numbersIn = (text: string) =>
  (text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, ''));
const PLAIN_NUMBER = /^[1-9]$/;

/** Numbers in the AI's text that appear in none of the sources (small counts don't count). */
export function newNumbers(output: string, sources: string[]): string[] {
  const known = new Set(sources.flatMap(numbersIn));
  return [
    ...new Set(
      numbersIn(output).filter((n) => !PLAIN_NUMBER.test(n) && !known.has(n)),
    ),
  ];
}

const clean = (v: unknown, max: number) =>
  (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
    .replace(/\s+/g, ' ')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim()
    .slice(0, max);

export interface AssistResult {
  action: AssistAction;
  shape: AssistShape;
  paragraphs?: string[];
  items?: string[];
  faq?: { q: string; a: string }[];
  options?: string[];
  /** Numbers to check: not in the owner's text or the CRM facts. */
  checkNumbers: string[];
  /** Stock phrases the AI used anyway. */
  stockPhrases: string[];
}

/** The AI's answer, trimmed to the shape, with numbers and stock phrases to check. */
export function shapeResult(
  action: AssistAction,
  raw: Record<string, unknown> | null,
  sources: string[],
  bannedPhrases: string[],
): AssistResult {
  const shape = SHAPE[action];
  const out: AssistResult = {
    action,
    shape,
    checkNumbers: [],
    stockPhrases: [],
  };
  const list = (v: unknown, max: number, limit: number) =>
    (Array.isArray(v) ? v : [])
      .map((x) => clean(x, max))
      .filter(Boolean)
      .slice(0, limit);
  if (shape === 'paragraphs') out.paragraphs = list(raw?.paragraphs, 2000, 8);
  if (shape === 'items') out.items = list(raw?.items, 300, 10);
  if (shape === 'options') {
    const max =
      action === 'meta_descriptions' ? 170 : action === 'seo_titles' ? 70 : 60;
    out.options = [...new Set(list(raw?.options, max, 6))];
  }
  if (shape === 'faq') {
    out.faq = (Array.isArray(raw?.faq) ? raw.faq : [])
      .map((f: { q?: unknown; a?: unknown }) => ({
        q: clean(f?.q, 200),
        a: clean(f?.a, 800),
      }))
      .filter((f) => f.q && f.a)
      .slice(0, 6);
  }
  const text = [
    ...(out.paragraphs ?? []),
    ...(out.items ?? []),
    ...(out.options ?? []),
    ...(out.faq ?? []).flatMap((f) => [f.q, f.a]),
  ].join('\n');
  if (!text.trim()) throw new Error('empty');
  out.checkNumbers = newNumbers(text, sources);
  out.stockPhrases = lintCaption(text, { bannedPhrases }).phraseHits;
  return out;
}
