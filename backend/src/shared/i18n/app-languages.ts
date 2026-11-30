import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Every language a person can read the app in. English, Hinglish and Hindi are
 * written by hand next to each message; the others come from
 * `locales/<language>.json` (English text → translation), made by
 * `node scripts/export-te-messages.mjs` from `i18n/locales/` at the repo root.
 */
export const APP_LANGUAGES = [
  'english',
  'hindi',
  'hinglish',
  'russian',
  'chinese',
  'vietnamese',
  'arabic',
  'turkish',
  'spanish',
  'portuguese',
  'french',
  'indonesian',
] as const;
export type AppLanguage = (typeof APP_LANGUAGES)[number];

export const isAppLanguage = (v: unknown): v is AppLanguage =>
  typeof v === 'string' && (APP_LANGUAGES as readonly string[]).includes(v);

/** Languages whose text lives in a locale file (not next to the message). */
export type LocaleLanguage = Exclude<AppLanguage, 'english' | 'hindi' | 'hinglish'>;
export const isLocaleLanguage = (v: unknown): v is LocaleLanguage =>
  isAppLanguage(v) && v !== 'english' && v !== 'hindi' && v !== 'hinglish';

/** How an AI prompt names the language ("Write in {this}"). */
export const APP_LANGUAGE_PROMPT_NAMES: Record<AppLanguage, string> = {
  english: 'simple English',
  hindi: 'Hindi (Devanagari script)',
  hinglish: 'Hinglish (Hindi in Latin letters)',
  russian: 'Russian',
  chinese: 'Simplified Chinese',
  vietnamese: 'Vietnamese',
  arabic: 'Arabic (Modern Standard)',
  turkish: 'Turkish',
  spanish: 'Spanish',
  portuguese: 'Portuguese (Brazil)',
  french: 'French',
  indonesian: 'Indonesian',
};

/** Date/number locale for the language. */
export const APP_LANGUAGE_LOCALES: Record<AppLanguage, string> = {
  english: 'en-IN',
  hindi: 'hi-IN',
  hinglish: 'en-IN',
  russian: 'ru-RU',
  chinese: 'zh-CN',
  vietnamese: 'vi-VN',
  arabic: 'ar',
  turkish: 'tr-TR',
  spanish: 'es',
  portuguese: 'pt-BR',
  french: 'fr-FR',
  indonesian: 'id-ID',
};

export function languagePromptName(lang: unknown): string {
  return isAppLanguage(lang) ? APP_LANGUAGE_PROMPT_NAMES[lang] : APP_LANGUAGE_PROMPT_NAMES.english;
}

export function languageLocale(lang: unknown): string {
  return isAppLanguage(lang) ? APP_LANGUAGE_LOCALES[lang] : APP_LANGUAGE_LOCALES.english;
}

/** Comma list for error messages ("english, hindi, …"). */
export const APP_LANGUAGE_LIST = APP_LANGUAGES.join(', ');

const cache = new Map<LocaleLanguage, Record<string, string>>();

function localeDirs(): string[] {
  return [
    resolve(process.cwd(), 'src/shared/i18n/locales'),
    resolve(process.cwd(), 'dist/src/shared/i18n/locales'),
    resolve(process.cwd(), 'backend/src/shared/i18n/locales'),
  ];
}

/** English text → translation for one locale language ({} when the file is missing). */
export function localeTexts(lang: LocaleLanguage): Record<string, string> {
  const hit = cache.get(lang);
  if (hit) return hit;
  let texts: Record<string, string> = {};
  for (const dir of localeDirs()) {
    const file = resolve(dir, `${lang}.json`);
    if (!existsSync(file)) continue;
    try {
      texts = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>;
    } catch {
      texts = {};
    }
    break;
  }
  cache.set(lang, texts);
  return texts;
}

/** `english` in `lang` (the English itself when there is no translation). */
export function translateEnglish(lang: unknown, english: string): string {
  if (!isLocaleLanguage(lang)) return english;
  return localeTexts(lang)[english] || english;
}
