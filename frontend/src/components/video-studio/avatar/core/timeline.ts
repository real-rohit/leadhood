/**
 * Timeline v1 (the contract shared by every Video Studio piece) and how an avatar take drops into it.
 * Only the parts Avatar mode writes are typed strictly; the rest stays open for the other pieces.
 */
import type { Aspect, WordTiming } from './types';
import type { FaceBox } from './layout';

export interface TimelineArollEntry {
  id: string;
  /** R2 storage key of the recorded clip. */
  takeKey: string;
  srcInMs: number;
  srcOutMs: number;
  /** Where the clip starts on the timeline. */
  atMs: number;
  faceBox?: FaceBox;
}

export interface TimelineCaptionWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface TimelineV1 {
  version: 1;
  aspect: Aspect;
  fps: 30;
  look: string;
  audio: Record<string, unknown>;
  aroll: TimelineArollEntry[];
  broll: unknown[];
  captions?: { styleId: string; words: TimelineCaptionWord[] };
  overlays: unknown[];
}

export const TIMELINE_FPS = 30 as const;

/** Rounds to the 30 fps frame grid, so every piece cuts on the same frames. */
export function snapToFrame(ms: number): number {
  const frame = 1000 / TIMELINE_FPS;
  return Math.round(Math.round(ms / frame) * frame);
}

export function avatarArollEntry(input: {
  id: string;
  takeKey: string;
  durationMs: number;
  atMs?: number;
  faceBox?: FaceBox;
}): TimelineArollEntry {
  return {
    id: input.id,
    takeKey: input.takeKey,
    srcInMs: 0,
    srcOutMs: snapToFrame(input.durationMs),
    atMs: snapToFrame(input.atMs ?? 0),
    ...(input.faceBox ? { faceBox: input.faceBox } : {}),
  };
}

/** Caption words in timeline time (the take starts at `atMs`), cut to the clip and frame-snapped. */
export function captionWords(words: WordTiming[], atMs = 0, durationMs = Infinity): TimelineCaptionWord[] {
  return words
    .filter((w) => w.text.trim() && w.startMs < durationMs)
    .map((w) => ({
      text: w.text.trim(),
      startMs: snapToFrame(atMs + w.startMs),
      endMs: snapToFrame(atMs + Math.min(w.endMs, durationMs)),
    }))
    .filter((w) => w.endMs > w.startMs);
}

/** A fresh Timeline v1 with the avatar take as its only A-roll; B-roll, music and captions follow as in other modes. */
export function buildAvatarTimeline(input: {
  takeKey: string;
  durationMs: number;
  aspect: Aspect;
  words: WordTiming[];
  faceBox?: FaceBox;
  look?: string;
  captionStyleId?: string;
  id?: string;
}): TimelineV1 {
  const aroll = avatarArollEntry({
    id: input.id ?? 'avatar-1',
    takeKey: input.takeKey,
    durationMs: input.durationMs,
    faceBox: input.faceBox,
  });
  const words = captionWords(input.words, 0, input.durationMs);
  return {
    version: 1,
    aspect: input.aspect,
    fps: TIMELINE_FPS,
    look: input.look ?? 'default',
    audio: {},
    aroll: [aroll],
    broll: [],
    ...(words.length ? { captions: { styleId: input.captionStyleId ?? 'default', words } } : {}),
    overlays: [],
  };
}

/** Adds another avatar take at the end of an existing timeline (e.g. a second scene). */
export function appendAvatarTake(
  timeline: TimelineV1,
  take: { takeKey: string; durationMs: number; words: WordTiming[]; faceBox?: FaceBox },
): TimelineV1 {
  const end = timeline.aroll.reduce((m, a) => Math.max(m, a.atMs + (a.srcOutMs - a.srcInMs)), 0);
  const entry = avatarArollEntry({
    id: `avatar-${timeline.aroll.length + 1}`,
    takeKey: take.takeKey,
    durationMs: take.durationMs,
    atMs: end,
    faceBox: take.faceBox,
  });
  const words = captionWords(take.words, entry.atMs, take.durationMs);
  const captions = timeline.captions
    ? { ...timeline.captions, words: [...timeline.captions.words, ...words] }
    : words.length
      ? { styleId: 'default', words }
      : undefined;
  return { ...timeline, aroll: [...timeline.aroll, entry], ...(captions ? { captions } : {}) };
}
