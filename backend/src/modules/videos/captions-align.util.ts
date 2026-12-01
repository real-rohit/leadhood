/**
 * Captions for HeyGen videos, pure parts: matching our script words to the word timings Gemini
 * heard (7.3), cutting them into on-screen chunks (6.3) and checking Gemini's answer (7.2).
 * The text shown is always the script's own spelling; only the timings come from the audio.
 */

export interface SpokenWord {
  w: string;
  start: number;
  end: number;
}

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface AlignResult {
  words: CaptionWord[];
  /** Share of script words that matched a spoken word (0..1). */
  matchRatio: number;
}

export const MAX_CAPTION_SECONDS = 90;
/** marketing_videos.template of a HeyGen video with captions over it. */
export const CAPTION_TEMPLATE = 'heygen_captions';

// ---------------------------------------------------------------- normalising

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

/** A few common Hinglish spelling variants that should count as the same word. */
const VARIANTS: Record<string, string> = {
  he: 'hai',
  hain: 'hai',
  hein: 'hai',
  kaa: 'ka',
  kii: 'ki',
  kee: 'ki',
  kae: 'ke',
  mein: 'me',
  main: 'me',
  mai: 'me',
  aur: 'or',
  our: 'or',
  nahi: 'nahin',
  nahee: 'nahin',
  yeh: 'ye',
  yah: 'ye',
  woh: 'wo',
  vo: 'wo',
  liyay: 'liye',
  saath: 'sath',
  bhee: 'bhi',
  aapko: 'apko',
  aap: 'ap',
  aapka: 'apka',
};

/** Lowercase, no punctuation, ASCII digits, Hinglish variants folded. Used for matching only. */
export function normalizeWord(raw: string): string {
  let s = String(raw || '').toLowerCase();
  s = s.replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
  // Keep letters (any script, incl. Devanagari marks) and digits.
  s = s.replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  // Elongated Latin vowels: "kaaa" -> "ka".
  s = s.replace(/([a-z])\1{2,}/g, '$1');
  return VARIANTS[s] ?? s;
}

/** Splits script text into display words (keeps their punctuation). */
export function scriptWords(text: string): string[] {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => /[\p{L}\p{N}]/u.test(w));
}

// ---------------------------------------------------------------- alignment

/**
 * Needleman–Wunsch over normalised words. Matched script words take the spoken word's timing;
 * unmatched ones between two matches share the gap evenly; leading/trailing ones are placed
 * evenly in the first/last 0.5 s.
 */
export function alignCaptionWords(
  scriptText: string,
  spoken: SpokenWord[],
  durationSeconds?: number,
): AlignResult {
  const script = scriptWords(scriptText);
  const heard = (spoken ?? []).filter((s) => s && Number.isFinite(s.start) && Number.isFinite(s.end));
  if (!script.length) return { words: [], matchRatio: 0 };
  if (!heard.length) {
    // Nothing to anchor on: spread the script over the video.
    const total = Math.max(1, durationSeconds ?? script.length * 0.4);
    return { words: spread(script, 0, total), matchRatio: 0 };
  }

  const a = script.map(normalizeWord);
  const b = heard.map((h) => normalizeWord(h.w));
  const n = a.length;
  const m = b.length;
  const MATCH = 2;
  const MISMATCH = -1;
  const GAP = -1;
  const score: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) score[i][0] = i * GAP;
  for (let j = 1; j <= m; j++) score[0][j] = j * GAP;
  const same = (x: string, y: string) => x !== '' && x === y;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const diag = score[i - 1][j - 1] + (same(a[i - 1], b[j - 1]) ? MATCH : MISMATCH);
      score[i][j] = Math.max(diag, score[i - 1][j] + GAP, score[i][j - 1] + GAP);
    }
  }
  // Trace back; remember which script index matched which spoken index.
  const matchOf = new Array<number>(n).fill(-1);
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const isMatch = same(a[i - 1], b[j - 1]);
    if (score[i][j] === score[i - 1][j - 1] + (isMatch ? MATCH : MISMATCH)) {
      if (isMatch) matchOf[i - 1] = j - 1;
      i--;
      j--;
    } else if (score[i][j] === score[i - 1][j] + GAP) i--;
    else j--;
  }

  const matched = matchOf.filter((x) => x >= 0).length;
  const matchRatio = Math.round((matched / n) * 1000) / 1000;
  const out: CaptionWord[] = new Array(n);
  const anchors: number[] = [];
  for (let k = 0; k < n; k++) {
    if (matchOf[k] >= 0) {
      const h = heard[matchOf[k]];
      out[k] = { text: script[k], start: h.start, end: Math.max(h.end, h.start + 0.05) };
      anchors.push(k);
    }
  }
  if (!anchors.length) {
    const first = heard[0].start;
    const last = heard[heard.length - 1].end;
    return { words: spread(script, first, Math.max(last, first + 0.5)), matchRatio: 0 };
  }

  // Before the first anchor: evenly inside the 0.5 s before it.
  const firstK = anchors[0];
  if (firstK > 0) {
    const end = out[firstK].start;
    const start = Math.max(0, end - 0.5);
    place(out, script, 0, firstK, start, end);
  }
  // After the last anchor: evenly inside the 0.5 s after it.
  const lastK = anchors[anchors.length - 1];
  if (lastK < n - 1) {
    const start = out[lastK].end;
    place(out, script, lastK + 1, n, start, start + 0.5);
  }
  // Between anchors: share the gap.
  for (let x = 0; x + 1 < anchors.length; x++) {
    const from = anchors[x];
    const to = anchors[x + 1];
    if (to - from > 1) place(out, script, from + 1, to, out[from].end, Math.max(out[to].start, out[from].end + 0.05));
  }
  return { words: monotonic(out), matchRatio };
}

function spread(script: string[], start: number, end: number): CaptionWord[] {
  const out: CaptionWord[] = new Array(script.length);
  place(out, script, 0, script.length, start, end);
  return out;
}

/** Fills out[from..to) evenly across [start, end]. */
function place(out: CaptionWord[], script: string[], from: number, to: number, start: number, end: number) {
  const count = to - from;
  const step = Math.max(0.05, (end - start) / count);
  for (let k = 0; k < count; k++) {
    const s = start + k * step;
    out[from + k] = { text: script[from + k], start: round2(s), end: round2(s + step) };
  }
}

/** Safety net: times never go backwards and every word lasts something. */
function monotonic(words: CaptionWord[]): CaptionWord[] {
  let prev = 0;
  return words.map((w) => {
    const start = Math.max(w.start, prev);
    const end = Math.max(w.end, start + 0.05);
    prev = start;
    return { text: w.text, start: round2(start), end: round2(end) };
  });
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------------------------------------------------------------- chunking

export type CaptionStyle = 'bold_pop' | 'clean_line' | 'karaoke';
export const CAPTION_STYLES: readonly CaptionStyle[] = ['bold_pop', 'clean_line', 'karaoke'];
export const CAPTION_POSITIONS = ['bottom', 'middle'] as const;
export type CaptionPosition = (typeof CAPTION_POSITIONS)[number];
export const CAPTION_CORNERS = ['top_right', 'top_left'] as const;
export type CaptionCorner = (typeof CAPTION_CORNERS)[number];

export interface CaptionChunk {
  words: CaptionWord[];
  /** When the chunk appears. */
  start: number;
  /** When it goes away: next chunk start, or at most 0.4 s after its last word. */
  end: number;
}

const PAUSE_BREAK = 0.6;
const SILENCE_GAP = 1.5;
const TAIL_SECONDS = 0.4;

/** Most words and most lines a chunk may have, by style (clean line is always one line). */
const LIMITS: Record<CaptionStyle, { words: number; lines: number }> = {
  bold_pop: { words: 3, lines: 2 },
  clean_line: { words: 8, lines: 1 },
  karaoke: { words: 14, lines: 2 },
};

/** Default characters that fit on one line when the caller doesn't know the frame. */
const DEFAULT_CHARS_PER_LINE = 24;

/**
 * Chunks: a new one after . ? ! (and Hindi danda), after a pause longer than 0.6 s, and when the
 * style's word / character limit is hit. A chunk stays up until the next starts, or 0.4 s after
 * its last word; a silence longer than 1.5 s leaves the screen empty.
 */
export function chunkCaptionWords(
  words: CaptionWord[],
  style: CaptionStyle,
  charsPerLine = DEFAULT_CHARS_PER_LINE,
): CaptionChunk[] {
  const lim = LIMITS[style];
  const maxChars = Math.max(8, Math.floor(lim.lines * charsPerLine * 0.9));
  const groups: CaptionWord[][] = [];
  let cur: CaptionWord[] = [];
  const chars = (g: CaptionWord[]) => g.reduce((t, w) => t + w.text.length + 1, 0);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = cur[cur.length - 1];
    if (
      prev &&
      (w.start - prev.end > PAUSE_BREAK ||
        cur.length >= lim.words ||
        chars(cur) + w.text.length > maxChars)
    ) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
    if (/[.?!।]["')\]]*$/.test(w.text)) {
      groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);

  return groups.map((g, i) => {
    const start = g[0].start;
    const last = g[g.length - 1].end;
    const next = groups[i + 1]?.[0].start;
    let end = last + TAIL_SECONDS;
    if (next !== undefined && next - last <= SILENCE_GAP) end = next;
    else if (next !== undefined) end = Math.min(end, next);
    return { words: g, start: round2(start), end: round2(Math.max(end, last)) };
  });
}

// ---------------------------------------------------------------- Gemini answer check

/**
 * True when Gemini's timings are usable: times go up, end > start, the last word ends within
 * 0.5 s of the video, and there are at least half as many words as the script.
 */
export function validateWordTimings(
  spoken: unknown,
  durationSeconds: number,
  scriptWordCount: number,
): { ok: true; words: SpokenWord[] } | { ok: false; reason: string } {
  if (!Array.isArray(spoken)) return { ok: false, reason: 'not a list' };
  const words: SpokenWord[] = [];
  for (const raw of spoken) {
    const w = (raw as { w?: unknown })?.w;
    const start = Number((raw as { start?: unknown })?.start);
    const end = Number((raw as { end?: unknown })?.end);
    if (typeof w !== 'string' || !w.trim() || !Number.isFinite(start) || !Number.isFinite(end)) {
      return { ok: false, reason: 'bad word entry' };
    }
    words.push({ w: w.trim(), start, end });
  }
  if (!words.length) return { ok: false, reason: 'no words' };
  let prev = -Infinity;
  for (const w of words) {
    if (w.end <= w.start) return { ok: false, reason: 'end before start' };
    if (w.start < prev) return { ok: false, reason: 'times go back' };
    prev = w.start;
  }
  if (words[words.length - 1].end > durationSeconds + 0.5) return { ok: false, reason: 'past the end' };
  if (words.length < Math.ceil(scriptWordCount * 0.5)) return { ok: false, reason: 'too few words' };
  return { ok: true, words };
}
