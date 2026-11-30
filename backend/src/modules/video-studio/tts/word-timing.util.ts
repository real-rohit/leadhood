import type { StudioTtsWord } from './tts-provider.interface.js';

/**
 * Caption word times for a voice that sends none (Gemini TTS). Two steps, both keep the script's
 * own words (spelling, punctuation) and only move the times:
 * 1. pauseAlignedWordTimings: the real pauses in the audio (ffmpeg silencedetect) carry the
 *    phrase breaks (words ending in . , ! ? । ; :), the words of a phrase share its spoken time by
 *    length. Free, no AI.
 * 2. alignToHeard: a transcription of the narration (real word times) is matched word by word;
 *    words it did not hear get times between their matched neighbours.
 */

export interface Silence {
  startMs: number;
  endMs: number;
}

/** Silences from ffmpeg `silencedetect` output (stderr). */
export function parseSilences(log: string, durationMs: number): Silence[] {
  const starts = [...String(log ?? '').matchAll(/silence_start: (-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1]) * 1000));
  const ends = [...String(log ?? '').matchAll(/silence_end: ([\d.]+)/g)].map((m) => Number(m[1]) * 1000);
  const out: Silence[] = [];
  starts.forEach((s, i) => {
    const e = ends[i] ?? durationMs;
    if (Number.isFinite(s) && Number.isFinite(e) && e > s) out.push({ startMs: Math.round(s), endMs: Math.round(Math.min(e, durationMs)) });
  });
  return out;
}

const PHRASE_END = /[.!?।,;:]["')\]]*$/;
const weightOf = (w: string) => Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length);

/** Words spread over [from, to] by length. */
function spread(words: string[], from: number, to: number): StudioTtsWord[] {
  const weights = words.map(weightOf);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const out: StudioTtsWord[] = [];
  let at = from;
  words.forEach((w, i) => {
    const end = i === words.length - 1 ? to : at + ((to - from) * weights[i]) / total;
    out.push({ text: w, startMs: Math.round(at), endMs: Math.round(Math.max(at + 1, end)) });
    at = end;
  });
  return out;
}

/**
 * Word times that follow the audio's pauses. Leading / trailing silence is skipped; each phrase
 * break is matched to the nearest unused pause (within 1.5 s of where the length estimate puts
 * it); words of a phrase share the speech between its pauses by length.
 */
export function pauseAlignedWordTimings(text: string, durationMs: number, silences: Silence[]): StudioTtsWord[] {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  if (!words.length || durationMs <= 0) return [];
  const sil = [...(silences ?? [])].sort((a, b) => a.startMs - b.startMs);
  // Speech starts after a leading silence and ends before a trailing one.
  let from = 0;
  let to = durationMs;
  if (sil[0] && sil[0].startMs <= 50) from = Math.min(sil[0].endMs, durationMs - 1);
  const last = sil[sil.length - 1];
  if (last && last.endMs >= durationMs - 50 && last.startMs > from) to = last.startMs;
  const inner = sil.filter((s) => s.startMs > from + 50 && s.endMs < to - 50);

  // Phrases: split after punctuation.
  const phrases: string[][] = [];
  let cur: string[] = [];
  for (const w of words) {
    cur.push(w);
    if (PHRASE_END.test(w)) {
      phrases.push(cur);
      cur = [];
    }
  }
  if (cur.length) phrases.push(cur);
  if (phrases.length === 1 || !inner.length) return spread(words, from, to);

  // Where each break would fall by length (on speech time only), snapped to a pause.
  const total = words.reduce((a, w) => a + weightOf(w), 0);
  const pauseMs = inner.reduce((a, s) => a + (s.endMs - s.startMs), 0);
  const speechMs = Math.max(1, to - from - pauseMs);
  const used = new Set<number>();
  const cuts: Array<Silence | null> = [];
  let acc = 0;
  for (let i = 0; i < phrases.length - 1; i++) {
    acc += phrases[i].reduce((a, w) => a + weightOf(w), 0);
    const guess = from + (speechMs * acc) / total + pauseMs * ((i + 1) / phrases.length);
    let best = -1;
    let bestGap = Infinity;
    inner.forEach((s, k) => {
      if (used.has(k)) return;
      const prev = cuts.filter(Boolean).pop() as Silence | undefined;
      if (prev && s.startMs <= prev.startMs) return;
      const gap = Math.abs((s.startMs + s.endMs) / 2 - guess);
      if (gap < bestGap) {
        bestGap = gap;
        best = k;
      }
    });
    if (best >= 0 && bestGap <= 1500) {
      used.add(best);
      cuts.push(inner[best]);
    } else cuts.push(null);
  }

  // Phrases between their pauses; a break without a pause is shared by length.
  const out: StudioTtsWord[] = [];
  let i = 0;
  let start = from;
  while (i < phrases.length) {
    // Join phrases up to the next break that has a pause.
    let j = i;
    while (j < phrases.length - 1 && !cuts[j]) j++;
    const group = phrases.slice(i, j + 1).flat();
    const end = j < phrases.length - 1 ? (cuts[j] as Silence).startMs : to;
    out.push(...spread(group, start, Math.max(start + group.length, end)));
    start = j < phrases.length - 1 ? (cuts[j] as Silence).endMs : to;
    i = j + 1;
  }
  return out;
}

/** The least time a word takes to say: 70 ms, plus 25 ms a letter after the second. */
const minSpokenMs = (normalized: string) => 70 + Math.max(0, normalized.length - 2) * 25;

const norm = (w: string) =>
  String(w ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');

/**
 * The script's words with the times a transcription heard. Words are matched in order (a heard
 * word up to 4 ahead); a script word without a match gets times between its matched neighbours.
 * Returns null when fewer than half the words match (the estimate is kept then).
 */
export function alignToHeard(
  script: StudioTtsWord[],
  heard: Array<{ w: string; start: number; end: number }>,
  durationMs: number,
): StudioTtsWord[] | null {
  if (!script.length || !heard?.length) return null;
  const h = heard.map((x) => ({ n: norm(x.w), s: Math.round(x.start * 1000), e: Math.round(x.end * 1000) }));
  const times: Array<{ s: number; e: number } | null> = script.map(() => null);
  let k = 0;
  let matched = 0;
  script.forEach((w, i) => {
    const n = norm(w.text);
    if (!n) return;
    for (let j = k; j < Math.min(h.length, k + 5); j++) {
      const hn = h[j].n;
      // A heard time too short to say the word is a transcription glitch (often at the very end):
      // the word is then timed from its neighbours instead.
      if (h[j].e - h[j].s < minSpokenMs(n)) continue;
      if (hn && (hn === n || (n.length > 3 && (hn.startsWith(n) || n.startsWith(hn))))) {
        times[i] = { s: h[j].s, e: h[j].e };
        k = j + 1;
        matched += 1;
        return;
      }
    }
  });
  if (matched < script.length / 2) return null;
  // Fill the gaps between matched words, by length.
  const out: StudioTtsWord[] = script.map((w) => ({ ...w }));
  let i = 0;
  while (i < out.length) {
    if (times[i]) {
      out[i].startMs = times[i]!.s;
      out[i].endMs = Math.max(times[i]!.s + 1, times[i]!.e);
      i++;
      continue;
    }
    let j = i;
    while (j < out.length && !times[j]) j++;
    const from = i > 0 ? out[i - 1].endMs : 0;
    const to = j < out.length ? times[j]!.s : durationMs;
    const filled = spread(out.slice(i, j).map((x) => x.text), from, Math.max(from + (j - i), to));
    filled.forEach((f, q) => (out[i + q] = f));
    i = j;
  }
  // Times never go back.
  for (let q = 1; q < out.length; q++) {
    if (out[q].startMs < out[q - 1].startMs) out[q].startMs = out[q - 1].startMs;
    if (out[q].endMs <= out[q].startMs) out[q].endMs = out[q].startMs + 1;
  }
  return out;
}
