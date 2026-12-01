/**
 * Register / script checks for the `language_register` task. The marker word list is the one the
 * reply-language resolver uses (ai/utils/resolve-reply-language.util.ts exports it), so the nightly
 * SQL, the resolver and the unit tests agree (parity spec in ai-tuneup.language.util.spec.ts).
 */
import { HINGLISH_MARKER_WORDS, HINGLISH_MARKERS_ALTERNATION, HINGLISH_MARKERS_RE } from '../ai/utils/resolve-reply-language.util.js';

export { HINGLISH_MARKER_WORDS };

/** JS regex: any marker as a whole word, case-insensitive (the resolver's own regex). */
export const HINGLISH_MARKERS_JS_RE = HINGLISH_MARKERS_RE;

/** Postgres pattern for `text ~* pattern` (\m \M = word boundaries), built from the same list. */
export const HINGLISH_MARKERS_PG_PATTERN = `\\m(${HINGLISH_MARKERS_ALTERNATION})\\M`;

export const DEVANAGARI_JS_RE = /[ऀ-ॿ]/;
/** Postgres pattern for `text ~ pattern`. */
export const DEVANAGARI_PG_PATTERN = '[ऀ-ॿ]';

export function hasHinglishMarker(text: string): boolean {
  return HINGLISH_MARKERS_JS_RE.test(text);
}

export function hasDevanagari(text: string): boolean {
  return DEVANAGARI_JS_RE.test(text);
}

export function latinWordCount(text: string): number {
  return (text.match(/[A-Za-z]{2,}/g) || []).length;
}

/**
 * The two register problems the task counts, applied to one AI reply with its resolved language.
 * scriptMismatch: Devanagari in a hinglish / english reply, or none in a hindi reply.
 * registerDefection: a hinglish reply written as plain English (>= 6 Latin words, no marker).
 */
export function classifyReplyRegister(
  text: string,
  language: string | null | undefined,
): { scriptMismatch: boolean; registerDefection: boolean } {
  const lang = (language || '').toLowerCase();
  const dev = hasDevanagari(text);
  const scriptMismatch = (lang === 'hinglish' || lang === 'english') ? dev : lang === 'hindi' ? !dev : false;
  const registerDefection = lang === 'hinglish' && !dev && latinWordCount(text) >= 6 && !hasHinglishMarker(text);
  return { scriptMismatch, registerDefection };
}
