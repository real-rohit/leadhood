import type {
  SocialChannel,
  SocialContentStrategy,
} from '../../../core/database/schema/social.js';
import {
  STOCK_PHRASES,
  formatDef,
  type ContentFormat,
  type GroundingFact,
} from './content-rules.util.js';

/** A library photo/video the writer may attach. */
export interface MediaOption {
  id: string;
  name: string;
  description: string;
  mediaType: 'image' | 'video';
  /** Instagram only takes JPEG photos. */
  instagramReady: boolean;
}

export interface WriterSlot {
  index: number;
  format: ContentFormat;
  hook: string;
  /** Optional owner brief for this post ("announce the new showroom timings"). */
  brief?: string;
}

export interface WriterContext {
  businessName: string;
  industry: string | null;
  description: string | null;
  audience: string | null;
  tone: string | null;
  strategy: SocialContentStrategy;
  bannedPhrases: string[];
  voiceExamples: string[];
  feedback: string[];
  recentCaptions: string[];
  facts: GroundingFact[];
  media: MediaOption[];
  /** Channels the drafts will go to; shapes length and first-line advice. */
  channels?: SocialChannel[];
  /** This business's posts that brought the most enquiries/sales (G1.4). */
  topPosts?: string[];
  /** Meta ads that brought the most lead-form / click-to-WhatsApp enquiries lately ("<ad> — N enquiries"). */
  topAds?: string[];
  /** Competitors' best Instagram posts lately ("@shop: caption — N likes, M comments"). */
  competitorPosts?: string[];
}

/** Extra writing rules for the channels a post is going to. */
export function channelRules(channels: SocialChannel[] | undefined): string[] {
  const set = new Set(channels ?? []);
  const rules: string[] = [];
  if (set.has('linkedin')) {
    rules.push(
      '- Also posted on LinkedIn: the first line must make sense on its own (LinkedIn shows about two lines before "see more"). Keep it professional but still plain; no hashtag walls.',
    );
  }
  if (set.has('youtube')) {
    rules.push(
      '- The first line is also the YouTube title when the post has a video: under 90 characters, no hashtags or emoji in it.',
    );
  }
  return rules;
}

/** Opening styles rotated across posts so a week of drafts doesn't all start the same way. */
export const HOOK_STYLES = [
  'Open with the concrete detail itself (a size, a place, a number from the facts).',
  'Open with a short scene: what someone saw, did or asked.',
  'Open with a plain statement of what is new or available.',
  'Open with the customer’s problem in their own words.',
  'Open with a direct, specific question a customer would actually ask.',
];

export function hookFor(index: number, seed = 0): string {
  return HOOK_STYLES[(index + seed) % HOOK_STYLES.length];
}

const clip = (s: string | null | undefined, n: number) => {
  const t = (s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export function writerSystemPrompt(ctx: WriterContext): string {
  const s = ctx.strategy;
  const banned = [...STOCK_PHRASES.slice(0, 18), ...ctx.bannedPhrases]
    .map((p) => `"${p}"`)
    .join(', ');
  return [
    `You write organic social media posts for ${ctx.businessName}${ctx.industry ? `, a ${ctx.industry} business` : ''}.`,
    'Write the way the owner would talk to a regular customer — specific, plain and warm — not like an agency or an ad.',
    '',
    'Hard rules:',
    '- Use ONLY the facts listed under FACTS. Never invent prices, discounts, dates, quantities, awards, certifications, locations or customer names.',
    '- Every post must mention at least one concrete detail from the facts it cites, and list those fact ids in factIds.',
    '- Keep product, place, brand and people names exactly as written in FACTS, in their original script — never translate or transliterate them, even when writing in another language.',
    `- Never use these phrases: ${banned}.`,
    '- No generic superlatives ("best", "finest", "premium quality") unless a fact says it.',
    `- At most ${s.maxHashtags} hashtags, at the end. Prefer the brand hashtags if given. At most ${s.maxEmoji} emoji.`,
    '- At most 2 exclamation marks. Keep most posts between 40 and 120 words; Instagram-first, so short paragraphs.',
    ...channelRules(ctx.channels),
    '- End with one clear, low-pressure next step (visit, message on WhatsApp, reply) — not "DM for price!!!".',
    `- Language: ${s.language || 'English'}.`,
    '- Pick media only from MEDIA by id, only items that genuinely fit the post. Leave mediaIds empty when nothing fits.',
    ctx.tone ? `- Tone: ${ctx.tone}.` : '',
    s.voiceNotes ? `- Owner's voice notes: ${clip(s.voiceNotes, 800)}` : '',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

export function writerUserPrompt(
  ctx: WriterContext,
  slots: WriterSlot[],
): string {
  const s = ctx.strategy;
  const sections: string[] = [];

  sections.push(
    [
      'BUSINESS',
      `Name: ${ctx.businessName}`,
      ctx.industry ? `Industry: ${ctx.industry}` : '',
      ctx.description ? `About: ${clip(ctx.description, 600)}` : '',
      ctx.audience ? `Customers: ${clip(ctx.audience, 300)}` : '',
      s.hashtags.length ? `Brand hashtags: ${s.hashtags.join(' ')}` : '',
    ]
      .filter(Boolean)
      .join('\n'),
  );

  if (ctx.voiceExamples.length) {
    sections.push(
      `VOICE EXAMPLES (posts the owner wrote or approved — match this voice, don't copy them)\n${ctx.voiceExamples
        .slice(0, 8)
        .map((t, i) => `${i + 1}. ${clip(t, 400)}`)
        .join('\n')}`,
    );
  }
  if (ctx.topPosts?.length) {
    sections.push(
      `POSTS THAT BROUGHT CUSTOMERS (enquiries/sales for this business — reuse what worked: the kind of opening, detail and call to action; never copy them)\n${ctx.topPosts
        .slice(0, 3)
        .map((t, i) => `${i + 1}. ${clip(t, 400)}`)
        .join('\n')}`,
    );
  }
  if (ctx.topAds?.length) {
    sections.push(
      `META ADS THAT BRING ENQUIRIES (last 60 days; these products / angles pull customers — give some posts the same topic, never copy ad text or invent prices)\n${ctx.topAds
        .slice(0, 5)
        .map((t, i) => `${i + 1}. ${clip(t, 200)}`)
        .join('\n')}`,
    );
  }
  if (ctx.competitorPosts?.length) {
    sections.push(
      `COMPETITORS' POSTS THAT GOT THE MOST LIKES/COMMENTS (topics and formats their audience likes — take the idea, write it our way, never copy or name them)\n${ctx.competitorPosts
        .slice(0, 5)
        .map((t, i) => `${i + 1}. ${clip(t, 220)}`)
        .join('\n')}`,
    );
  }
  if (ctx.feedback.length) {
    sections.push(
      `OWNER FEEDBACK ON EARLIER DRAFTS (do not repeat these mistakes)\n${ctx.feedback
        .slice(0, 10)
        .map((t) => `- ${clip(t, 200)}`)
        .join('\n')}`,
    );
  }
  if (ctx.recentCaptions.length) {
    sections.push(
      `RECENT POSTS (already published or planned — say something different)\n${ctx.recentCaptions
        .slice(0, 12)
        .map((t) => `- ${clip(t, 140)}`)
        .join('\n')}`,
    );
  }

  sections.push(
    `FACTS\n${ctx.facts
      .map(
        (f) =>
          `[${f.id}] (${f.kind}) ${clip(f.label, 120)}${f.text ? ` — ${clip(f.text, 300)}` : ''}`,
      )
      .join('\n')}`,
  );
  if (ctx.media.length) {
    sections.push(
      `MEDIA\n${ctx.media
        .map(
          (m) =>
            `[${m.id}] ${m.mediaType}${m.instagramReady ? '' : ' (not for Instagram)'}: ${clip(m.name, 80)}${
              m.description ? ` — ${clip(m.description, 160)}` : ''
            }`,
        )
        .join('\n')}`,
    );
  }

  sections.push(
    `WRITE ${slots.length} POST${slots.length === 1 ? '' : 'S'}\n${slots
      .map((slot) => {
        const def = formatDef(slot.format);
        return `#${slot.index} — ${def?.label ?? slot.format}: ${def?.brief ?? ''} ${slot.hook}${
          slot.brief ? ` Owner's brief: ${clip(slot.brief, 400)}` : ''
        }`;
      })
      .join('\n')}\nUse a different fact for each post where possible.`,
  );

  return sections.join('\n\n');
}

export const WRITER_SCHEMA = {
  type: 'object',
  properties: {
    posts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          caption: { type: 'string' },
          factIds: { type: 'array', items: { type: 'string' } },
          mediaIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['index', 'caption', 'factIds', 'mediaIds'],
      },
    },
  },
  required: ['posts'],
};

export interface WriterOutput {
  posts: {
    index: number;
    caption: string;
    factIds: string[];
    mediaIds: string[];
  }[];
}

/** Critic pass: score specificity and rewrite drafts that fail the checks. */
export function criticPrompt(
  ctx: WriterContext,
  drafts: {
    index: number;
    caption: string;
    factIds: string[];
    problems: string[];
  }[],
): string {
  return [
    'You are a strict editor for a small business’s social posts. For each draft: score how specific it is to THIS business (1 = could be any business, 5 = only this business could have posted it) and how natural it sounds (1 = obvious AI/ad copy, 5 = sounds like the owner).',
    'If a draft has listed problems or either score is below 4, rewrite it to fix them, keeping the same facts and meaning. Rewrites must follow every rule from the writer instructions and use only the FACTS.',
    `FACTS\n${ctx.facts.map((f) => `[${f.id}] ${clip(f.label, 120)} — ${clip(f.text, 200)}`).join('\n')}`,
    `DRAFTS\n${drafts
      .map(
        (d) =>
          `#${d.index} (cites ${d.factIds.join(', ') || 'nothing'})${
            d.problems.length ? ` PROBLEMS: ${d.problems.join('; ')}` : ''
          }\n${d.caption}`,
      )
      .join('\n\n')}`,
  ].join('\n\n');
}

export const CRITIC_SCHEMA = {
  type: 'object',
  properties: {
    reviews: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          index: { type: 'integer' },
          specificity: { type: 'integer' },
          naturalness: { type: 'integer' },
          rewrite: { type: 'string' },
          factIds: { type: 'array', items: { type: 'string' } },
        },
        required: ['index', 'specificity', 'naturalness'],
      },
    },
  },
  required: ['reviews'],
};

export interface CriticOutput {
  reviews: {
    index: number;
    specificity: number;
    naturalness: number;
    rewrite?: string;
    factIds?: string[];
  }[];
}

export function rewritePrompt(
  ctx: WriterContext,
  caption: string,
  instruction: string,
): string {
  return [
    `Rewrite this social post for ${ctx.businessName}. Instruction: ${clip(instruction, 300)}.`,
    'Keep every fact exactly as it is; add no new claims, prices or dates.',
    `POST\n${caption}`,
  ].join('\n\n');
}

export const REWRITE_SCHEMA = {
  type: 'object',
  properties: { caption: { type: 'string' } },
  required: ['caption'],
};
