import type { StudioScript } from './studio.types.js';
import { textOf } from '../../shared/utils/text-of.util.js';

/**
 * Pure rules of the studio hand-off (finished video -> social post draft / WhatsApp Status).
 * The service that does the work is studio-handoff.service.ts.
 */

export type StudioHandoffChannel = 'facebook' | 'instagram' | 'whatsapp_status';
export const STUDIO_HANDOFF_CHANNELS: readonly StudioHandoffChannel[] = [
  'facebook',
  'instagram',
  'whatsapp_status',
];
export type StudioHandoffPlacement = 'feed' | 'reel' | 'story';
export const STUDIO_HANDOFF_PLACEMENTS: readonly StudioHandoffPlacement[] = [
  'feed',
  'reel',
  'story',
];

/** Meta's Reel limits (the same numbers the social module checks). */
export const HANDOFF_REEL_ASPECT = '9:16';
export const HANDOFF_REEL_MIN_SECONDS = 3;
export const HANDOFF_REEL_MAX_SECONDS = 90;
export const HANDOFF_STORY_MAX_SECONDS = 60;
export const HANDOFF_CAPTION_MAX = 2000;
/** WhatsApp Status caption length kept by the Status planner. */
export const HANDOFF_STATUS_CAPTION_MAX = 700;
/**
 * A Status asked for without a time is queued this far ahead, never sent at once: the person can
 * still change, skip or "post now" it in the Status planner.
 */
export const HANDOFF_STATUS_DELAY_MS = 15 * 60 * 1000;

export interface StudioHandoffInput {
  channels: StudioHandoffChannel[];
  /** Unset = a Reel when the video fits one, else a feed post. */
  placement?: StudioHandoffPlacement;
  caption?: string;
  scheduleAt?: string | null;
  /** Send it now: the post is submitted (an owner/admin's goes out at once) and Status posted. */
  publishNow?: boolean;
}

export interface NormalizedHandoff {
  channels: StudioHandoffChannel[];
  placement: StudioHandoffPlacement | null;
  caption: string;
  scheduleAt: Date | null;
  publishNow: boolean;
}

/**
 * Cleans what the API or an MCP tool sent. Returns a message a person can read when something
 * is wrong (the service turns it into a 400).
 */
export function normalizeHandoffInput(
  raw: Partial<Record<keyof StudioHandoffInput, unknown>> | null | undefined,
  now: Date = new Date(),
): { ok: true; value: NormalizedHandoff } | { ok: false; error: string } {
  const list: unknown[] = Array.isArray(raw?.channels)
    ? (raw?.channels as unknown[])
    : [];
  const unknown = list.find(
    (c) => !STUDIO_HANDOFF_CHANNELS.includes(c as StudioHandoffChannel),
  );
  if (unknown !== undefined) {
    return {
      ok: false,
      error: `Unknown channel "${textOf(unknown)}". Use facebook, instagram or whatsapp_status.`,
    };
  }
  const channels = STUDIO_HANDOFF_CHANNELS.filter((c) => list.includes(c));

  if (!channels.length) {
    return { ok: false, error: 'Pick where to send the video.' };
  }

  let placement: StudioHandoffPlacement | null = null;
  if (raw?.placement !== undefined && raw.placement !== null) {
    if (
      !STUDIO_HANDOFF_PLACEMENTS.includes(
        raw.placement as StudioHandoffPlacement,
      )
    ) {
      return {
        ok: false,
        error: 'placement must be feed, reel or story.',
      };
    }
    placement = raw.placement as StudioHandoffPlacement;
  }

  const caption =
    typeof raw?.caption === 'string'
      ? raw.caption.trim().slice(0, HANDOFF_CAPTION_MAX)
      : '';

  let scheduleAt: Date | null = null;
  if (raw?.scheduleAt !== undefined && raw.scheduleAt !== null) {
    const text = textOf(raw.scheduleAt).trim();
    if (text) {
      const at = new Date(text);
      if (Number.isNaN(at.getTime())) {
        return { ok: false, error: 'scheduleAt is not a valid time.' };
      }
      // A minute of slack for clocks and slow requests.
      if (at.getTime() < now.getTime() - 60_000) {
        return { ok: false, error: 'Pick a time in the future.' };
      }
      scheduleAt = at;
    }
  }
  const publishNow = raw?.publishNow === true || raw?.publishNow === 'true';
  return { ok: true, value: { channels, placement, caption, scheduleAt, publishNow } };
}

/** Why this video cannot be a Reel, or null when it can. Unknown length is left to Meta. */
export function reelProblem(
  aspect: string | null | undefined,
  seconds: number | null | undefined,
): string | null {
  if (aspect !== HANDOFF_REEL_ASPECT) {
    return 'A Reel must be a vertical 9:16 video. Post this video to the feed, or render it in 9:16.';
  }
  if (
    seconds != null &&
    Number.isFinite(seconds) &&
    (seconds < HANDOFF_REEL_MIN_SECONDS || seconds > HANDOFF_REEL_MAX_SECONDS)
  ) {
    return `A Reel must be ${HANDOFF_REEL_MIN_SECONDS} to ${HANDOFF_REEL_MAX_SECONDS} seconds long; this video is ${Math.round(seconds)} seconds. Post it to the feed, or shorten it.`;
  }
  return null;
}

export function storyProblem(
  seconds: number | null | undefined,
): string | null {
  if (
    seconds != null &&
    Number.isFinite(seconds) &&
    seconds > HANDOFF_STORY_MAX_SECONDS
  ) {
    return `A Story video can be up to ${HANDOFF_STORY_MAX_SECONDS} seconds long; this video is ${Math.round(seconds)} seconds. Post it to the feed, or shorten it.`;
  }
  return null;
}

/** The placement used when none was asked for: a Reel when the video fits one, else the feed. */
export function autoPlacement(
  aspect: string | null | undefined,
  seconds: number | null | undefined,
): StudioHandoffPlacement {
  // A Reel of unknown length is not guessed: the feed takes any video.
  if (seconds == null || !Number.isFinite(seconds)) return 'feed';
  return reelProblem(aspect, seconds) ? 'feed' : 'reel';
}

/** A Status is always queued at least this far ahead, so it is never fired inside the request. */
export const HANDOFF_STATUS_MIN_LEAD_MS = 2 * 60 * 1000;

/** When a Status goes out: the asked time, else a short while from now (never at once). */
export function statusTime(
  scheduleAt: Date | null,
  now: Date = new Date(),
): Date {
  if (!scheduleAt) return new Date(now.getTime() + HANDOFF_STATUS_DELAY_MS);
  const earliest = now.getTime() + HANDOFF_STATUS_MIN_LEAD_MS;
  return scheduleAt.getTime() < earliest ? new Date(earliest) : scheduleAt;
}

function normalizeTag(tag: string): string {
  const clean = String(tag || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}_]/gu, '');
  return clean ? `#${clean}` : '';
}

/** What the caption writer may use: only what the script already says. */
export interface HandoffCaptionFacts {
  title: string;
  hook: string;
  spoken: string;
  cta: string;
  hashtags: string[];
}

export function captionFacts(
  title: string | null | undefined,
  script: Partial<StudioScript> | null | undefined,
): HandoffCaptionFacts {
  const lines = Array.isArray(script?.lines) ? (script?.lines ?? []) : [];
  return {
    title: (script?.title || title || '').trim().slice(0, 200),
    hook: (script?.hook || '').trim().slice(0, 300),
    spoken: lines
      .map((l) => (l?.text || '').trim())
      .filter(Boolean)
      .join(' ')
      .slice(0, 1500),
    cta: (script?.cta || '').trim().slice(0, 200),
    hashtags: [
      ...new Set(
        (Array.isArray(script?.hashtags) ? (script?.hashtags ?? []) : [])
          .map(normalizeTag)
          .filter(Boolean),
      ),
    ].slice(0, 10),
  };
}

/** User prompt for the AI caption (the system prompt is the org's brand-voice writer prompt). */
export function handoffCaptionPrompt(
  businessName: string,
  facts: HandoffCaptionFacts,
  opts: { placement: StudioHandoffPlacement; maxHashtags: number },
): string {
  const kind =
    opts.placement === 'reel'
      ? 'Instagram/Facebook Reel'
      : opts.placement === 'story'
        ? 'Instagram/Facebook Story'
        : 'social media video post';
  const known = [
    facts.title ? `Title: ${facts.title}` : '',
    facts.hook ? `Opening line: ${facts.hook}` : '',
    facts.spoken ? `What is said in the video: ${facts.spoken}` : '',
    facts.cta ? `Call to action in the video: ${facts.cta}` : '',
    facts.hashtags.length
      ? `Hashtags picked for it: ${facts.hashtags.join(' ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  const tags = Math.max(0, Math.min(5, Math.round(opts.maxHashtags)));
  return [
    `Write the caption for one ${kind} of ${businessName}. A person from the business speaks in the video.`,
    'Use only these facts about the video; add no prices, dates, offers or claims that are not in them.',
    `FACTS\n${known || 'A short video from the business.'}`,
    `Two or three short lines: a hook, what the video shows, and a call to action to message us. ${
      tags ? `At most ${tags} hashtags, on the last line.` : 'No hashtags.'
    } Do not repeat the spoken script word for word.`,
  ].join('\n\n');
}

/** Caption made without AI: used in dry runs and when the AI is off or fails. */
export function fallbackCaption(
  facts: HandoffCaptionFacts,
  maxHashtags = 3,
): string {
  const first = facts.hook || facts.title;
  const lines = [first, facts.cta && facts.cta !== first ? facts.cta : '']
    .map((l) => l.trim())
    .filter(Boolean);
  const tags = facts.hashtags.slice(0, Math.max(0, maxHashtags)).join(' ');
  if (tags) lines.push(tags);
  return lines.join('\n\n').slice(0, HANDOFF_CAPTION_MAX);
}

/** Tidies an AI caption: trims, collapses blank runs and cuts it to the stored length. */
export function cleanCaption(text: string | null | undefined): string {
  return String(text || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .replace(/^["“”']+|["“”']+$/g, '')
    .trim()
    .slice(0, HANDOFF_CAPTION_MAX);
}

/**
 * The caption shown under a WhatsApp Status: the post caption without its hashtags (they do
 * nothing on Status), cut to the Status length.
 */
export function statusCaption(caption: string): string {
  const kept = String(caption || '')
    .split('\n')
    .map((line) =>
      line
        .replace(/(^|\s)#[^\s#]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((line, i, all) => line || (i > 0 && all[i - 1]));
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, HANDOFF_STATUS_CAPTION_MAX);
}
