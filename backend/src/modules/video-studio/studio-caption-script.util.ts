/**
 * Caption writing (settings.captionScript) for Hindi / Hinglish videos.
 *
 * - 'auto'   = the words as heard (speech-to-text + the Hinglish script rule), today's captions.
 * - 'roman'  = Hinglish in Roman letters: "और असली काम" → "aur asli kaam". English words stay.
 * - 'native' = Hindi words in Devanagari, English words in Roman: "aur asli kaam" → "और असली काम".
 *
 * The change is word by word: the same number of words with the same times, so the captions
 * stay in sync. Known words come from the Hinglish lexicons (free); the rest are written by the
 * AI once per word and cached on the project (timelineMeta.captionScript). A word the AI gets
 * wrong (missing, empty, two words, the wrong letters) stays as it was.
 */
import {
  DEV_LOOKUP,
  ROMAN_HINDI,
  devKey,
  isHindiCaptionLanguage,
  splitWord,
  type CaptionWordLike,
} from './studio-hinglish.util.js';
import type { StudioCaptionScript } from './studio.types.js';

export type CaptionScriptTarget = Exclude<StudioCaptionScript, 'auto'>;

/** timelineMeta.captionScript: per target writing, word as heard → word as written. */
export type CaptionScriptCache = Partial<
  Record<CaptionScriptTarget, Record<string, string>>
>;

/** Most words sent to the AI in one call (short lists keep the answer the exact same length). */
export const CAPTION_SCRIPT_BATCH = 40;
/** Most words kept in the cache of one writing. */
export const CAPTION_SCRIPT_CACHE_MAX = 4000;

const DEVANAGARI = /[ऀ-ॿ]/;
const LATIN = /[A-Za-z]/;

/** Devanagari → Roman Hinglish, from the Roman → Devanagari lexicon (the first spelling wins). */
const DEV_TO_ROMAN: Record<string, string> = (() => {
  const out: Record<string, string> = {};
  for (const [roman, dev] of Object.entries(ROMAN_HINDI)) {
    const key = devKey(dev);
    if (!out[key]) out[key] = roman;
  }
  return out;
})();

/** The writing to apply, or null when the captions stay as they are. */
export function captionScriptTarget(
  script: unknown,
  language: unknown,
): CaptionScriptTarget | null {
  if (script !== 'roman' && script !== 'native') return null;
  // An English video's Roman words are English: never write them in Devanagari.
  if (script === 'native' && !isHindiCaptionLanguage(language)) return null;
  return script;
}

/** True when the word core needs a change for this writing. */
export function needsScript(core: string, target: CaptionScriptTarget): boolean {
  if (!core) return false;
  return target === 'roman'
    ? DEVANAGARI.test(core)
    : LATIN.test(core) && !DEVANAGARI.test(core);
}

/** The free answer from the lexicons, or null when the AI has to write it. */
export function lexiconScript(
  core: string,
  target: CaptionScriptTarget,
): string | null {
  if (target === 'roman') {
    const key = devKey(core);
    return DEV_TO_ROMAN[key] ?? DEV_LOOKUP[key] ?? null;
  }
  const lower = core.toLowerCase();
  // Written in capitals = a brand or a name ("KA", "Ji Tiles"): kept Roman.
  if (core !== lower && core.slice(1) !== lower.slice(1)) return core;
  return ROMAN_HINDI[lower] ?? null;
}

/** The distinct word cores of the captions that need this writing and are not cached yet. */
export function wordsToConvert(
  words: Array<{ text: string }>,
  target: CaptionScriptTarget,
  cache: Record<string, string> = {},
): string[] {
  const out = new Set<string>();
  for (const w of words) {
    const [, core] = splitWord(String(w?.text ?? ''));
    if (!needsScript(core, target)) continue;
    if (cache[core] !== undefined) continue;
    out.add(core);
  }
  return [...out];
}

/** A written word the captions can use: one word, the right letters. Else null. */
export function cleanScriptWord(
  original: string,
  written: unknown,
  target: CaptionScriptTarget,
): string | null {
  if (typeof written !== 'string') return null;
  const w = written.normalize('NFC').trim();
  if (!w || w.length > 40 || /\s/.test(w)) return null;
  if (w === original) return w;
  if (target === 'roman') {
    // Roman letters only (digits and a hyphen / apostrophe may stay).
    return DEVANAGARI.test(w) || !LATIN.test(w) ? null : w;
  }
  // 'native': a Hindi word in Devanagari, or the English word unchanged (handled above).
  return LATIN.test(w) || !DEVANAGARI.test(w) ? null : w;
}

/**
 * The AI's reply for `asked`: {"words": [...]} (or a bare JSON array) of the same length, one written word each. A wrong
 * length gives nothing (every word stays as heard); a wrong entry keeps that word as heard.
 */
export function parseScriptReply(
  raw: unknown,
  asked: string[],
  target: CaptionScriptTarget,
): Record<string, string> {
  let list: unknown = raw;
  if (typeof raw === 'string') {
    const text = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```\s*$/, '');
    const start = text.search(/[[{]/);
    const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
    if (start < 0 || end <= start) return {};
    try {
      list = JSON.parse(text.slice(start, end + 1));
    } catch {
      return {};
    }
  }
  // { "words": [...] } (JSON mode answers an object) or the bare array.
  if (
    list &&
    typeof list === 'object' &&
    !Array.isArray(list) &&
    Array.isArray((list as { words?: unknown }).words)
  ) {
    list = (list as { words: unknown[] }).words;
  }
  if (!Array.isArray(list) || list.length !== asked.length) return {};
  const out: Record<string, string> = {};
  asked.forEach((word, i) => {
    out[word] = cleanScriptWord(word, list[i], target) ?? word;
  });
  return out;
}

/** The prompt that asks the AI for the words (JSON array in, same-length JSON array out). */
export function scriptPrompt(
  asked: string[],
  target: CaptionScriptTarget,
): { prompt: string; system: string } {
  const rule =
    target === 'roman'
      ? 'Write each word in Roman letters the way Indians type Hinglish on WhatsApp (और → aur, असली → asli, काम → kaam, रह → reh, जाता → jaata, मार्बल → marble). An English word written in Devanagari becomes the English word.'
      : 'Write each Hindi word in Devanagari (aur → और, asli → असली, kaam → काम). Keep English words exactly as they are (marble stays marble, kitchen stays kitchen). Keep names and brands as they are.';
  return {
    system:
      'You transliterate caption words of a short Hindi / Hinglish video. You never translate, never join or split words and never add words.',
    prompt: `${rule}\nAnswer with JSON {"words": [...]}: exactly ${asked.length} strings, one per word in the same order, each one word without spaces.\nWords: ${JSON.stringify(asked)}`,
  };
}

/**
 * The caption words in the chosen writing: the same words, count and times; each word's core is
 * looked up (punctuation around it kept). Words without an answer stay as they are.
 */
export function applyCaptionScript<T extends CaptionWordLike>(
  words: T[],
  target: CaptionScriptTarget,
  map: Record<string, string>,
): T[] {
  return words.map((w) => {
    const [pre, core, post] = splitWord(String(w.text ?? ''));
    if (!needsScript(core, target)) return w;
    const written = map[core] ?? lexiconScript(core, target);
    if (!written || written === core) return w;
    return { ...w, text: `${pre}${written}${post}` };
  });
}

/** The free lexicon answers for some words (the rest go to the AI). */
export function lexiconAnswers(
  asked: string[],
  target: CaptionScriptTarget,
): { known: Record<string, string>; unknown: string[] } {
  const known: Record<string, string> = {};
  const unknown: string[] = [];
  for (const word of asked) {
    const hit = lexiconScript(word, target);
    if (hit) known[word] = hit;
    else unknown.push(word);
  }
  return { known, unknown };
}

/** The cache of one writing, read safely from timelineMeta. */
export function cachedScript(
  meta: unknown,
  target: CaptionScriptTarget,
): Record<string, string> {
  const box =
    meta && typeof meta === 'object'
      ? (meta as { captionScript?: unknown }).captionScript
      : null;
  const map =
    box && typeof box === 'object'
      ? (box as Record<string, unknown>)[target]
      : null;
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(map as Record<string, unknown>)) {
    if (typeof v === 'string' && v) out[k] = v;
  }
  return out;
}

/** The cache with new words added, at most CAPTION_SCRIPT_CACHE_MAX (the newest kept). */
export function mergeScriptCache(
  old: Record<string, string>,
  added: Record<string, string>,
): Record<string, string> {
  const merged = { ...old, ...added };
  const keys = Object.keys(merged);
  if (keys.length <= CAPTION_SCRIPT_CACHE_MAX) return merged;
  return Object.fromEntries(
    keys.slice(-CAPTION_SCRIPT_CACHE_MAX).map((k) => [k, merged[k]]),
  );
}
