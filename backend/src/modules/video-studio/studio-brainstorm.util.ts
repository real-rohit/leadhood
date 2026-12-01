/**
 * AI + Human Video Studio: "Brainstorm with AI" helpers (pure, no DB, no AI).
 * The person chats about what video to make; the AI answers and keeps a short list of video
 * ideas, each ready to become a project (brief, title, products, length, mode).
 * Spec: docs/video-studio/scripts-wave.md §2
 */
import {
  stripPrices,
  unknownNumbers,
} from '../heygen-videos/heygen-script.util.js';
import {} from './studio.types.js';
import {
  STUDIO_DEFAULT_TARGET_SECONDS,
  clampTargetSeconds,
  studioLanguageRule,
  type StudioScriptProductFact,
} from './studio-script.util.js';

export const STUDIO_BRAINSTORM_MAX_MESSAGES = 20;
export const STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS = 2000;
export const STUDIO_BRAINSTORM_MAX_IDEAS = 4;
export const STUDIO_BRAINSTORM_MAX_PRODUCTS = 5;
/** Other products of the catalogue the AI may suggest (names only). */
export const STUDIO_BRAINSTORM_MAX_CATALOGUE = 25;
const MAX_REPLY_CHARS = 1500;
const MAX_TITLE_CHARS = 80;
const MAX_HOOK_CHARS = 200;
const MAX_ANGLE_CHARS = 300;
const MAX_OUTLINE_ITEMS = 6;
const MAX_OUTLINE_CHARS = 160;
const MAX_BRIEF_CHARS = 800;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LANGUAGE = /^[A-Za-z]{2,10}([-_][A-Za-z]{2,4})?$/;

export interface StudioBrainstormMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface StudioBrainstormIdea {
  id: string;
  title: string;
  hook: string;
  angle: string;
  outline: string[];
  /** What the video should say; becomes the project's source.brief. */
  brief: string;
  productIds: string[];
  targetSeconds: number;
  mode: StudioBrainstormMode;
}

export interface StudioBrainstormInput {
  messages?: unknown;
  productIds?: unknown;
  offerId?: unknown;
  mode?: unknown;
  targetSeconds?: unknown;
  language?: unknown;
  /** Video skills / reference videos to fit the ideas to (read by the service). */
  skillIds?: unknown;
  referenceIds?: unknown;
}

export interface StudioBrainstormCleanInput {
  messages: StudioBrainstormMessage[];
  productIds: string[];
  offerId: string | null;
  /** Set when the person picked one; otherwise the AI suggests one per idea. */
  mode: StudioBrainstormMode | null;
  /** Set when the person picked one; otherwise the AI suggests one per idea. */
  targetSeconds: number | null;
  language: string | null;
}

export interface StudioBrainstormResult {
  reply: string;
  ideas: StudioBrainstormIdea[];
}

/** A product the AI may cite by ref ("P1"): picked ones with details, others by name only. */
export interface StudioBrainstormCatalogueItem {
  ref: string;
  id: string;
  name: string;
  category?: string | null;
}

export interface StudioBrainstormFacts {
  business: {
    name: string;
    industry?: string | null;
    description?: string | null;
    audience?: string | null;
  };
  /** The products the person picked (the ideas are about these). */
  products: StudioScriptProductFact[];
  /** Other products of the catalogue (only names), for ideas when none are picked. */
  catalogue: StudioBrainstormCatalogueItem[];
  offer?: {
    title: string;
    details?: string | null;
    occasion?: string | null;
    endsOn?: string | null;
  } | null;
  otherFacts?: string[];
  voiceNotes?: string | null;
  brandTone?: string | null;
  bannedPhrases?: string[];
  voiceExamples?: string[];
}

export interface StudioBrainstormPromptOptions {
  language: string;
  mode: StudioBrainstormMode | null;
  targetSeconds: number | null;
}

const clip = (text: unknown, max: number): string =>
  (typeof text === 'string' ? text : '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/** Multi-line text kept as typed (chat messages), only trimmed and clipped. */
const clipBlock = (text: unknown, max: number): string =>
  (typeof text === 'string' ? text : '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);

/** A trimmed string, or '' for anything that is not a string. */
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The ways a brainstorm idea can be made: the old modes and the Pure AI preset. */
export type StudioBrainstormMode =
  'on_camera' | 'faceless' | 'avatar' | 'pure_ai';
export const STUDIO_BRAINSTORM_MODES: StudioBrainstormMode[] = [
  'on_camera',
  'faceless',
  'avatar',
  'pure_ai',
];
const isMode = (v: unknown): v is StudioBrainstormMode =>
  STUDIO_BRAINSTORM_MODES.includes(v as StudioBrainstormMode);

// ---------------------------------------------------------------- input

/**
 * The request as the service uses it: at most the last 20 messages, each at most 2000
 * characters, empty ones dropped; at most 5 product ids; mode / length / language only when valid.
 */
export function cleanBrainstormInput(
  raw: StudioBrainstormInput | null | undefined,
): StudioBrainstormCleanInput {
  const src = raw ?? {};
  const list = Array.isArray(src.messages) ? (src.messages as unknown[]) : [];
  const messages: StudioBrainstormMessage[] = [];
  for (const m of list) {
    if (!m || typeof m !== 'object') continue;
    const role = (m as { role?: unknown }).role;
    if (role !== 'user' && role !== 'assistant') continue;
    const text = clipBlock(
      (m as { text?: unknown }).text,
      STUDIO_BRAINSTORM_MAX_MESSAGE_CHARS,
    );
    if (text) messages.push({ role, text });
  }
  const productIds = [
    ...new Set(
      (Array.isArray(src.productIds) ? (src.productIds as unknown[]) : [])
        .map(str)
        .filter((id) => UUID.test(id)),
    ),
  ].slice(0, STUDIO_BRAINSTORM_MAX_PRODUCTS);
  const offerId =
    typeof src.offerId === 'string' && UUID.test(src.offerId.trim())
      ? src.offerId.trim()
      : null;
  const seconds = Number(src.targetSeconds);
  const language =
    typeof src.language === 'string' && LANGUAGE.test(src.language.trim())
      ? src.language.trim().toLowerCase()
      : null;
  return {
    messages: messages.slice(-STUDIO_BRAINSTORM_MAX_MESSAGES),
    productIds,
    offerId,
    mode: isMode(src.mode) ? src.mode : null,
    targetSeconds:
      src.targetSeconds !== undefined &&
      src.targetSeconds !== null &&
      Number.isFinite(seconds) &&
      seconds > 0
        ? clampTargetSeconds(seconds)
        : null,
    language,
  };
}

// ---------------------------------------------------------------- prompt

export const STUDIO_BRAINSTORM_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description:
        'Your chat answer to the person: short, friendly, at most 5 sentences. No markdown headings.',
    },
    ideas: {
      type: 'array',
      description: `The current video ideas, best first, at most ${STUDIO_BRAINSTORM_MAX_IDEAS}`,
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short working title (max 60 characters)',
          },
          hook: {
            type: 'string',
            description:
              'The first spoken sentence of the video, the one that stops the scroll',
          },
          angle: {
            type: 'string',
            description: 'One sentence: why a buyer would watch this video',
          },
          outline: {
            type: 'array',
            items: { type: 'string' },
            description: '3 to 5 short beats of the video, in order',
          },
          brief: {
            type: 'string',
            description:
              'Two to four sentences for the script writer: what the video says and shows, which facts to use, the call to action',
          },
          productRefs: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Product references (P1, P2, ...) the video is about. Empty when it is about no listed product.',
          },
          targetSeconds: {
            type: 'number',
            description: 'Suggested length in seconds (15 to 120)',
          },
          mode: {
            type: 'string',
            description:
              'One of: on_camera (a person records it), faceless (AI voice over product media), avatar (an AI avatar presents it), pure_ai (no presenter: every scene is an AI video clip, with an AI voice)',
          },
        },
        required: [
          'title',
          'hook',
          'angle',
          'outline',
          'brief',
          'productRefs',
          'targetSeconds',
          'mode',
        ],
      },
    },
  },
  required: ['reply', 'ideas'],
};

export function studioBrainstormSystemPrompt(
  facts: StudioBrainstormFacts,
  opts: StudioBrainstormPromptOptions,
): string {
  const banned = (facts.bannedPhrases ?? [])
    .slice(0, 30)
    .map((p) => `"${clip(p, 60)}"`)
    .join(', ');
  return [
    `You are a social video producer helping a person from ${facts.business.name} decide what short video to make next (Reels, Shorts, WhatsApp Status).`,
    'You chat with them and keep a short list of concrete video ideas they can pick from. Each idea becomes a script that is then written separately.',
    '',
    'Rules:',
    '- Answer what the person asked in "reply": short, plain, helpful. If their ask is vague, ask one short question in the reply and still give your best ideas.',
    '- Write "reply", titles, angles, outlines and briefs in the language the person writes in.',
    `- Hooks are spoken in the video. ${studioLanguageRule(opts.language)}`,
    `- Give 2 to ${STUDIO_BRAINSTORM_MAX_IDEAS} ideas, best first. Each one is different (a different angle, question or product), and follows what the person said last. Keep earlier ideas they liked, improve them when they ask for changes.`,
    '- A good idea answers a real buyer question, shows something concrete, or tells a short story. One idea per video. Never "Hello friends" or "Welcome to our channel".',
    '- Use ONLY the facts given and what the person tells you. Never invent prices, discounts, offers, stock, sizes, delivery times, awards, guarantees or customer numbers.',
    '- Mention a price or a discount only when the OFFER section states it, exactly as written.',
    '- Keep product, place and brand names exactly as written in the facts. Refer to products only by their reference (P1, P2, ...) in productRefs.',
    opts.mode
      ? `- Every idea is mode "${opts.mode}".`
      : '- Pick the mode that suits each idea: on_camera when a person talking helps trust, faceless when product photos and videos tell it, avatar for a presenter without filming, pure_ai for a cinematic idea that real footage cannot show (a finished room, a mood, a process) made fully from AI clips. Default on_camera.',
    opts.targetSeconds
      ? `- Every idea is about ${opts.targetSeconds} seconds long.`
      : `- Suggest a length per idea: 15 to 30 seconds for one quick point, 30 to 60 for a short explainer, up to 90 for a story. Default ${STUDIO_DEFAULT_TARGET_SECONDS}.`,
    '- No emojis or hashtags in hooks, outlines or briefs.',
    banned ? `- Never use these phrases: ${banned}.` : '',
    facts.brandTone ? `Brand tone: ${clip(facts.brandTone, 200)}.` : '',
    facts.voiceNotes
      ? `Owner's voice notes (follow unless they ask to invent facts): ${clip(facts.voiceNotes, 800)}`
      : '',
  ]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n')
    .trim();
}

export function studioBrainstormUserPrompt(
  facts: StudioBrainstormFacts,
  messages: StudioBrainstormMessage[],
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

  if (facts.products.length) {
    sections.push(
      [
        'PICKED PRODUCTS (the person wants videos about these)',
        ...facts.products.map((p) => {
          const details = Object.entries(p.details ?? {})
            .slice(0, 10)
            .map(([k, v]) => `${k}: ${v}`)
            .join('; ');
          return [
            `${p.ref}: ${p.name}${p.category ? ` (${p.category})` : ''}`,
            p.description ? `  About: ${clip(p.description, 500)}` : '',
            details ? `  Details: ${clip(details, 400)}` : '',
            `  Media: ${p.photos} photo(s), ${p.videos} video(s)`,
          ]
            .filter(Boolean)
            .join('\n');
        }),
      ].join('\n'),
    );
  }
  if (facts.catalogue.length) {
    sections.push(
      [
        facts.products.length
          ? 'OTHER PRODUCTS (only if the person asks for them)'
          : 'PRODUCTS IN THE CATALOGUE (pick the ones that fit)',
        ...facts.catalogue.map(
          (p) =>
            `${p.ref}: ${clip(p.name, 120)}${p.category ? ` (${clip(p.category, 60)})` : ''}`,
        ),
      ].join('\n'),
    );
  }

  if (facts.offer) {
    const o = facts.offer;
    sections.push(
      [
        'OFFER (the person wants it in the videos; state it exactly as written, add nothing)',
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

  sections.push(
    [
      'CONVERSATION SO FAR (the last message is the one to answer)',
      ...messages.map(
        (m) => `${m.role === 'user' ? 'PERSON' : 'YOU'}: ${m.text}`,
      ),
    ].join('\n'),
  );

  if (feedback) sections.push(`FIX THIS IN THE NEW VERSION\n${feedback}`);
  return sections.join('\n\n');
}

/** Everything the ideas may quote (facts + what the person wrote), for the invented-number check. */
export function studioBrainstormKnownText(
  facts: StudioBrainstormFacts,
  messages: StudioBrainstormMessage[],
): string {
  return [
    facts.business.name,
    facts.business.industry,
    facts.business.description,
    facts.business.audience,
    ...facts.products.flatMap((p) => [
      p.name,
      p.category,
      p.description,
      ...Object.entries(p.details ?? {}).map(([k, v]) => `${k} ${v}`),
    ]),
    ...facts.catalogue.flatMap((p) => [p.name, p.category]),
    facts.offer?.title,
    facts.offer?.details,
    facts.offer?.occasion,
    facts.offer?.endsOn,
    ...(facts.otherFacts ?? []),
    ...messages.filter((m) => m.role === 'user').map((m) => m.text),
  ]
    .filter(Boolean)
    .join('\n');
}

// ---------------------------------------------------------------- output

/** What the AI sends back before it is cleaned (see STUDIO_BRAINSTORM_SCHEMA). */
export interface RawStudioBrainstorm {
  reply?: unknown;
  ideas?: unknown;
}

export interface NormalizeBrainstormOptions {
  /** Ref ("P1") → product id, for the picked and catalogue products. */
  productRefs: Record<string, string>;
  /** Used when an idea names no product but the person picked some. */
  pickedProductIds: string[];
  mode: StudioBrainstormMode | null;
  targetSeconds: number | null;
}

/** Stable short id from the idea's title + hook (the client keeps ideas across turns). */
export function brainstormIdeaId(title: string, hook: string): string {
  let h = 0x811c9dc5;
  const s = `${title}\n${hook}`.toLowerCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `idea-${h.toString(36)}`;
}

const noTags = (text: string): string =>
  text
    .replace(/#[\p{L}\p{N}_]+/gu, '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

/** The AI output as the client gets it: clipped, ids added, products mapped, bad ideas dropped. */
export function normalizeBrainstorm(
  raw: RawStudioBrainstorm | null | undefined,
  opts: NormalizeBrainstormOptions,
): StudioBrainstormResult {
  const reply = clipBlock(raw?.reply, MAX_REPLY_CHARS);
  const list = Array.isArray(raw?.ideas) ? (raw.ideas as unknown[]) : [];
  const ideas: StudioBrainstormIdea[] = [];
  const seen = new Set<string>();
  const knownIds = new Set(Object.values(opts.productRefs));
  for (const item of list) {
    if (ideas.length >= STUDIO_BRAINSTORM_MAX_IDEAS) break;
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const title = noTags(clip(r.title, MAX_TITLE_CHARS));
    const hook = noTags(clip(r.hook, MAX_HOOK_CHARS));
    const brief = noTags(clip(r.brief, MAX_BRIEF_CHARS));
    if (!title || (!brief && !hook)) continue;
    const id = brainstormIdeaId(title, hook);
    if (seen.has(id)) continue;
    seen.add(id);
    const outline = (Array.isArray(r.outline) ? (r.outline as unknown[]) : [])
      .map((o) => noTags(clip(o, MAX_OUTLINE_CHARS)))
      .filter(Boolean)
      .slice(0, MAX_OUTLINE_ITEMS);
    const refs = Array.isArray(r.productRefs)
      ? (r.productRefs as unknown[])
      : [];
    let productIds = [
      ...new Set(
        refs
          .map((ref) => {
            const asId = str(ref);
            const key = asId.toUpperCase();
            if (opts.productRefs[key]) return opts.productRefs[key];
            // The AI sometimes echoes the id instead of the ref.
            return knownIds.has(asId) ? asId : '';
          })
          .filter(Boolean),
      ),
    ].slice(0, STUDIO_BRAINSTORM_MAX_PRODUCTS);
    if (!productIds.length && opts.pickedProductIds.length) {
      productIds = opts.pickedProductIds.slice(
        0,
        STUDIO_BRAINSTORM_MAX_PRODUCTS,
      );
    }
    ideas.push({
      id,
      title,
      hook,
      angle: noTags(clip(r.angle, MAX_ANGLE_CHARS)),
      outline,
      brief:
        brief ||
        [hook, ...outline].filter(Boolean).join(' ').slice(0, MAX_BRIEF_CHARS),
      productIds,
      targetSeconds: opts.targetSeconds ?? clampTargetSeconds(r.targetSeconds),
      mode: opts.mode ?? (isMode(r.mode) ? r.mode : 'on_camera'),
    });
  }
  return { reply, ideas };
}

/** Numbers in an idea that are not in the facts or in what the person wrote. */
export function ideaUnknownNumbers(
  idea: StudioBrainstormIdea,
  knownText: string,
): string[] {
  return unknownNumbers(
    [idea.title, idea.hook, idea.angle, ...idea.outline, idea.brief].join('\n'),
    knownText,
  );
}

/**
 * Ideas with invented numbers are dropped: an idea's brief becomes a fact for the script writer,
 * so a made-up number in it would reach the script.
 */
export function dropIdeasWithUnknownNumbers(
  ideas: StudioBrainstormIdea[],
  knownText: string,
): { kept: StudioBrainstormIdea[]; invented: string[] } {
  const kept: StudioBrainstormIdea[] = [];
  const invented = new Set<string>();
  for (const idea of ideas) {
    const bad = ideaUnknownNumbers(idea, knownText);
    if (bad.length) bad.forEach((n) => invented.add(n));
    else kept.push(idea);
  }
  return { kept, invented: [...invented] };
}

/** Prices in the reply that no live offer states are taken out (the reply is free text). */
export function cleanBrainstormReply(reply: string, knownText: string): string {
  return unknownNumbers(reply, knownText).length ? stripPrices(reply) : reply;
}

// ---------------------------------------------------------------- dry run

export interface DryRunBrainstormOptions {
  productNames: string[];
  productIds: string[];
  offerTitle?: string | null;
}

/** Deterministic fake ideas (VIDEO_STUDIO_AI_DRY_RUN=true): same input, same output. */
export function dryRunBrainstorm(
  input: StudioBrainstormCleanInput,
  opts: DryRunBrainstormOptions,
): StudioBrainstormResult {
  const last =
    [...input.messages].reverse().find((m) => m.role === 'user')?.text ?? '';
  const topic = clip(last, 60) || 'our showroom';
  const product = opts.productNames[0] || 'our best seller';
  const offer = opts.offerTitle ? ` with ${opts.offerTitle}` : '';
  const seconds = input.targetSeconds ?? STUDIO_DEFAULT_TARGET_SECONDS;
  const make = (
    title: string,
    hook: string,
    angle: string,
    outline: string[],
    mode: StudioBrainstormMode,
    targetSeconds: number,
  ): StudioBrainstormIdea => ({
    id: brainstormIdeaId(title, hook),
    title,
    hook,
    angle,
    outline,
    brief: `${angle} ${outline.join('. ')}.`,
    productIds: opts.productIds.slice(0, STUDIO_BRAINSTORM_MAX_PRODUCTS),
    targetSeconds,
    mode: input.mode ?? mode,
  });
  return {
    reply: `Dry run: here are two ideas about "${topic}". Tell me what to change.`,
    ideas: [
      make(
        `What buyers ask about ${product}`.slice(0, MAX_TITLE_CHARS),
        `Everyone asks us the same question about ${product}.`,
        `Answers the question buyers ask most before they visit${offer}.`,
        [
          'The question',
          `Show ${product} up close`,
          'The plain answer',
          'Send us a WhatsApp message',
        ],
        'on_camera',
        seconds,
      ),
      make(
        `${product} in 3 details`.slice(0, MAX_TITLE_CHARS),
        `Three things you only notice when you see ${product} in person.`,
        'A quick visual tour for people who cannot visit yet.',
        [
          'First detail',
          'Second detail',
          'Third detail',
          'Ask for the catalogue',
        ],
        'faceless',
        input.targetSeconds ?? 30,
      ),
    ],
  };
}
