/**
 * Pure layout: clean word timings, group words into caption pages, break pages into balanced
 * lines, and the platform safe area. No DOM and no font measuring, so the editor preview, the
 * render page and the unit tests always agree.
 */
import type { Aspect, CaptionPosition, SafeArea, TimelineWord } from './types';

export const MIN_WORD_MS = 80;

/** Default frame size per aspect (the render engine's output sizes). */
export function frameSize(aspect: Aspect): { width: number; height: number } {
  switch (aspect) {
    case '1:1':
      return { width: 1080, height: 1080 };
    case '4:5':
      return { width: 1080, height: 1350 };
    case '16:9':
      return { width: 1920, height: 1080 };
    default:
      return { width: 1080, height: 1920 };
  }
}

/**
 * Safe area in px: where text can sit without Instagram Reels, YouTube Shorts, TikTok or
 * WhatsApp Status UI covering it. 9:16 uses the union of the three apps (Reels/TikTok put the
 * caption + buttons over the bottom ~20% and the action rail over the right ~12%).
 */
export function safeAreaFor(width: number, height: number): SafeArea {
  const r = width / height;
  if (r < 0.62) {
    return {
      top: Math.round(height * 0.12),
      bottom: Math.round(height * 0.21),
      left: Math.round(width * 0.06),
      right: Math.round(width * 0.12),
    };
  }
  if (r < 1.2) {
    return {
      top: Math.round(height * 0.07),
      bottom: Math.round(height * 0.1),
      left: Math.round(width * 0.06),
      right: Math.round(width * 0.06),
    };
  }
  return {
    top: Math.round(height * 0.06),
    bottom: Math.round(height * 0.09),
    left: Math.round(width * 0.06),
    right: Math.round(width * 0.06),
  };
}

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/**
 * Cleans words from STT / the editor: drops empty text and bad times, splits "two words" into
 * two timed words, sorts by start, removes overlaps and gives every word at least MIN_WORD_MS.
 */
export function normalizeWords(words: readonly TimelineWord[] | undefined): TimelineWord[] {
  if (!Array.isArray(words)) return [];
  const list = words as readonly TimelineWord[];
  const split: TimelineWord[] = [];
  for (const w of list) {
    if (!w || typeof w.text !== 'string' || !finite(w.startMs)) continue;
    const text = w.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const start = Math.max(0, Math.round(w.startMs));
    const end = finite(w.endMs) ? Math.max(start, Math.round(w.endMs)) : start + 300;
    const parts = text.split(' ');
    if (parts.length === 1) {
      split.push({ text, startMs: start, endMs: end });
      continue;
    }
    // Share the time by character count so long words get more of it.
    const total = parts.reduce((s, p) => s + p.length, 0) || 1;
    let t = start;
    parts.forEach((p, i) => {
      const d = i === parts.length - 1 ? end - t : Math.round(((end - start) * p.length) / total);
      split.push({ text: p, startMs: t, endMs: t + Math.max(0, d) });
      t += Math.max(0, d);
    });
  }
  split.sort((a, b) => a.startMs - b.startMs);
  const out: TimelineWord[] = [];
  for (const w of split) {
    const cur = { ...w };
    const prev = out[out.length - 1];
    if (prev && cur.startMs < prev.endMs) {
      if (cur.startMs - prev.startMs >= MIN_WORD_MS) prev.endMs = cur.startMs;
      else cur.startMs = prev.endMs;
    }
    if (cur.endMs < cur.startMs + MIN_WORD_MS) cur.endMs = cur.startMs + MIN_WORD_MS;
    out.push(cur);
  }
  return out;
}

/** Estimated width of a word in em (no measuring). Wide glyphs (W, M, Devanagari) count more. */
export function wordWidthEm(text: string, avgWidth: number, tracking = 0): number {
  let w = 0;
  for (const ch of Array.from(text)) {
    if (/[MWmw@]/.test(ch)) w += avgWidth * 1.45;
    else if (/[il1.,:;'!|]/.test(ch)) w += avgWidth * 0.5;
    else if (/[\u0900-\u097F]/.test(ch)) w += /[\u093E-\u094D\u0951-\u0957\u0962\u0963]/.test(ch) ? 0 : avgWidth * 1.15;
    else if (/\p{Extended_Pictographic}/u.test(ch)) w += 1.1;
    else if (/[\uFE0F\u200D]/.test(ch)) w += 0;
    else w += avgWidth;
    w += tracking;
  }
  return w;
}

export interface GroupOptions {
  maxWords: number;
  /** Max estimated width of a page in em, over all its lines. */
  maxPageEm: number;
  avgWidth: number;
  /** A pause longer than this starts a new page. */
  pauseMs?: number;
  /** A page never stays longer than this. */
  maxPageMs?: number;
}

const SENTENCE_END = /[.!?\u0964\u0965\u2026]["'\u201D\u2019)]?$/;
const CLAUSE_END = /[,;:\u2014\u2013]["'\u201D\u2019)]?$/;

/**
 * Groups words into caption pages. A page ends when it is full (words or width), at a sentence
 * end, before a long pause, or when it has been on screen too long. A clause end (comma) ends a
 * page once it holds at least half its words, so lines break where people breathe.
 */
export function groupWords<T extends TimelineWord>(words: readonly T[], o: GroupOptions): T[][] {
  const pauseMs = o.pauseMs ?? 450;
  const maxPageMs = o.maxPageMs ?? 2600;
  const pages: T[][] = [];
  let cur: T[] = [];
  let curEm = 0;
  const space = 0.32;
  words.forEach((w, i) => {
    const em = wordWidthEm(w.text, o.avgWidth);
    const next = words[i + 1];
    if (cur.length) {
      const tooWide = curEm + space + em > o.maxPageEm;
      const tooLong = w.endMs - cur[0].startMs > maxPageMs;
      if (cur.length >= o.maxWords || tooWide || tooLong) {
        pages.push(cur);
        cur = [];
        curEm = 0;
      }
    }
    cur.push(w);
    curEm += (cur.length > 1 ? space : 0) + em;
    const endHere =
      !next ||
      SENTENCE_END.test(w.text) ||
      next.startMs - w.endMs > pauseMs ||
      (CLAUSE_END.test(w.text) && cur.length >= Math.max(2, Math.ceil(o.maxWords / 2)));
    if (endHere) {
      pages.push(cur);
      cur = [];
      curEm = 0;
    }
  });
  if (cur.length) pages.push(cur);
  return pages;
}

/**
 * Splits one page into at most `maxLines` lines with the smallest widest line (balanced, like
 * `text-wrap: balance`), trying to keep every line within `maxLineEm`. Returns word index runs.
 */
export function breakLines(widthsEm: readonly number[], maxLines: number, maxLineEm: number, spaceEm: number): number[][] {
  const n = widthsEm.length;
  if (n === 0) return [];
  const lines = Math.max(1, Math.min(maxLines, n));
  const lineW = (a: number, b: number) => {
    let s = 0;
    for (let i = a; i < b; i++) s += widthsEm[i] + (i > a ? spaceEm : 0);
    return s;
  };
  const toRuns = (cuts: [number, number][]) => cuts.map(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i));
  // Fewest lines that fit (one line reads best on Reels), balanced; if nothing fits, the
  // narrowest result and the resolver scales that page down.
  let best: [number, number][] = [[0, n]];
  let bestW = Infinity;
  for (let k = 1; k <= lines; k++) {
    const cuts = bestCuts(n, k, lineW);
    const widest = Math.max(...cuts.map(([a, b]) => lineW(a, b)));
    if (widest <= maxLineEm) return toRuns(cuts);
    if (widest < bestW) {
      bestW = widest;
      best = cuts;
    }
  }
  return toRuns(best);
}

/** Exhaustive search over cut points (pages are ≤ ~10 words), minimising the widest line. */
function bestCuts(n: number, k: number, lineW: (a: number, b: number) => number): [number, number][] {
  if (k <= 1) return [[0, n]];
  let best: [number, number][] = [[0, n]];
  let bestW = Infinity;
  const rec = (start: number, left: number, acc: [number, number][], widest: number) => {
    if (widest >= bestW) return;
    if (left === 1) {
      const w = Math.max(widest, lineW(start, n));
      if (w < bestW - 1e-9) {
        bestW = w;
        best = [...acc, [start, n]];
      }
      return;
    }
    for (let end = start + 1; end <= n - (left - 1); end++) {
      rec(end, left - 1, [...acc, [start, end]], Math.max(widest, lineW(start, end)));
    }
  };
  rec(0, k, [], 0);
  return best;
}

/** Where the caption block's anchor sits, in px from the top (centre of the block for middle). */
export function anchorY(position: CaptionPosition, height: number, safe: SafeArea): number {
  if (position === 'top') return safe.top;
  if (position === 'middle') return Math.round(height * 0.56);
  return height - safe.bottom;
}
