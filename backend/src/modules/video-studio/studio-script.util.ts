/**
 * AI + Human Video Studio: script helpers (pure, no DB, no AI).
 * The script is what a real person reads to camera from a teleprompter, so every line is short,
 * the hook comes first and the call to action comes last. Plan: docs/video-studio/plan.md
 */
import { cleanSceneTool } from './studio-build.util.js';
import {
  PRODUCT_SCENES,
  STUDIO_MAX_TAKE_SECONDS,
  type StudioProductScene,
  type StudioAspect,
  type StudioBrollKind,
  type StudioBrollSlot,
  type StudioScript,
  type StudioScriptLine,
  type StudioScriptSource,
} from './studio.types.js';
import { textOf } from '../../shared/utils/text-of.util.js';
import { stripSpeechTags } from './tts/tts.util.js';
import { cleanFocus, cleanPoint, isAssetKeyLike, pointInFocus } from './assets/studio-assets.util.js';

function ownAssetFields(assetKey: string, rawFocus: unknown, rawPointer: unknown) {
  const focus = cleanFocus(rawFocus);
  const pointer = pointInFocus(cleanPoint(rawPointer), focus);
  return { assetKey, ...(focus ? { focus } : {}), ...(pointer ? { pointer } : {}) };
}

/** Natural speaking speed in front of a camera (words per second). */
export const STUDIO_WORDS_PER_SECOND = 2.6;
/** One teleprompter line: the eye should take it in at one glance. */
export const STUDIO_MAX_LINE_WORDS = 14;
export const STUDIO_MIN_TARGET_SECONDS = 15;
export const STUDIO_MAX_TARGET_SECONDS = 120;
export const STUDIO_DEFAULT_TARGET_SECONDS = 45;
export const STUDIO_MAX_SCRIPT_LINES = 60;
export const STUDIO_MAX_HASHTAGS = 8;
const MAX_LINE_CHARS = 220;
const MAX_TITLE_CHARS = 80;
const MAX_SLOT_DESCRIPTION_CHARS = 300;
/** A B-roll clip shorter than this share of a line is too quick to read. */
const MIN_SLOT_SPAN = 0.2;

const BROLL_KINDS: StudioBrollKind[] = [
  'product_photo',
  'product_video',
  'showcase',
  'ai_image',
  'ai_video',
  'stock',
  'none',
];
const PRODUCT_KINDS = new Set<StudioBrollKind>([
  'product_photo',
  'product_video',
  'showcase',
]);

// ---------------------------------------------------------------- facts + prompts

export interface StudioScriptProductFact {
  /** Short reference the AI cites ("P1"); mapped back to the product id. */
  ref: string;
  id: string;
  name: string;
  category?: string | null;
  description?: string | null;
  details?: Record<string, string>;
  photos: number;
  videos: number;
}

export interface StudioScriptFacts {
  business: {
    name: string;
    industry?: string | null;
    description?: string | null;
    audience?: string | null;
  };
  products: StudioScriptProductFact[];
  offer?: {
    title: string;
    details?: string | null;
    occasion?: string | null;
    endsOn?: string | null;
  } | null;
  /** A post idea from "what customers keep asking". */
  idea?: { title: string; example?: string | null; postIdea: string } | null;
  topic?: string | null;
  brief?: string | null;
  /** Free-text rules from the person or their morning brief plan (goals, style, do / don't). */
  instructions?: string | null;
  /** Other real facts about the business the script may use (already clipped). */
  otherFacts?: string[];
  brandHashtags?: string[];
  maxHashtags?: number;
  voiceNotes?: string | null;
  brandTone?: string | null;
  bannedPhrases?: string[];
  voiceExamples?: string[];
}

export interface StudioScriptPromptOptions {
  language: string;
  targetSeconds: number;
  aspect: StudioAspect;
  tone?: StudioScriptSource['tone'];
  /** How the video is made (presenter, voice, scenes); absent = a person on camera. */
  buildRules?: string[];
  /** Picked skills, reference styles and variety memory (studio-guidance.util.ts). */
  guidance?: string[];
}

const TONE_RULE: Record<NonNullable<StudioScriptSource['tone']>, string> = {
  friendly: 'Tone: friendly and warm, like talking to a regular customer.',
  expert:
    'Tone: a calm expert who knows the trade and explains one useful thing clearly.',
  energetic:
    'Tone: upbeat and quick, short punchy sentences, but never shouting.',
  calm: 'Tone: calm, slow and reassuring.',
};

/** 'en' / 'hi' / 'hinglish' (or a free-text language name) as a writing rule. */
export function studioLanguageRule(
  language: string | null | undefined,
): string {
  const s = (language || 'en').trim().toLowerCase();
  if (s === 'en' || s.startsWith('en-') || s === 'english') {
    return "Write in natural spoken English, simple and warm, the way a business owner really talks to a customer. Use contractions (we're, it's, you'll).";
  }
  if (s === 'hinglish' || s.includes('hinglish') || s === 'hi-latn') {
    return 'Write in everyday spoken Hinglish: Hindi in Latin letters with the English words people really use in the trade. Not textbook Hindi.';
  }
  if (s === 'hi' || s.startsWith('hi-') || s === 'hindi') {
    return 'Write in simple spoken Hindi in Devanagari script. Keep common trade words as people say them.';
  }
  return `Write in natural spoken ${language!.trim().slice(0, 40)}, the way a business owner really talks to a customer.`;
}

export function clampTargetSeconds(seconds: unknown): number {
  const n = Math.round(Number(seconds));
  if (!Number.isFinite(n) || n <= 0) return STUDIO_DEFAULT_TARGET_SECONDS;
  return Math.min(
    STUDIO_MAX_TARGET_SECONDS,
    Math.max(STUDIO_MIN_TARGET_SECONDS, n),
  );
}

export function studioTargetWords(seconds: number): number {
  return Math.round(clampTargetSeconds(seconds) * STUDIO_WORDS_PER_SECOND);
}

/** The end card button holds a few words. */
export const STUDIO_CTA_BUTTON_CHARS = 24;

const clip = (text: string | null | undefined, max: number): string =>
  (text || '').replace(/\s+/g, ' ').trim().slice(0, max);

export const STUDIO_SCRIPT_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Short working title for the video (max 60 characters)',
    },
    lines: {
      type: 'array',
      description:
        'The script in reading order, one short teleprompter line per item',
      items: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description: `Exactly the words the person says. At most ${STUDIO_MAX_LINE_WORDS} words.`,
          },
          role: {
            type: 'string',
            description: 'One of: hook, body, cta',
          },
          brollKind: {
            type: 'string',
            description:
              'What to show over this line. One of: none, product_photo, product_video, showcase, ai_image, ai_video, stock',
          },
          brollDescription: {
            type: 'string',
            description:
              'One sentence on what the picture or clip shows. Empty when brollKind is none.',
          },
          productRef: {
            type: 'string',
            description:
              'The product reference (P1, P2, ...) the B-roll shows. Empty when it shows no listed product.',
          },
        },
        required: [
          'text',
          'role',
          'brollKind',
          'brollDescription',
          'productRef',
        ],
      },
    },
    hashtags: {
      type: 'array',
      items: { type: 'string' },
      description: 'Hashtags for the post caption (never spoken)',
    },
    ctaButton: {
      type: 'string',
      description:
        'The end card button: 1 to 3 words (at most 24 characters) in the script language that match the call to action, e.g. "Try it free", "Message us", "Visit today".',
    },
  },
  required: ['title', 'lines', 'hashtags', 'ctaButton'],
};

export const STUDIO_LINE_SCHEMA = {
  type: 'object',
  properties: {
    text: {
      type: 'string',
      description: `The rewritten line: exactly the words the person says, at most ${STUDIO_MAX_LINE_WORDS} words`,
    },
  },
  required: ['text'],
};

export function studioScriptSystemPrompt(
  facts: StudioScriptFacts,
  opts: StudioScriptPromptOptions,
): string {
  const banned = (facts.bannedPhrases ?? [])
    .slice(0, 30)
    .map((p) => `"${clip(p, 60)}"`)
    .join(', ');
  const tone = opts.tone
    ? TONE_RULE[opts.tone]
    : facts.brandTone
      ? `Tone: ${clip(facts.brandTone, 200)}.`
      : '';
  return [
    `You write short scripts that a real person from ${facts.business.name} reads to camera from a teleprompter, for a social video (Reels, Shorts, WhatsApp Status).`,
    'The person speaks in first person ("we", "our"), looking at the viewer. It must sound like someone talking, not like an advert being read.',
    studioLanguageRule(opts.language),
    '',
    'Hard rules:',
    `- One teleprompter line per item. Each line is one breath: at most ${STUDIO_MAX_LINE_WORDS} words, a complete thought or a natural pause. Never break a line in the middle of a name or a number.`,
    '- The first line is the hook (role "hook"): it makes a buyer stop scrolling in two seconds. A concrete detail, a question the customer really asks, or a plain surprising statement. Never "Hello friends" or "Welcome to our channel".',
    '- The middle lines (role "body") give one idea each: two to four concrete details from the facts.',
    '- The last line is the call to action (role "cta"): one clear, low-pressure next step (send a WhatsApp message, visit, ask for the catalogue). Exactly one call to action, at the end. Also give ctaButton: the same call to action in 1 to 3 words for the end card button.',
    '- Use ONLY the facts given. Never invent prices, discounts, offers, stock, sizes, delivery times, awards, guarantees or customer numbers. If a detail is not in the facts, leave it out.',
    '- Keep product, place and brand names exactly as written in the facts.',
    '- Spoken words only: no emojis, hashtags, bullet points, headings, stage directions, brackets or quotation marks inside the lines. Write numbers in plain digits.',
    '- No filler like "best quality", "number one" or "premium" unless a fact says it.',
    banned ? `- Never use these phrases: ${banned}.` : '',
    '',
    'B-roll (pictures or clips shown over a line while the voice continues):',
    '- Keep the face on screen for the hook and for the call to action (brollKind "none").',
    '- Suggest B-roll on about one line in three, where seeing the thing helps more than seeing the face.',
    '- When products are listed, prefer them: "product_video" when the product has videos, "product_photo" when it has photos, "showcase" for a short animated product card. Give the productRef.',
    '- "ai_image" and "ai_video" are only suggestions for things no product photo can show (a finished room, a process, a mood). Never use them for a listed product that has its own photos. Use "ai_video" at most twice.',
    '- brollDescription says what is seen, in one plain sentence. It is never spoken.',
    '',
    'Hashtags are for the post caption, never spoken.',
    ...(opts.buildRules?.length
      ? [
          '',
          'How this video is made (these rules win over the camera and B-roll rules above):',
          ...opts.buildRules.map((r) => `- ${r}`),
        ]
      : []),
    ...(opts.guidance?.length
      ? [
          '',
          'Video skills and reference style picked for this video (follow them; facts above still win, and never invent numbers):',
          ...opts.guidance.map((r) => `- ${r}`),
        ]
      : []),
    tone,
    facts.voiceNotes
      ? `Owner's voice notes (follow unless they ask to invent facts): ${clip(facts.voiceNotes, 800)}`
      : '',
  ]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n')
    .trim();
}

export function studioScriptUserPrompt(
  facts: StudioScriptFacts,
  opts: StudioScriptPromptOptions,
  feedback?: string,
): string {
  const sections: string[] = [];
  const b = facts.business;
  sections.push(
    [
      'BUSINESS',
      `Name: ${b.name}`,
      b.industry ? `Industry: ${clip(b.industry, 120)}` : '',
      b.description ? `About: ${clip(b.description, 700)}` : '',
      b.audience ? `Customers: ${clip(b.audience, 300)}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );

  const about: string[] = [];
  if (facts.topic) about.push(`Topic: ${clip(facts.topic, 300)}`);
  if (facts.brief) {
    about.push(`What the person wants to say: ${clip(facts.brief, 800)}`);
  }
  if (facts.idea) {
    about.push(
      `Customers keep asking about: ${clip(facts.idea.title, 160)}`,
      facts.idea.example
        ? `A typical question: ${clip(facts.idea.example, 240)}`
        : '',
      `Video idea that answers it: ${clip(facts.idea.postIdea, 300)}`,
    );
  }
  if (about.filter(Boolean).length) {
    sections.push(['THIS VIDEO', ...about.filter(Boolean)].join('\n'));
  }

  if (facts.products.length) {
    sections.push(
      [
        'PRODUCTS (the video is about these)',
        ...facts.products.map((p) => {
          const details = Object.entries(p.details ?? {})
            .slice(0, 10)
            .map(([k, v]) => `${k}: ${v}`)
            .join('; ');
          return [
            `${p.ref}: ${p.name}${p.category ? ` (${p.category})` : ''}`,
            p.description ? `  About: ${clip(p.description, 600)}` : '',
            details ? `  Details: ${clip(details, 500)}` : '',
            `  Media: ${p.photos} photo(s), ${p.videos} video(s)`,
          ]
            .filter(Boolean)
            .join('\n');
        }),
      ].join('\n'),
    );
  }

  if (facts.offer) {
    const o = facts.offer;
    sections.push(
      [
        'OFFER (state it exactly as written, add nothing)',
        `Title: ${clip(o.title, 160)}`,
        o.details ? `Terms: ${clip(o.details, 500)}` : '',
        o.occasion ? `Occasion: ${clip(o.occasion, 80)}` : '',
        o.endsOn ? `Ends on: ${o.endsOn}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    );
  }

  const other = (facts.otherFacts ?? [])
    .map((f) => clip(f, 240))
    .filter(Boolean);
  if (other.length) {
    sections.push(
      [
        'OTHER FACTS (use only if they fit)',
        ...other.map((f) => `- ${f}`),
      ].join('\n'),
    );
  }

  const examples = (facts.voiceExamples ?? [])
    .map((e) => clip(e, 280))
    .filter(Boolean)
    .slice(0, 3);
  if (examples.length) {
    sections.push(
      [
        'HOW THIS BUSINESS WRITES (match the voice, do not copy the words)',
        ...examples.map((e) => `- ${e}`),
      ].join('\n'),
    );
  }

  const maxTags = Math.min(
    STUDIO_MAX_HASHTAGS,
    Math.max(0, Math.round(facts.maxHashtags ?? 5)),
  );
  const brandTags = normalizeHashtags(facts.brandHashtags ?? [], 10);
  const words = studioTargetWords(opts.targetSeconds);
  const seconds = clampTargetSeconds(opts.targetSeconds);
  sections.push(
    [
      'FORMAT',
      `Length: about ${words} words in total (${seconds} seconds spoken). Stay within 15% of that.`,
      `Lines: about ${Math.max(3, Math.round(words / 9))}, each at most ${STUDIO_MAX_LINE_WORDS} words.`,
      `Video shape: ${opts.aspect}${opts.aspect === '9:16' ? ' (vertical, phone)' : ''}.`,
      maxTags
        ? `Hashtags: at most ${maxTags}.${brandTags.length ? ` Prefer the brand hashtags: ${brandTags.join(' ')}` : ''}`
        : 'Hashtags: none.',
    ].join('\n'),
  );

  if (facts.instructions) {
    sections.push(
      [
        'INSTRUCTIONS FROM THE PERSON (follow them; the hard rules above still win, so never invent facts, prices or offers for them)',
        clip(facts.instructions, 2000),
      ].join('\n'),
    );
  }

  if (feedback) sections.push(`FIX THIS IN THE NEW VERSION\n${feedback}`);
  return sections.join('\n\n');
}

export function studioRewriteLinePrompt(
  script: StudioScript,
  line: StudioScriptLine,
  instruction: string,
): string {
  const role =
    line.role === 'hook'
      ? 'the hook (first line, must stop the scroll)'
      : line.role === 'cta'
        ? 'the call to action (last line, one clear next step)'
        : 'a body line';
  return [
    'Rewrite ONE line of this teleprompter script. The other lines stay as they are, so the new line must still fit between its neighbours.',
    `FULL SCRIPT\n${script.lines.map((l) => `${l.id === line.id ? '>>' : '  '} ${l.text}`).join('\n')}`,
    `LINE TO REWRITE (${role})\n${line.text}`,
    `WHAT TO CHANGE\n${clip(instruction, 500) || 'Make it sound more natural when spoken.'}`,
    `Return only the new line: spoken words, at most ${STUDIO_MAX_LINE_WORDS} words, no new facts, numbers or promises that are not already in the script.`,
  ].join('\n\n');
}

/** Everything the script may quote, as one text (for the invented-number check). */
export function studioFactsText(facts: StudioScriptFacts): string {
  return [
    facts.business.name,
    facts.business.industry,
    facts.business.description,
    facts.business.audience,
    facts.topic,
    facts.brief,
    facts.instructions,
    facts.idea?.title,
    facts.idea?.example,
    facts.idea?.postIdea,
    ...facts.products.flatMap((p) => [
      p.name,
      p.category,
      p.description,
      ...Object.entries(p.details ?? {}).map(([k, v]) => `${k} ${v}`),
    ]),
    facts.offer?.title,
    facts.offer?.details,
    facts.offer?.occasion,
    facts.offer?.endsOn,
    ...(facts.otherFacts ?? []),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Product metadata a buyer could care about. Never internal numbers (cost, margin, vendor),
 * never prices (the script states a price only when a live offer does), never system fields.
 */
export function studioProductDetails(
  metadata: Record<string, unknown> | null | undefined,
  max = 10,
): Record<string, string> {
  const hidden =
    /cost|purchase|margin|vendor|supplier|buying|landed|profit|price|rate|mrp|discount|offer/i;
  const system =
    /(^|_)(id|ids|uuid)$|^(id|created_at|updated_at|deleted_at)$|image|photo|video|url|link|^form_|status|^show_|embedding/i;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(metadata ?? {})) {
    if (Object.keys(out).length >= max) break;
    if (hidden.test(k) || system.test(k)) continue;
    if (
      (typeof v === 'string' && v.trim() && v.length <= 120) ||
      (typeof v === 'number' && Number.isFinite(v))
    ) {
      out[k.replace(/_/g, ' ')] = String(v).trim();
    }
  }
  return out;
}

/**
 * A post idea picked by id. Ideas have no ids of their own, so the id is the position
 * ("1", "idea-1", "topic-1": 1-based) or the idea's title.
 */
export function resolvePostIdea<T extends { title: string }>(
  topics: T[] | null | undefined,
  id: string | null | undefined,
): T | null {
  const list = topics ?? [];
  const raw = (id || '').trim();
  if (!raw || !list.length) return null;
  const byTitle = list.find(
    (t) => t.title.trim().toLowerCase() === raw.toLowerCase(),
  );
  if (byTitle) return byTitle;
  const m = /^(?:idea|topic)?[-_ ]?(\d{1,3})$/i.exec(raw);
  if (!m) return null;
  return list[Number(m[1]) - 1] ?? null;
}

// ---------------------------------------------------------------- text helpers

/** Spoken words only: no emoji, hashtags, markdown, stage directions or quotes. */
export function cleanSpokenLine(raw: unknown): string {
  return stripSpeechTags(textOf(raw))
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/[*_`"“”#]+/g, '')
    .replace(/\p{Extended_Pictographic}|️|‍/gu, '')
    .replace(/^\s*(?:[-•–]\s+|\d{1,2}[.)]\s+)/, '')
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .trim()
    .slice(0, MAX_LINE_CHARS)
    .trim();
}

export function countWords(text: string): number {
  const t = text.trim();
  return t ? t.split(/\s+/).length : 0;
}

/** Seconds to say a line at a natural pace (one decimal, never under 0.8 s). */
export function estimateLineSeconds(text: string): number {
  const words = countWords(text);
  if (!words) return 0;
  return Math.max(0.8, Math.round((words / STUDIO_WORDS_PER_SECOND) * 10) / 10);
}

/**
 * Split a line that is too long for one teleprompter glance. Breaks at sentence ends first, then
 * at commas, then evenly by words, so no part is over `maxWords`.
 */
export function splitTeleprompterLine(
  text: string,
  maxWords = STUDIO_MAX_LINE_WORDS,
): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (countWords(clean) <= maxWords) return [clean];

  const bySentence = clean.split(/(?<=[.!?।])\s+/).filter(Boolean);
  if (bySentence.length > 1) {
    return packParts(bySentence, maxWords).flatMap((p) =>
      splitTeleprompterLine(p, maxWords),
    );
  }
  const byClause = clean.split(/(?<=[,;:])\s+|\s+(?=[–—-]\s)/).filter(Boolean);
  if (byClause.length > 1) {
    return packParts(byClause, maxWords).flatMap((p) =>
      countWords(p) > maxWords ? splitEvenly(p, maxWords) : [p],
    );
  }
  return splitEvenly(clean, maxWords);
}

/** Join neighbouring pieces while they still fit in one line. */
function packParts(parts: string[], maxWords: number): string[] {
  const out: string[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last && countWords(last) + countWords(part) <= maxWords) {
      out[out.length - 1] = `${last} ${part}`;
    } else {
      out.push(part);
    }
  }
  return out;
}

function splitEvenly(text: string, maxWords: number): string[] {
  const words = text.split(/\s+/);
  const parts = Math.ceil(words.length / maxWords);
  const size = Math.ceil(words.length / parts);
  const out: string[] = [];
  for (let i = 0; i < words.length; i += size) {
    out.push(words.slice(i, i + size).join(' '));
  }
  return out;
}

/** One rewritten line must stay one line: cut at the last clause that fits. */
export function fitOneLine(
  text: string,
  maxWords = STUDIO_MAX_LINE_WORDS,
): string {
  const clean = cleanSpokenLine(text);
  if (countWords(clean) <= maxWords) return clean;
  return splitTeleprompterLine(clean, maxWords)[0] ?? '';
}

/** '#Tag' form, no spaces or punctuation, no duplicates (case-insensitive). */
export function normalizeHashtags(
  raw: unknown,
  max = STUDIO_MAX_HASHTAGS,
): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\s,]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const tag = String(item ?? '')
      .replace(/[^\p{L}\p{N}_]+/gu, '')
      .slice(0, 40);
    if (!tag || /^\d+$/.test(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`#${tag}`);
    if (out.length >= max) break;
  }
  return out;
}

// ---------------------------------------------------------------- normalise + validate

export interface NormalizeScriptOptions {
  language?: string;
  /** Product ids the script may point B-roll at (the project's source products). */
  productIds?: string[];
  /** AI product references ("P1") → product id. */
  productRefs?: Record<string, string>;
  /** Slot kinds allowed for this org (settings); others become 'none' and are dropped. */
  allowedKinds?: StudioBrollKind[];
  maxHashtags?: number;
  fallbackTitle?: string;
}

const pct = (v: unknown, fallback: number): number => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(1, Math.max(0, Math.round(n * 100) / 100));
};

const LINE_ID = /^l[1-9]\d{0,3}$/;
const SLOT_ID = /^s[1-9]\d{0,3}$/;

/** Next free "l1", "l2"… / "s1", "s2"… id. */
function idMaker(prefix: 'l' | 's', taken: Set<string>): () => string {
  let n = 0;
  return () => {
    do n += 1;
    while (taken.has(`${prefix}${n}`));
    const id = `${prefix}${n}`;
    taken.add(id);
    return id;
  };
}

interface RawSlot {
  id?: unknown;
  lineId?: unknown;
  kind?: unknown;
  description?: unknown;
  productId?: unknown;
  productRef?: unknown;
  startPct?: unknown;
  endPct?: unknown;
  tool?: unknown;
  productScene?: unknown;
  assetKey?: unknown;
  focus?: unknown;
  pointer?: unknown;
}

/**
 * Any script-shaped input (the AI's answer, or a script the person edited) as a clean
 * StudioScript:
 * - lines are spoken text only, at most 14 words (longer ones are split), empty ones dropped;
 * - ids are stable: a valid unique "l3" / "s2" is kept, everything else gets the next free id;
 * - the first line is the hook and the last is the call to action;
 * - estSeconds at ~2.6 words a second;
 * - B-roll slots point at a real line, at most one per line, product ids only from the project.
 */
export function normalizeScript(
  raw: unknown,
  opts: NormalizeScriptOptions = {},
): StudioScript {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const rawLines = Array.isArray(input.lines) ? input.lines : [];

  // Ids that are already valid and unique are kept, so an edit never renumbers the other lines.
  const takenLineIds = new Set<string>();
  const keptIds: Array<string | null> = rawLines.map((l) => {
    const id = typeof l === 'object' && l ? (l as { id?: unknown }).id : null;
    if (typeof id === 'string' && LINE_ID.test(id) && !takenLineIds.has(id)) {
      takenLineIds.add(id);
      return id;
    }
    return null;
  });
  const nextLineId = idMaker('l', takenLineIds);

  const lines: StudioScriptLine[] = [];
  /** Slots written inline on a line by the AI (brollKind / brollDescription / productRef). */
  const inlineSlots: RawSlot[] = [];
  /** Original line id (or index key) → the id it ended up with. */
  const lineIdMap = new Map<string, string>();

  rawLines.forEach((item, index) => {
    if (lines.length >= STUDIO_MAX_SCRIPT_LINES) return;
    const obj = (
      typeof item === 'string' ? { text: item } : (item ?? {})
    ) as Record<string, unknown>;
    const parts = splitTeleprompterLine(cleanSpokenLine(obj.text));
    if (!parts.length) return;
    const role =
      obj.role === 'hook' || obj.role === 'cta' || obj.role === 'body'
        ? obj.role
        : 'body';
    let firstId: string | null = null;
    for (const part of parts) {
      if (lines.length >= STUDIO_MAX_SCRIPT_LINES) break;
      const id: string =
        firstId === null ? (keptIds[index] ?? nextLineId()) : nextLineId();
      firstId ??= id;
      lines.push({
        id,
        text: part,
        role,
        estSeconds: estimateLineSeconds(part),
      });
    }
    if (!firstId) return;
    if (typeof obj.id === 'string' && !lineIdMap.has(obj.id)) {
      lineIdMap.set(obj.id, firstId);
    }
    const kind = obj.brollKind ?? (obj.broll as RawSlot | undefined)?.kind;
    if (kind && kind !== 'none') {
      const nested = (obj.broll ?? {}) as RawSlot;
      inlineSlots.push({
        lineId: firstId,
        kind,
        description: obj.brollDescription ?? nested.description,
        productRef: obj.productRef ?? nested.productRef,
        productId: nested.productId,
      });
    }
  });

  // Hook first, call to action last; a stray "hook" or "cta" in the middle is a body line.
  lines.forEach((line, i) => {
    const last = lines.length - 1;
    if (i === 0) line.role = 'hook';
    else if (i === last) line.role = 'cta';
    else if (line.role === 'hook' && lines[i - 1].role !== 'hook')
      line.role = 'body';
  });
  for (let i = lines.length - 2; i > 0; i -= 1) {
    if (lines[i].role === 'cta' && lines[i + 1].role !== 'cta') {
      lines[i].role = 'body';
    }
  }

  const lineIds = new Set(lines.map((l) => l.id));
  const allowedProducts = new Set(opts.productIds ?? []);
  const refs = opts.productRefs ?? {};
  const allowedKinds = new Set<StudioBrollKind>(
    opts.allowedKinds ?? BROLL_KINDS,
  );
  const rawSlots: RawSlot[] = [
    ...(Array.isArray(input.brollSlots) ? (input.brollSlots as RawSlot[]) : []),
    ...inlineSlots,
  ];
  const takenSlotIds = new Set<string>();
  for (const s of rawSlots) {
    if (typeof s?.id === 'string' && SLOT_ID.test(s.id)) takenSlotIds.add(s.id);
  }
  const usedSlotIds = new Set<string>();
  const nextSlotId = idMaker('s', takenSlotIds);
  const slotLines = new Set<string>();
  const brollSlots: StudioBrollSlot[] = [];

  for (const s of rawSlots) {
    if (!s || typeof s !== 'object') continue;
    const wantedLine = typeof s.lineId === 'string' ? s.lineId : '';
    const lineId = lineIds.has(wantedLine)
      ? wantedLine
      : (lineIdMap.get(wantedLine) ?? '');
    if (!lineId || slotLines.has(lineId)) continue;

    let kind = BROLL_KINDS.includes(s.kind as StudioBrollKind)
      ? (s.kind as StudioBrollKind)
      : 'none';
    const refId =
      typeof s.productRef === 'string'
        ? refs[s.productRef.trim().toUpperCase()]
        : undefined;
    const givenId = typeof s.productId === 'string' ? s.productId : refId;
    let productId: string | null =
      givenId && allowedProducts.has(givenId) ? givenId : null;
    // The person's own picture / clip: shown as it is, no product needed.
    const assetKey = isAssetKeyLike(s.assetKey) ? s.assetKey : null;
    if (assetKey) kind = kind === 'product_video' ? 'product_video' : 'product_photo';
    if (PRODUCT_KINDS.has(kind) && !assetKey) {
      // A product slot needs a product: the only one when there is one, else an AI picture idea.
      if (!productId && allowedProducts.size === 1) {
        productId = [...allowedProducts][0];
      }
      if (!productId) kind = 'ai_image';
    }
    if (kind === 'none' || !allowedKinds.has(kind)) continue;

    const description = textOf(s.description)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_SLOT_DESCRIPTION_CHARS);
    // An AI clip needs something to draw; a product slot is clear without words.
    if (!description && !productId && !assetKey) continue;

    let startPct = pct(s.startPct, 0);
    let endPct = pct(s.endPct, 1);
    if (endPct - startPct < MIN_SLOT_SPAN) {
      endPct = Math.min(1, startPct + MIN_SLOT_SPAN);
      startPct = Math.max(0, endPct - MIN_SLOT_SPAN);
    }

    let id: string;
    if (
      typeof s.id === 'string' &&
      SLOT_ID.test(s.id) &&
      !usedSlotIds.has(s.id)
    ) {
      id = s.id;
    } else {
      id = nextSlotId();
    }
    usedSlotIds.add(id);
    slotLines.add(lineId);
    const tool = cleanSceneTool(s.tool);
    const productScene = PRODUCT_SCENES.includes(s.productScene as StudioProductScene)
      ? (s.productScene as StudioProductScene)
      : null;
    brollSlots.push({
      id,
      lineId,
      kind,
      description,
      productId,
      startPct,
      endPct,
      ...(tool && tool !== 'auto' ? { tool } : {}),
      ...(productScene && productId ? { productScene } : {}),
      ...(assetKey ? ownAssetFields(assetKey, s.focus, s.pointer) : {}),
    });
  }
  // Reading order, whatever order the slots came in.
  const order = new Map(lines.map((l, i) => [l.id, i]));
  brollSlots.sort((a, b) => order.get(a.lineId)! - order.get(b.lineId)!);

  const joinRole = (role: 'hook' | 'cta') =>
    lines
      .filter((l) => l.role === role)
      .map((l) => l.text)
      .join(' ');
  const hook = joinRole('hook');
  const title =
    cleanSpokenLine(input.title).slice(0, MAX_TITLE_CHARS).trim() ||
    (opts.fallbackTitle || '').trim().slice(0, MAX_TITLE_CHARS) ||
    hook.slice(0, MAX_TITLE_CHARS) ||
    'Untitled video';
  const language =
    (opts.language || '').trim() ||
    (typeof input.language === 'string' ? input.language.trim() : '') ||
    'en';

  const script: StudioScript = {
    title,
    hook,
    lines,
    brollSlots,
    cta: joinRole('cta'),
    ...(clip(typeof input.ctaButton === 'string' ? input.ctaButton : '', STUDIO_CTA_BUTTON_CHARS)
      ? { ctaButton: clip(input.ctaButton as string, STUDIO_CTA_BUTTON_CHARS) }
      : {}),
    hashtags: normalizeHashtags(
      input.hashtags,
      Math.min(
        STUDIO_MAX_HASHTAGS,
        Math.max(0, opts.maxHashtags ?? STUDIO_MAX_HASHTAGS),
      ),
    ),
    language: language.slice(0, 20),
    estSeconds:
      Math.round(lines.reduce((sum, l) => sum + l.estSeconds, 0) * 10) / 10,
  };
  if (input.editedByUser === true) script.editedByUser = true;
  return script;
}

/** Problems that stop a script from being approved for recording. Empty = fine. */
export function validateScript(
  script: StudioScript | null | undefined,
): string[] {
  const issues: string[] = [];
  if (!script || !Array.isArray(script.lines) || !script.lines.length) {
    return ['The script has no lines yet.'];
  }
  const ids = new Set<string>();
  script.lines.forEach((line, i) => {
    const n = i + 1;
    if (!line.id || ids.has(line.id))
      issues.push(`Line ${n} has no unique id.`);
    ids.add(line.id);
    const words = countWords(line.text || '');
    if (!words) issues.push(`Line ${n} is empty.`);
    else if (words > STUDIO_MAX_LINE_WORDS) {
      issues.push(
        `Line ${n} has ${words} words. Keep each line to ${STUDIO_MAX_LINE_WORDS} words or fewer so it is easy to read on the teleprompter.`,
      );
    }
  });
  if (script.lines.length < 2) {
    issues.push('The script needs at least a hook and a call to action.');
  }
  if (script.lines.length > STUDIO_MAX_SCRIPT_LINES) {
    issues.push(`The script has more than ${STUDIO_MAX_SCRIPT_LINES} lines.`);
  }
  const seconds = script.lines.reduce(
    (sum, l) => sum + estimateLineSeconds(l.text || ''),
    0,
  );
  if (seconds > STUDIO_MAX_TAKE_SECONDS) {
    issues.push(
      `The script takes about ${Math.round(seconds)} seconds to say. One take can be up to ${STUDIO_MAX_TAKE_SECONDS} seconds.`,
    );
  }
  const slotIds = new Set<string>();
  const slotLines = new Set<string>();
  for (const slot of script.brollSlots ?? []) {
    if (!slot.id || slotIds.has(slot.id)) {
      issues.push('A B-roll slot has no unique id.');
    }
    slotIds.add(slot.id);
    if (!ids.has(slot.lineId)) {
      issues.push(
        `B-roll slot ${slot.id} points at a line that is not in the script.`,
      );
    } else if (slotLines.has(slot.lineId)) {
      issues.push(`Line ${slot.lineId} has more than one B-roll slot.`);
    }
    slotLines.add(slot.lineId);
  }
  return issues;
}

/** The script as plain lines for the recorder's teleprompter (web and phone). */
export function scriptToTeleprompterLines(
  script: StudioScript | null | undefined,
): string[] {
  return (script?.lines ?? [])
    .map((l) => (l.text || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

/** How far the script is from the asked length; null when it is close enough (within 30%). */
export function lengthFeedback(
  script: StudioScript,
  targetSeconds: number,
): string | null {
  const target = studioTargetWords(targetSeconds);
  const words = script.lines.reduce((sum, l) => sum + countWords(l.text), 0);
  if (words > target * 1.15) {
    return `The script has ${words} words. Cut it to about ${target} words.`;
  }
  if (words < target * 0.7) {
    return `The script has only ${words} words. Write about ${target} words, with one more concrete detail from the facts.`;
  }
  return null;
}

// ---------------------------------------------------------------- dry run

export interface DryRunScriptOptions {
  language?: string;
  targetSeconds?: number;
  businessName?: string | null;
  /** Names of the source products, in the order of source.productIds. */
  productNames?: string[];
  offerTitle?: string | null;
  ideaTitle?: string | null;
}

/**
 * A fixed, believable script made without any AI call (VIDEO_STUDIO_AI_DRY_RUN=true: tests and
 * local runs). The same input always gives the same script.
 */
export function dryRunScript(
  source: StudioScriptSource | null | undefined,
  opts: DryRunScriptOptions = {},
): StudioScript {
  const src = source ?? {};
  const productIds = (src.productIds ?? []).filter(Boolean);
  const names = opts.productNames ?? [];
  const product = names[0] || (productIds.length ? 'this product' : '');
  const subject =
    product ||
    clip(src.topic, 60) ||
    clip(opts.offerTitle, 60) ||
    clip(opts.ideaTitle, 60) ||
    clip(src.brief, 60) ||
    'what we do';
  const business = clip(opts.businessName, 60);
  const targetSeconds = clampTargetSeconds(
    opts.targetSeconds ?? src.targetSeconds,
  );
  const firstProduct = productIds[0] ?? null;
  const secondProduct = productIds[1] ?? firstProduct;

  type Draft = {
    text: string;
    role: 'hook' | 'body' | 'cta';
    brollKind?: StudioBrollKind;
    brollDescription?: string;
    productId?: string | null;
  };
  const hook: Draft = {
    role: 'hook',
    text: `Here is one thing most people miss about ${subject}.`,
  };
  const cta: Draft = {
    role: 'cta',
    text: 'Send us a message today and we will share the details.',
  };
  const body: Draft[] = [
    {
      role: 'body',
      text: business
        ? `We are ${business}, and we work with this every day.`
        : 'We work with this every day, so we know it well.',
    },
    {
      role: 'body',
      text: `Take a close look at ${subject}.`,
      brollKind: firstProduct ? 'product_photo' : 'ai_image',
      brollDescription: `A clear close-up of ${subject}`,
      productId: firstProduct,
    },
    {
      role: 'body',
      text: 'The finish and the detail are what people notice first.',
    },
    {
      role: 'body',
      text: 'This is how it looks once it is in place.',
      brollKind: firstProduct ? 'showcase' : 'ai_image',
      brollDescription: `${subject} shown in a finished space`,
      productId: secondProduct,
    },
    {
      role: 'body',
      text: 'We check every piece ourselves before it leaves us.',
    },
    {
      role: 'body',
      text: 'Ask us anything, we answer every question honestly.',
    },
    {
      role: 'body',
      text: 'You can see more options with us, in every size.',
      brollKind: firstProduct ? 'product_photo' : 'ai_image',
      brollDescription: `More options next to ${subject}`,
      productId: secondProduct,
    },
    { role: 'body', text: 'Take your time and compare, there is no hurry.' },
    {
      role: 'body',
      text: 'Our team will guide you from the first message to delivery.',
    },
    { role: 'body', text: 'Good work speaks for itself, so come and see it.' },
  ];
  if (src.offerId) {
    body.splice(2, 0, {
      role: 'body',
      text: `Right now we have an offer running: ${clip(opts.offerTitle, 60) || 'ask us for the terms'}.`,
    });
  }

  // As many body lines as the asked length holds (the list repeats for long videos).
  const fixed = estimateLineSeconds(hook.text) + estimateLineSeconds(cta.text);
  const picked: Draft[] = [];
  let seconds = fixed;
  for (
    let i = 0;
    i < 200 && picked.length < STUDIO_MAX_SCRIPT_LINES - 2;
    i += 1
  ) {
    const next = body[i % body.length];
    const cost = estimateLineSeconds(next.text);
    if (picked.length >= 1 && seconds + cost > targetSeconds) break;
    // Only the first pass carries B-roll, so slots never pile up in a long dry run.
    picked.push(i < body.length ? next : { role: 'body', text: next.text });
    seconds += cost;
  }

  const title = `${subject.charAt(0).toUpperCase()}${subject.slice(1)}`;
  return normalizeScript(
    {
      title: `${title} - dry run`,
      lines: [hook, ...picked, cta].map((d) => ({
        text: d.text,
        role: d.role,
        broll: d.brollKind
          ? {
              kind: d.brollKind,
              description: d.brollDescription,
              productId: d.productId ?? undefined,
            }
          : undefined,
      })),
      hashtags: [
        subject.split(/\s+/).slice(0, 2).join(''),
        'BehindTheScenes',
        'MadeForYou',
      ],
    },
    { language: opts.language || 'en', productIds },
  );
}

/** Dry-run version of "rewrite this line": the same line, visibly changed, never an AI call. */
export function dryRunRewriteLine(
  line: StudioScriptLine,
  instruction: string,
): StudioScriptLine {
  const base = line.text.replace(/\s+/g, ' ').trim();
  const short = /short|brief|tight|crisp|cut/i.test(instruction || '');
  const words = base.split(/\s+/);
  const text = short
    ? `${words
        .slice(0, Math.max(3, Math.ceil(words.length * 0.6)))
        .join(' ')
        .replace(/[,;:.!?]+$/, '')}.`
    : fitOneLine(`Honestly, ${base.charAt(0).toLowerCase()}${base.slice(1)}`);
  return { ...line, text, estSeconds: estimateLineSeconds(text) };
}
