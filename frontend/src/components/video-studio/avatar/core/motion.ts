/**
 * Life on top of the lips: blinks, head motion and simple gestures. Everything is seeded, so the same
 * take renders the same on every device and on every re-render.
 */
import type { BlinkEvent, GestureEvent, GestureKind, HeadPose, WordTiming } from './types';

/** Small fast seeded PRNG (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed from text, so one script always gets the same blinks. */
export function seedFromText(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const BLINK_MIN_GAP_MS = 2200;
export const BLINK_MAX_GAP_MS = 5500;

/** Natural blinks: every 2.2–5.5 s, 120–180 ms long, sometimes a quick double blink. */
export function buildBlinks(durationMs: number, seed: number): BlinkEvent[] {
  const rnd = prng(seed ^ 0xb1);
  const out: BlinkEvent[] = [];
  let t = 400 + rnd() * 1100;
  while (t < durationMs) {
    const d = 120 + rnd() * 60;
    out.push({ startMs: t, durationMs: d });
    if (rnd() < 0.15 && t + d + 250 < durationMs) {
      const d2 = 110 + rnd() * 40;
      out.push({ startMs: t + d + 120, durationMs: d2 });
      t += d + 120 + d2;
    }
    t += BLINK_MIN_GAP_MS + rnd() * (BLINK_MAX_GAP_MS - BLINK_MIN_GAP_MS);
  }
  return out;
}

/** 0 = open, 1 = closed. Lids close fast (40%) and open a little slower (60%). */
export function blinkAmount(blinks: BlinkEvent[], t: number): number {
  for (const b of blinks) {
    if (t < b.startMs) break;
    const p = (t - b.startMs) / b.durationMs;
    if (p >= 0 && p <= 1) return p < 0.4 ? p / 0.4 : (1 - p) / 0.6;
  }
  return 0;
}

const smooth = (x: number) => {
  const c = Math.max(0, Math.min(1, x));
  return c * c * (3 - 2 * c);
};

/** Ease in over the first quarter, hold, ease out over the last quarter. */
export function gestureEnvelope(p: number): number {
  if (p <= 0 || p >= 1) return 0;
  if (p < 0.25) return smooth(p / 0.25);
  if (p > 0.75) return smooth((1 - p) / 0.25);
  return 1;
}

const POINT_WORDS = /^(this|these|here|see|look|yeh|ye|yahan|dekhiye|dekho|ये|यह|यहाँ|देखिए)$/i;
const clean = (w: string) => w.replace(/[^\p{L}\p{N}]/gu, '');

/**
 * Gestures from the script: a wave hello, nods on stressed words, brows up on questions, a head tilt
 * at commas, open palms at new sentences and a point on "this / here / dekhiye".
 */
export function buildGestures(words: WordTiming[], durationMs: number, seed: number): GestureEvent[] {
  const rnd = prng(seed ^ 0x9e);
  const out: GestureEvent[] = [];
  const last: Partial<Record<GestureKind, number>> = {};
  const push = (kind: GestureKind, startMs: number, endMs: number, strength: number, gapMs: number) => {
    if (last[kind] !== undefined && startMs - (last[kind] as number) < gapMs) return;
    const s = Math.max(0, startMs);
    const e = Math.min(durationMs, endMs);
    if (e - s < 120) return;
    out.push({ kind, startMs: s, endMs: e, strength });
    last[kind] = s;
  };
  if (words[0] && words[0].startMs < 800) push('wave', 0, 1400, 1, 0);
  words.forEach((w, i) => {
    const prevText = words[i - 1]?.text ?? '';
    const sentenceStart = i > 0 && /[.!?।]$/.test(prevText);
    const bare = clean(w.text);
    const stressed = bare.length >= 7 || /!$/.test(w.text) || /\d/.test(bare) || sentenceStart;
    if (stressed) push('nod', w.startMs - 80, w.startMs + 420, 0.6 + rnd() * 0.4, 1500);
    if (/\?$/.test(w.text)) push('browRaise', w.startMs - 200, w.endMs + 300, 1, 800);
    if (/[,;]$/.test(w.text)) push('tilt', w.endMs, w.endMs + 600, 0.7, 2500);
    if (sentenceStart) push('open', w.startMs, w.startMs + 1500, 0.8, 4000);
    if (POINT_WORDS.test(bare)) push('point', w.startMs - 100, w.startMs + 900, 1, 4000);
  });
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** Strength of each gesture kind at `t` (0..1). */
export function gestureLevels(events: GestureEvent[], t: number): Record<GestureKind, number> {
  const lv: Record<GestureKind, number> = { wave: 0, point: 0, open: 0, nod: 0, browRaise: 0, tilt: 0 };
  for (const e of events) {
    if (t < e.startMs) break;
    if (t > e.endMs) continue;
    const v = gestureEnvelope((t - e.startMs) / (e.endMs - e.startMs)) * e.strength;
    if (v > lv[e.kind]) lv[e.kind] = v;
  }
  return lv;
}

/** Phase 0..1 inside the running nod (for a down-and-up curve), or -1. */
function nodPhase(events: GestureEvent[], t: number): { p: number; s: number } | null {
  for (const e of events) {
    if (e.kind !== 'nod') continue;
    if (t >= e.startMs && t <= e.endMs) return { p: (t - e.startMs) / (e.endMs - e.startMs), s: e.strength };
  }
  return null;
}

export const MAX_HEAD_YAW = 0.09;

/** Idle sway (a few slow sines), a little talking bob, nods and tilts. Radians. */
export function headPose(t: number, seed: number, speaking: boolean, events: GestureEvent[]): HeadPose {
  const r = prng(seed ^ 0x4d);
  const ph = [r(), r(), r(), r(), r()].map((x) => x * Math.PI * 2);
  const TAU = Math.PI * 2;
  let yaw = 0.035 * Math.sin((TAU * t) / 4100 + ph[0]) + 0.015 * Math.sin((TAU * t) / 1700 + ph[1]);
  let pitch = 0.02 * Math.sin((TAU * t) / 3300 + ph[2]);
  let roll = 0.02 * Math.sin((TAU * t) / 5300 + ph[3]);
  if (speaking) pitch += 0.012 * Math.sin((TAU * t) / 600 + ph[4]);
  const nod = nodPhase(events, t);
  if (nod) pitch += 0.09 * nod.s * Math.sin(Math.PI * nod.p) * Math.cos(Math.PI * nod.p * 0.5);
  const lv = gestureLevels(events, t);
  roll += 0.06 * lv.tilt;
  yaw += 0.02 * lv.point;
  yaw = Math.max(-MAX_HEAD_YAW, Math.min(MAX_HEAD_YAW, yaw));
  return { yaw, pitch, roll };
}
