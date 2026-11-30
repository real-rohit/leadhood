import type { AppKey } from '@/i18n/app';

/**
 * The language the AI writes in (posts, captions, HeyGen scripts, auto plan). Stored as the
 * social AI profile's `language` text; these are the three choices offered.
 */
export const CONTENT_LANGUAGES = [
  { key: 'english', value: 'English', label: 'webMore.social.lang.english' },
  { key: 'hinglish', value: 'Hinglish (Hindi in Latin script mixed with English)', label: 'webMore.social.lang.hinglish' },
  { key: 'hindi', value: 'Hindi (Devanagari script)', label: 'webMore.social.lang.hindi' },
] as const satisfies readonly { key: string; value: string; label: AppKey }[];

export type ContentLanguageKey = (typeof CONTENT_LANGUAGES)[number]['key'];

/** The profile's language text → english | hinglish | hindi (Hinglish wins when both words appear). */
export function contentLanguageKey(text: string | null | undefined): ContentLanguageKey {
  const s = (text || '').toLowerCase();
  if (s.includes('hinglish') || s.includes('latin')) return 'hinglish';
  if (s.includes('hindi') || s.includes('devanagari')) return 'hindi';
  return 'english';
}
