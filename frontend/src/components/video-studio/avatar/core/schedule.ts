/**
 * Viseme timing: words with times → a viseme track, then the blended mouth at any moment.
 */
import type { MouthShape, Viseme, VisemeKey, WordTiming } from './types';
import { VISEME_SHAPES, isVowel, wordToVisemes, type VisemeUnit } from './visemes';

/** Shortest viseme a viewer can see at 30 fps (~1.5 frames). */
export const MIN_VISEME_MS = 45;
/** Crossfade between neighbouring visemes (coarticulation). */
export const BLEND_MS = 70;

/** Keeps the units that fit in `durationMs`: vowels first, then closures, then the rest. */
function fitUnits(units: VisemeUnit[], durationMs: number): VisemeUnit[] {
  const max = Math.max(1, Math.floor(durationMs / MIN_VISEME_MS));
  if (units.length <= max) return units;
  const rank = (u: VisemeUnit) => (isVowel(u.viseme) ? 0 : u.viseme === 'PP' || u.viseme === 'FF' ? 1 : 2);
  const keep = units
    .map((u, i) => ({ u, i }))
    .sort((a, b) => rank(a.u) - rank(b.u) || a.i - b.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.u);
  return keep;
}

/** Spreads each word's visemes over its time window, in proportion to their weights. */
export function buildVisemeTrack(words: WordTiming[]): VisemeKey[] {
  const track: VisemeKey[] = [];
  for (const w of words) {
    const dur = w.endMs - w.startMs;
    if (!(dur > 0)) continue;
    const units = fitUnits(wordToVisemes(w.text), dur);
    if (units.length === 0) continue;
    const total = units.reduce((a, u) => a + u.weight, 0);
    let t = w.startMs;
    units.forEach((u, i) => {
      const end = i === units.length - 1 ? w.endMs : t + (dur * u.weight) / total;
      const prev = track[track.length - 1];
      if (prev && prev.viseme === u.viseme && Math.abs(prev.endMs - t) < 1) prev.endMs = end;
      else track.push({ viseme: u.viseme, startMs: t, endMs: end });
      t = end;
    });
  }
  return track;
}

/** Index of the last key starting at or before `t` (binary search), or -1. */
function keyIndexAt(track: VisemeKey[], t: number): number {
  let lo = 0;
  let hi = track.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (track[mid].startMs <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const ADJACENT_MS = 20;

/**
 * Viseme weights at `t`. Inside a key the mouth crossfades into the next key over `blendMs`; from and
 * into silence it eases open / closed over the same time. Weights sum to ≤ 1 (the rest is "sil").
 */
export function sampleVisemes(track: VisemeKey[], t: number, blendMs = BLEND_MS): Partial<Record<Viseme, number>> {
  const out: Partial<Record<Viseme, number>> = {};
  const add = (v: Viseme, w: number) => {
    if (w <= 0) return;
    out[v] = (out[v] ?? 0) + w;
  };
  const i = keyIndexAt(track, t);
  const h = blendMs / 2;
  if (i < 0) {
    // Before the first key: ease into it.
    const first = track[0];
    if (first && first.startMs - t < h) add(first.viseme, 1 - (first.startMs - t) / h);
    return out;
  }
  const k = track[i];
  const next = track[i + 1];
  const prev = track[i - 1];
  if (t >= k.endMs) {
    // In a gap after key i: release it, and ease into the next one.
    const release = 1 - (t - k.endMs) / h;
    const attack = next ? 1 - (next.startMs - t) / h : 0;
    add(k.viseme, Math.max(0, Math.min(1, release)));
    if (attack > 0) add(next.viseme, Math.min(1, attack));
    return normalise(out);
  }
  let wCur = 1;
  if (next && next.startMs - k.endMs < ADJACENT_MS && t > k.endMs - h) {
    const a = Math.min(0.5, (t - (k.endMs - h)) / (2 * h));
    add(next.viseme, a);
    wCur -= a;
  }
  // (Release into silence is handled in the gap branch above.)
  if (prev && k.startMs - prev.endMs < ADJACENT_MS && t < k.startMs + h) {
    const a = Math.min(0.5, (k.startMs + h - t) / (2 * h));
    add(prev.viseme, a);
    wCur -= a;
  } else if ((!prev || k.startMs - prev.endMs >= ADJACENT_MS) && t < k.startMs + h) {
    // Attack from silence: the first half of the ramp happened before startMs.
    wCur *= Math.min(1, 0.5 + (t - k.startMs) / (2 * h));
  }
  add(k.viseme, Math.max(0, wCur));
  return normalise(out);
}

function normalise(w: Partial<Record<Viseme, number>>): Partial<Record<Viseme, number>> {
  const sum = Object.values(w).reduce((a, b) => a + (b ?? 0), 0);
  if (sum <= 1) return w;
  const out: Partial<Record<Viseme, number>> = {};
  for (const [k, v] of Object.entries(w)) out[k as Viseme] = (v ?? 0) / sum;
  return out;
}

/** Weighted mix of the viseme mouth shapes. */
export function mouthFromVisemes(weights: Partial<Record<Viseme, number>>): MouthShape {
  const m: MouthShape = { open: 0, wide: 0, round: 0, closed: 0, teeth: 0, tongue: 0 };
  for (const [v, w] of Object.entries(weights)) {
    const s = VISEME_SHAPES[v as Viseme];
    if (!s || !w) continue;
    m.open += s.open * w;
    m.wide += s.wide * w;
    m.round += s.round * w;
    m.closed += s.closed * w;
    m.teeth += s.teeth * w;
    m.tongue += s.tongue * w;
  }
  return m;
}

/**
 * Energy envelope of mono PCM, one value per `stepMs`, scaled so the loud parts reach 1 (95th
 * percentile) and lightly smoothed. The fallback lip sync when a voice has no timings.
 */
export function envelopeFromSamples(samples: Float32Array, sampleRate: number, stepMs = 10): number[] {
  const step = Math.max(1, Math.round((sampleRate * stepMs) / 1000));
  const rms: number[] = [];
  for (let i = 0; i < samples.length; i += step) {
    let acc = 0;
    const end = Math.min(samples.length, i + step);
    for (let j = i; j < end; j += 1) acc += samples[j] * samples[j];
    rms.push(Math.sqrt(acc / (end - i)));
  }
  const sorted = [...rms].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
  if (p95 <= 1e-6) return rms.map(() => 0);
  const gate = p95 * 0.08; // breath and room noise stay closed
  const scaled = rms.map((r) => (r < gate ? 0 : Math.min(1, r / p95)));
  return scaled.map((v, i) => {
    const a = scaled[i - 1] ?? v;
    const b = scaled[i + 1] ?? v;
    return (a + 2 * v + b) / 4;
  });
}

export function sampleEnvelope(env: number[], stepMs: number, t: number): number {
  if (env.length === 0) return 0;
  const x = t / stepMs;
  const i = Math.floor(x);
  if (i < 0) return 0;
  if (i >= env.length - 1) return env[env.length - 1] ?? 0;
  const f = x - i;
  return env[i] * (1 - f) + env[i + 1] * f;
}

export function mouthFromEnergy(e: number): MouthShape {
  return { open: 0.75 * e, wide: 0.25 * e, round: 0.1 * e, closed: 0, teeth: 0.3 * e, tongue: 0 };
}
