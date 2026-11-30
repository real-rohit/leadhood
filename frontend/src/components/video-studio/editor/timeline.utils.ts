/**
 * Pure helpers for the editor and the preview: snapping, what is on screen at a time,
 * caption lines, and the CSS the preview uses for looks, motion and transitions.
 * No React here, so the tests can import it.
 */
import {
  arollEndMs,
  clipSpeed,
  type ArollClip,
  type BrollClip,
  type CaptionWord,
  type Overlay,
  type Timeline,
} from './timeline.types';
import type { ClipRef } from './timelineReducer';

/* --------------------------------- snapping -------------------------------- */

/** Edges other items can snap to: 0, the playhead and every clip edge except the dragged one's. */
export function snapPoints(
  t: Timeline,
  playheadMs: number,
  exclude?: ClipRef | null,
): number[] {
  const pts = new Set<number>([0, Math.round(playheadMs)]);
  for (const c of t.aroll) {
    if (exclude?.track === 'aroll' && exclude.id === c.id) continue;
    pts.add(c.atMs);
    pts.add(arollEndMs(c));
  }
  for (const c of t.broll) {
    if (exclude?.track === 'broll' && exclude.id === c.id) continue;
    pts.add(c.atMs);
    pts.add(c.atMs + c.durMs);
  }
  t.overlays.forEach((o, i) => {
    if (exclude?.track === 'overlays' && exclude.index === i) return;
    pts.add(o.atMs);
    pts.add(o.atMs + o.durMs);
  });
  return [...pts].sort((a, b) => a - b);
}

/** The nearest point within `thresholdMs`, else the value itself. */
export function snapMs(
  value: number,
  points: number[],
  thresholdMs: number,
): { value: number; snapped: boolean } {
  let best = value;
  let bestDist = thresholdMs + 1;
  for (const p of points) {
    const d = Math.abs(p - value);
    if (d <= thresholdMs && d < bestDist) {
      best = p;
      bestDist = d;
    }
  }
  return { value: best, snapped: bestDist <= thresholdMs };
}

/**
 * Snap a moved item of length `durMs` that would start at `startMs`: either its start
 * or its end may land on a point, whichever is closer.
 */
export function snapRange(
  startMs: number,
  durMs: number,
  points: number[],
  thresholdMs: number,
): number {
  const s = snapMs(startMs, points, thresholdMs);
  const e = snapMs(startMs + durMs, points, thresholdMs);
  if (!s.snapped && !e.snapped) return startMs;
  if (
    s.snapped &&
    (!e.snapped ||
      Math.abs(s.value - startMs) <= Math.abs(e.value - startMs - durMs))
  )
    return s.value;
  return e.value - durMs;
}

/* ------------------------------ what is on screen ----------------------------- */

/** The A-roll clip playing at `ms` (the later one wins if two overlap), with the time inside the take. */
export function arollAt(
  t: Timeline,
  ms: number,
): { clip: ArollClip; srcMs: number } | null {
  let hit: ArollClip | null = null;
  for (const c of t.aroll)
    if (ms >= c.atMs && ms < arollEndMs(c) && (!hit || c.atMs >= hit.atMs))
      hit = c;
  return hit
    ? { clip: hit, srcMs: Math.round(hit.srcInMs + (ms - hit.atMs) * clipSpeed(hit)) }
    : null;
}

/** B-roll clips showing at `ms`, in layer order (later in the list draws on top). */
export function brollAt(t: Timeline, ms: number): BrollClip[] {
  return t.broll.filter((c) => ms >= c.atMs && ms < c.atMs + c.durMs);
}

export function overlaysAt(
  t: Timeline,
  ms: number,
): { overlay: Overlay; index: number }[] {
  return t.overlays
    .map((overlay, index) => ({ overlay, index }))
    .filter(({ overlay: o }) => ms >= o.atMs && ms < o.atMs + o.durMs);
}

/** The A-roll clip, B-roll clip or overlay under `ms` on a given track, for split-at-playhead. */
export function refAt(
  t: Timeline,
  track: ClipRef['track'],
  ms: number,
): ClipRef | null {
  if (track === 'aroll') {
    const hit = arollAt(t, ms);
    return hit ? { track, id: hit.clip.id } : null;
  }
  if (track === 'broll') {
    const hits = brollAt(t, ms);
    return hits.length ? { track, id: hits[hits.length - 1].id } : null;
  }
  if (track === 'overlays') {
    const hits = overlaysAt(t, ms);
    return hits.length ? { track, index: hits[hits.length - 1].index } : null;
  }
  const i = (t.captions?.words ?? []).findIndex(
    (w) => ms >= w.startMs && ms < w.endMs,
  );
  return i >= 0 ? { track, index: i } : null;
}

/* --------------------------------- captions --------------------------------- */

export interface CaptionLine {
  words: { word: CaptionWord; index: number }[];
  startMs: number;
  endMs: number;
}

/** Group words into short lines: at most `maxWords`, broken where speech pauses for `gapMs`. */
export function captionLines(
  words: CaptionWord[],
  maxWords = 4,
  gapMs = 600,
): CaptionLine[] {
  const lines: CaptionLine[] = [];
  let cur: CaptionLine | null = null;
  words
    .map((word, index) => ({ word, index }))
    .sort((a, b) => a.word.startMs - b.word.startMs)
    .forEach((w) => {
      if (
        !cur ||
        cur.words.length >= maxWords ||
        w.word.startMs - cur.endMs > gapMs
      ) {
        cur = { words: [], startMs: w.word.startMs, endMs: w.word.endMs };
        lines.push(cur);
      }
      cur.words.push(w);
      cur.endMs = Math.max(cur.endMs, w.word.endMs);
    });
  return lines;
}

/** The caption line on screen at `ms`. A line stays up through short pauses until the next one starts. */
export function captionLineAt(
  lines: CaptionLine[],
  ms: number,
  holdMs = 400,
): CaptionLine | null {
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const nextStart = lines[i + 1]?.startMs ?? Number.POSITIVE_INFINITY;
    if (ms >= l.startMs && ms < Math.min(l.endMs + holdMs, nextStart)) return l;
  }
  return null;
}

/** Plain text of the words, one space apart (for the edit box). */
export const wordsToText = (words: CaptionWord[]) =>
  words.map((w) => w.text).join(' ');

/**
 * Re-time edited caption text onto the old words: the same number of words keeps every
 * timing; otherwise the new words share the old span evenly.
 */
export function textToWords(text: string, old: CaptionWord[]): CaptionWord[] {
  const parts = text.split(/\s+/).filter(Boolean);
  if (!parts.length) return [];
  if (parts.length === old.length)
    return old.map((w, i) => ({ ...w, text: parts[i] }));
  const start = old.length ? Math.min(...old.map((w) => w.startMs)) : 0;
  const end = old.length
    ? Math.max(...old.map((w) => w.endMs))
    : parts.length * 400;
  const step = (end - start) / parts.length;
  return parts.map((p, i) => ({
    text: p,
    startMs: Math.round(start + i * step),
    endMs: Math.round(start + (i + 1) * step),
  }));
}

/* ------------------------------ preview styling ------------------------------ */

/** CSS filter for a look preset at an intensity (0 = no change). A close preview of the render grade. */
export function lookFilter(preset: string, intensity: number): string {
  const i = Math.max(0, Math.min(1, intensity));
  const f = (n: number) => +n.toFixed(3);
  switch (preset) {
    case 'warm':
      return `sepia(${f(0.3 * i)}) saturate(${f(1 + 0.25 * i)}) brightness(${f(1 + 0.04 * i)})`;
    case 'cool':
      return `hue-rotate(${f(-12 * i)}deg) saturate(${f(1 - 0.1 * i)}) brightness(${f(1 + 0.03 * i)})`;
    case 'vivid':
      return `saturate(${f(1 + 0.6 * i)}) contrast(${f(1 + 0.12 * i)})`;
    case 'cinematic':
      return `contrast(${f(1 + 0.2 * i)}) saturate(${f(1 - 0.2 * i)}) sepia(${f(0.12 * i)}) brightness(${f(1 - 0.04 * i)})`;
    case 'mono':
      return `grayscale(${f(i)}) contrast(${f(1 + 0.15 * i)})`;
    default:
      return `contrast(${f(1 + 0.05 * i)}) saturate(${f(1 + 0.05 * i)})`;
  }
}

export const TRANSITION_MS = 350;

/** Transform + opacity for a B-roll clip at `ms`: Ken Burns / pan motion plus its in-transition. */
export function brollStyle(
  c: BrollClip,
  ms: number,
): { transform: string; opacity: number } {
  const local = Math.max(0, ms - c.atMs);
  const p = c.durMs > 0 ? Math.min(1, local / c.durMs) : 0;
  let scale = 1;
  let tx = 0;
  switch (c.motion) {
    case 'kenburns_in':
      scale = 1 + 0.15 * p;
      break;
    case 'kenburns_out':
      scale = 1.15 - 0.15 * p;
      break;
    case 'pan_left':
      scale = 1.12;
      tx = 4 - 8 * p;
      break;
    case 'pan_right':
      scale = 1.12;
      tx = -4 + 8 * p;
      break;
    default:
      break;
  }
  let opacity = 1;
  let slide = 0;
  const tIn = Math.min(1, local / TRANSITION_MS);
  const ease = 1 - (1 - tIn) * (1 - tIn);
  if (c.transition === 'fade') {
    const outLeft = c.atMs + c.durMs - ms;
    opacity = Math.min(ease, Math.min(1, outLeft / TRANSITION_MS));
  } else if (c.transition === 'slide') {
    slide = (1 - ease) * 100;
  } else if (c.transition === 'zoom') {
    scale *= 1 + 0.3 * (1 - ease);
    opacity = ease;
  }
  const f = (n: number) => +n.toFixed(3);
  return {
    transform: `translateX(${f(slide + tx)}%) scale(${f(scale)})`,
    opacity: f(Math.max(0, opacity)),
  };
}

/** object-position that keeps the face in frame when a take is cropped to another shape. */
export function facePosition(c: ArollClip): string {
  if (!c.faceBox) return '50% 50%';
  const cx = (c.faceBox.x + c.faceBox.w / 2) * 100;
  const cy = (c.faceBox.y + c.faceBox.h / 2) * 100;
  return `${cx.toFixed(1)}% ${cy.toFixed(1)}%`;
}

/** 83_450 → "1:23.4" */
export function formatMs(ms: number, withTenths = true): string {
  const total = Math.max(0, ms) / 1000;
  const m = Math.floor(total / 60);
  const s = total - m * 60;
  const sec = withTenths
    ? s.toFixed(1).padStart(4, '0')
    : String(Math.floor(s)).padStart(2, '0');
  return `${m}:${sec}`;
}

/** Snap a time to the 30 fps frame grid. */
export const toFrameMs = (ms: number, fps = 30) =>
  Math.round((Math.round((ms * fps) / 1000) * 1000) / fps);
