/**
 * Pure helpers for the review layer of the editor: waveform slices, comment marker lanes,
 * safe zones on the preview and frame pins. No React, so tests import them directly.
 */
import type { Aspect } from './timeline.types';

/* --------------------------------- waveform -------------------------------- */

/**
 * Peaks for one stretch of a source: `peaks` cover the whole source (`sourceMs` long, values
 * -1..1 or 0..1); returns `buckets` values 0..1 (the loudest sample in each bucket) for
 * `fromMs`..`toMs`. A stretch past the end wraps round (music loops under a long video).
 */
export function slicePeaks(
  peaks: ArrayLike<number>,
  sourceMs: number,
  fromMs: number,
  toMs: number,
  buckets: number,
  loop = false,
): number[] {
  const n = peaks.length;
  const out: number[] = [];
  if (!n || sourceMs <= 0 || buckets <= 0 || toMs <= fromMs) return out;
  const msPerPeak = sourceMs / n;
  const span = (toMs - fromMs) / buckets;
  for (let b = 0; b < buckets; b++) {
    const a = fromMs + b * span;
    const i0 = Math.floor(a / msPerPeak);
    const i1 = Math.max(i0 + 1, Math.floor((a + span) / msPerPeak));
    let max = 0;
    for (let i = i0; i < i1; i++) {
      let j = i;
      if (j >= n || j < 0) {
        if (!loop) continue;
        j = ((j % n) + n) % n;
      }
      const v = Math.abs(peaks[j]);
      if (v > max) max = v;
    }
    out.push(Math.min(1, max));
  }
  return out;
}

/** Fake but stable peaks for demo data and tests (a talking-voice shape). */
export function syntheticPeaks(seed: string, count = 800, speech = true): number[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rnd = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const word = speech ? Math.max(0, Math.sin(i / 7)) : 0.6 + 0.4 * Math.sin(i / 23);
    out.push(Math.min(1, 0.08 + word * (0.5 + rnd() * 0.5)));
  }
  return out;
}

/* ------------------------------ comment markers ----------------------------- */

export interface MarkerSpan {
  id: string;
  startMs: number;
  endMs: number;
}

/** Marker width on the timeline for a comment at one moment (no range). */
export const POINT_COMMENT_MS = 400;

/** Lane per comment so overlapping ranges sit one under the other; at most `maxLanes` lanes. */
export function markerLanes(spans: MarkerSpan[], maxLanes = 3): { lane: Map<string, number>; count: number } {
  const ends: number[] = [];
  const lane = new Map<string, number>();
  [...spans]
    .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id))
    .forEach((s) => {
      const end = Math.max(s.endMs, s.startMs + POINT_COMMENT_MS);
      let i = ends.findIndex((e) => e <= s.startMs);
      if (i < 0) i = ends.length < maxLanes ? ends.push(0) - 1 : ends.indexOf(Math.min(...ends));
      ends[i] = Math.max(ends[i] ?? 0, end);
      lane.set(s.id, i);
    });
  return { lane, count: Math.max(1, ends.length) };
}

/** A drag on the comments row → a range, ordered and clamped; a tiny drag is one moment. */
export function rangeFromDrag(aMs: number, bMs: number, durMs: number, minMs = 300): { startMs: number; endMs: number } {
  const lo = Math.max(0, Math.min(aMs, bMs, durMs));
  const hi = Math.max(0, Math.min(Math.max(aMs, bMs), durMs));
  const startMs = Math.round(lo);
  if (hi - lo < minMs) return { startMs, endMs: startMs };
  return { startMs, endMs: Math.round(hi) };
}

/** Is a comment on screen at `ms` (a moment comment shows for half a second)? */
export function commentAt(c: MarkerSpan, ms: number): boolean {
  const end = Math.max(c.endMs, c.startMs + 500);
  return ms >= c.startMs && ms <= end;
}

/* --------------------------------- safe zones ------------------------------- */

export interface SafeZone {
  /** i18n key of the label. */
  key: 'top' | 'bottom' | 'side';
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Parts of the frame that app UI covers on phones, as fractions 0–1 of the frame
 * (research §5, platform specs): Reels / Shorts top bar, the bottom 220 px of 1920 that
 * captions and the post text cover, and the like / comment / share column on the right.
 * Square and wide videos only keep the bottom band.
 */
export function safeZones(aspect: Aspect): SafeZone[] {
  const bottom = 220 / 1920;
  if (aspect !== '9:16') return [{ key: 'bottom', x: 0, y: 1 - bottom * 1.2, w: 1, h: bottom * 1.2 }];
  return [
    { key: 'top', x: 0, y: 0, w: 1, h: 250 / 1920 },
    { key: 'bottom', x: 0, y: 1 - bottom, w: 1, h: bottom },
    { key: 'side', x: 1 - 160 / 1080, y: 0.45, w: 160 / 1080, h: 1 - 0.45 - bottom },
  ];
}

/** Where a click landed on an element, as 0–1 fractions (clamped). */
export function framePoint(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }) {
  const clamp = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
  return {
    x: clamp(rect.width ? (clientX - rect.left) / rect.width : 0),
    y: clamp(rect.height ? (clientY - rect.top) / rect.height : 0),
  };
}
