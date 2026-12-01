/**
 * Comment Assist rules without database or model calls: post links, settings, the AI prompt and
 * the clean-up of its drafts. A person always posts the comment; Leadhood only drafts it.
 */
import type { CommentTargetPlatform } from '../../../core/database/schema/social.js';

export interface CommentAssistSettings {
  enabled: boolean;
  /** Instagram hashtags to look in, without "#". */
  hashtags: string[];
  /** Also queue competitors' recent posts (Social → Performance competitors). */
  includeCompetitors: boolean;
  /** Comments one person may post in a day (India time). */
  dailyLimit: number;
  /** The owner's own notes for the AI ("never mention price", "we are in Kishangarh"). */
  guidance: string;
}

export const COMMENT_ASSIST_DEFAULTS: CommentAssistSettings = {
  enabled: false,
  hashtags: [],
  includeCompetitors: true,
  dailyLimit: 25,
  guidance: '',
};

export const MAX_HASHTAGS = 10;
export const DAILY_LIMIT_MIN = 5;
export const DAILY_LIMIT_MAX = 40;
const GUIDANCE_MAX = 600;
export const COMMENT_MAX = 220;

/** A tool or request argument as text: strings as they are, numbers written out, anything else empty. */
export const argText = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';

/** "#Marble Floor" → "marblefloor"; null when nothing usable is left. */
export function cleanHashtag(raw: unknown): string | null {
  const s = argText(raw)
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '')
    .toLowerCase();
  return /^[\p{L}\p{N}_]{2,60}$/u.test(s) ? s : null;
}

/** Saved settings merged over the defaults; unknown or bad values fall back. */
export function readCommentAssistSettings(raw: unknown): CommentAssistSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const limit = Number(r.dailyLimit);
  return {
    enabled: r.enabled === true,
    hashtags: Array.isArray(r.hashtags)
      ? [
          ...new Set(
            r.hashtags.map(cleanHashtag).filter((x): x is string => Boolean(x)),
          ),
        ].slice(0, MAX_HASHTAGS)
      : [],
    includeCompetitors: r.includeCompetitors !== false,
    dailyLimit: Number.isFinite(limit)
      ? Math.max(DAILY_LIMIT_MIN, Math.min(DAILY_LIMIT_MAX, Math.round(limit)))
      : COMMENT_ASSIST_DEFAULTS.dailyLimit,
    guidance:
      typeof r.guidance === 'string'
        ? r.guidance.trim().slice(0, GUIDANCE_MAX)
        : '',
  };
}

/**
 * A changed setting merged over the saved ones: only the keys that were given change (a partial
 * update never wipes the others).
 */
export function mergeCommentAssistSettings(
  saved: unknown,
  patch: Record<string, unknown>,
): CommentAssistSettings {
  const current = readCommentAssistSettings(saved);
  const next: Record<string, unknown> = { ...current };
  for (const key of [
    'enabled',
    'hashtags',
    'includeCompetitors',
    'dailyLimit',
    'guidance',
  ] as const) {
    if (patch[key] !== undefined) next[key] = patch[key];
  }
  return readCommentAssistSettings(next);
}

/**
 * One clean link per post, so the same post is never queued twice:
 * instagram.com/reel/ABC/?igsh=… → https://www.instagram.com/p/ABC/ (Reels and posts share codes);
 * Facebook links lose tracking parameters but keep the ones that name the post.
 */
export function cleanPostLink(raw: unknown): {
  platform: CommentTargetPlatform;
  permalink: string;
  code: string | null;
} | null {
  let u: URL;
  try {
    u = new URL(argText(raw).trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web)\./, '');
  if (host === 'instagram.com') {
    const m = u.pathname.match(
      /^\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]{5,40})/,
    );
    if (!m) return null;
    return {
      platform: 'instagram',
      permalink: `https://www.instagram.com/p/${m[1]}/`,
      code: m[1],
    };
  }
  if (host === 'facebook.com' || host === 'fb.com') {
    const keep = ['story_fbid', 'id', 'fbid', 'v', 'set'];
    const params = new URLSearchParams();
    for (const k of keep) {
      const v = u.searchParams.get(k);
      if (v) params.set(k, v);
    }
    const path = u.pathname.replace(/\/+$/, '') || '/';
    if (path === '/' && !params.toString()) return null;
    const qs = params.toString();
    return {
      platform: 'facebook',
      permalink: `https://www.facebook.com${path}${qs ? `?${qs}` : ''}`,
      code: null,
    };
  }
  return null;
}

export interface CommentAssistBusiness {
  companyName: string;
  industry?: string | null;
  description?: string | null;
  toneOfVoice?: string | null;
}

export interface CommentAssistRaw {
  comment: boolean;
  drafts: string[];
  reason: string;
}

export const COMMENT_ASSIST_SCHEMA = {
  type: 'object',
  properties: {
    comment: {
      type: 'boolean',
      description:
        'true only when a short, useful comment from our business fits this post. false for sad or personal posts, politics, giveaways, job posts, posts with nothing to do with our trade, or when any comment would look like an advert.',
    },
    drafts: {
      type: 'array',
      items: { type: 'string' },
      description:
        'Three different comments, each one or two sentences. Empty when comment is false.',
    },
    reason: { type: 'string', description: 'One short sentence why.' },
  },
  required: ['comment', 'drafts', 'reason'],
};

export function commentAssistSystemPrompt(
  b: CommentAssistBusiness,
  guidance: string,
): string {
  return `You write comments that a person from ${b.companyName}${b.industry ? ` (${b.industry})` : ''} will post under other people's public Instagram and Facebook posts, so that people who read the comment trust us and visit our profile.

[BUSINESS]
${b.companyName}${b.industry ? ` | ${b.industry}` : ''}
${(b.description || '').slice(0, 700)}
${b.toneOfVoice ? `Tone: ${b.toneOfVoice.slice(0, 200)}` : ''}
${guidance ? `\n[OWNER NOTES]\n${guidance}` : ''}

[RULES]
- Add something useful: a practical tip, a sharp observation about the stone, design, finish, laying or care in the post, or a genuine question about it. Be specific to THIS post.
- Sound like a real expert talking, warm and short. One or two sentences, under ${COMMENT_MAX} characters.
- Never sell: no prices, no phone numbers, no links, no "DM us", no "check our page", no company name, no hashtags, no emojis.
- Never criticise the poster, their work or any other business. You only get the caption, not the photo or video: talk only about what the caption says, never guess what is in the picture.
- Write in the language of the caption (English, Hinglish in Roman letters, or Hindi). No caption: simple English.
- The three drafts must differ from each other and from the recent comments listed by the user. Never repeat a sentence.
- comment=false when no useful comment fits (see the comment field).`;
}

export function commentAssistUserPrompt(p: {
  platform: CommentTargetPlatform;
  author: string | null;
  caption: string | null;
  mediaType: string | null;
  recent: string[];
}): string {
  return [
    `Platform: ${p.platform === 'instagram' ? 'Instagram' : 'Facebook'}`,
    `Posted by: ${p.author ? `@${p.author}` : 'unknown'}`,
    p.mediaType ? `Post type: ${p.mediaType}` : '',
    `Caption: """${(p.caption || '').slice(0, 1500)}"""`,
    p.recent.length
      ? `Our recent comments (do not repeat them):\n${p.recent.map((r) => `- ${r}`).join('\n')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

const LINK_RE = /(https?:\/\/|www\.)\S+/i;
const PHONE_RE = /(\+?\d[\d\s-]{8,}\d)/;
const SELL_RE =
  /\b(dm\s*(us|me)?|inbox\s*us|whatsapp\s*us|call\s*us|visit\s*(our|my)|check\s*(out\s*)?(our|my)|our\s*page|link\s*in\s*bio)\b/i;
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]|\uFE0F/gu;

/**
 * The model's drafts made safe to show: trimmed, no quotes, no emojis or hashtags, under the
 * length limit, and any draft that sells (link, phone, "DM us") or repeats one we posted is dropped.
 * null = the AI says not to comment, or nothing usable was left.
 */
export function cleanCommentDrafts(
  raw: Partial<CommentAssistRaw> | null | undefined,
  recent: string[] = [],
): string[] | null {
  if (!raw || raw.comment !== true || !Array.isArray(raw.drafts)) return null;
  const seen = new Set(recent.map((r) => r.trim().toLowerCase()));
  const out: string[] = [];
  for (const d of raw.drafts) {
    let s = String(d ?? '')
      .replace(EMOJI_RE, '')
      .replace(/#[\p{L}\p{N}_]+/gu, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .trim();
    if (!s || LINK_RE.test(s) || PHONE_RE.test(s) || SELL_RE.test(s)) continue;
    if (s.length > COMMENT_MAX) s = `${s.slice(0, COMMENT_MAX - 1).trimEnd()}…`;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
    if (out.length === 3) break;
  }
  return out.length ? out : null;
}

/** Start of "today" in India time, as a Date (the daily limit resets at midnight IST). */
export function startOfIndiaDay(now = new Date()): Date {
  const IST = 330 * 60_000;
  const local = new Date(now.getTime() + IST);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - IST);
}
