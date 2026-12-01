'use client';

/**
 * Every language the app can show. English, Hinglish and Hindi are written next
 * to each message (`i18n/app/*.ts`); the others are machine-made files
 * (`public/i18n/<language>.json`, English text → translation) that load only
 * when someone picks that language. Same list in the backend
 * (shared/i18n/app-languages.ts) and the app (mobile te_i18n.dart).
 */
import { useEffect, useState } from 'react';

export const APP_LANGUAGE_OPTIONS = [
  { value: 'english', label: 'English', locale: 'en-IN', dir: 'ltr' },
  { value: 'hindi', label: 'हिन्दी', locale: 'hi-IN', dir: 'ltr' },
  { value: 'hinglish', label: 'Hinglish', locale: 'en-IN', dir: 'ltr' },
  { value: 'russian', label: 'Русский', locale: 'ru-RU', dir: 'ltr' },
  { value: 'chinese', label: '中文（简体）', locale: 'zh-CN', dir: 'ltr' },
  { value: 'vietnamese', label: 'Tiếng Việt', locale: 'vi-VN', dir: 'ltr' },
  { value: 'arabic', label: 'العربية', locale: 'ar', dir: 'rtl' },
  { value: 'turkish', label: 'Türkçe', locale: 'tr-TR', dir: 'ltr' },
  { value: 'spanish', label: 'Español', locale: 'es', dir: 'ltr' },
  { value: 'portuguese', label: 'Português', locale: 'pt-BR', dir: 'ltr' },
  { value: 'french', label: 'Français', locale: 'fr-FR', dir: 'ltr' },
  { value: 'indonesian', label: 'Bahasa Indonesia', locale: 'id-ID', dir: 'ltr' },
] as const;

export type AppLanguage = (typeof APP_LANGUAGE_OPTIONS)[number]['value'];
export const APP_LANGUAGES = APP_LANGUAGE_OPTIONS.map((o) => o.value) as AppLanguage[];

export const isAppLanguage = (v: unknown): v is AppLanguage =>
  typeof v === 'string' && (APP_LANGUAGES as string[]).includes(v);

/** For Select pickers: { value, label } in each language's own script. */
export const APP_LANGUAGE_SELECT = APP_LANGUAGE_OPTIONS.map(({ value, label }) => ({ value, label }));

const option = (lang: unknown) => APP_LANGUAGE_OPTIONS.find((o) => o.value === lang) ?? APP_LANGUAGE_OPTIONS[0];

/** Date / number locale ("en-IN", "ru-RU", …). */
export const languageLocale = (lang: unknown): string => option(lang).locale;
export const languageDir = (lang: unknown): 'ltr' | 'rtl' => option(lang).dir;

/** Languages whose words come from a locale file. */
export const isFileLanguage = (lang: unknown): boolean =>
  isAppLanguage(lang) && lang !== 'english' && lang !== 'hindi' && lang !== 'hinglish';

/**
 * Languages with a file in public/i18n/: the machine-made ones (all their words),
 * plus Hindi and Hinglish (only the website's and the server's messages; their
 * screen words sit next to each message).
 */
export const hasLocaleFile = (lang: unknown): boolean => isAppLanguage(lang) && lang !== 'english';

// ---- the reader's language outside React (server error messages) ---------------

let current: AppLanguage = 'english';

/** Remembers the reader's language for code outside React (api.ts error text). */
export function setCurrentLanguage(lang: AppLanguage): void {
  current = lang;
  void loadLocale(lang);
}

/** A message the server wrote in English (an error, a notice), in the reader's language. */
export function translateServerText(english: string): string {
  if (current === 'english' || !english) return english;
  const texts = localeTexts(current);
  return texts[english] || texts[english.trim()] || english;
}

/** Website language codes (landing page) → app language. */
export const LANDING_TO_APP: Record<string, AppLanguage> = {
  en: 'english',
  hi: 'hindi',
  es: 'spanish',
  ar: 'arabic',
  fr: 'french',
  zh: 'chinese',
  ru: 'russian',
  tr: 'turkish',
  vi: 'vietnamese',
  pt: 'portuguese',
  id: 'indonesian',
};

/** The language picked on the website before signing up (null = none / English). */
export function landingLanguage(): AppLanguage | null {
  try {
    const code = window.localStorage.getItem('ventaiq.landing-locale');
    return code ? (LANDING_TO_APP[code] ?? null) : null;
  } catch {
    return null;
  }
}

// ---- locale files ------------------------------------------------------------

const loaded = new Map<string, Record<string, string>>();
const loading = new Map<string, Promise<Record<string, string>>>();

/** English text → translation, once the file has loaded ({} before that). */
export function localeTexts(lang: unknown): Record<string, string> {
  if (typeof lang !== 'string') return {};
  return loaded.get(lang) || siteLoaded.get(lang) || {};
}

// The public website loads only its own words (public/i18n/site/<language>.json,
// ~1/20 of the full file) and keeps them in the browser, so after a refresh a
// visitor sees their language at once. Visitors are not signed in: the choice
// and the words live in localStorage.
const siteLoaded = new Map<string, Record<string, string>>();
const siteLoading = new Map<string, Promise<Record<string, string>>>();
const SITE_CACHE = 'ventaiq.site-words.';

/** The website words kept in the browser from the last visit (read before the first paint). */
export function cachedSiteLocale(lang: unknown): boolean {
  if (!hasLocaleFile(lang) || siteLoaded.has(lang as string)) return siteLoaded.has(lang as string);
  try {
    const raw = window.localStorage.getItem(SITE_CACHE + lang);
    if (!raw) return false;
    siteLoaded.set(lang as string, JSON.parse(raw));
    return true;
  } catch {
    return false;
  }
}

export function loadSiteLocale(lang: unknown): Promise<Record<string, string>> {
  if (!hasLocaleFile(lang)) return Promise.resolve({});
  const key = lang as string;
  let p = siteLoading.get(key);
  if (!p) {
    // Always fetch once per page view so changed words arrive; the cached copy shows meanwhile.
    p = fetch(`/i18n/site/${key}.json`, { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((texts: Record<string, string> | null) => {
        if (texts) {
          siteLoaded.set(key, texts);
          try {
            for (let i = window.localStorage.length - 1; i >= 0; i--) {
              const k = window.localStorage.key(i);
              if (k?.startsWith(SITE_CACHE) && k !== SITE_CACHE + key) window.localStorage.removeItem(k);
            }
            window.localStorage.setItem(SITE_CACHE + key, JSON.stringify(texts));
          } catch {
            /* storage full or blocked: words still show this visit */
          }
        }
        return siteLoaded.get(key) || {};
      });
    siteLoading.set(key, p);
  }
  return p;
}

export function loadLocale(lang: unknown): Promise<Record<string, string>> {
  if (!hasLocaleFile(lang)) return Promise.resolve({});
  const key = lang as string;
  const done = loaded.get(key);
  if (done) return Promise.resolve(done);
  let p = loading.get(key);
  if (!p) {
    p = fetch(`/i18n/${key}.json`)
      .then((r) => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then((texts: Record<string, string>) => {
        loaded.set(key, texts);
        loading.delete(key);
        return texts;
      });
    loading.set(key, p);
  }
  return p;
}

/** `english` in `lang` (English when there is no translation yet). */
export function fromLocale(lang: unknown, english: string): string {
  return localeTexts(lang)[english] || english;
}

/**
 * Re-renders once the language's file has loaded; also sets page direction.
 * `site`: only the public website's words (small file, kept in the browser)
 * instead of every app word. Returns a number that changes when words arrive.
 */
export function useLocaleFile(lang: AppLanguage, scope: 'app' | 'site' = 'app'): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!hasLocaleFile(lang)) return;
    let live = true;
    if (scope === 'site') {
      if (cachedSiteLocale(lang)) setVersion((v) => v + 1);
      void loadSiteLocale(lang).then(() => live && setVersion((v) => v + 1));
    } else if (!loaded.has(lang)) {
      void loadLocale(lang).then(() => live && setVersion((v) => v + 1));
    }
    return () => {
      live = false;
    };
  }, [lang, scope]);
  useEffect(() => {
    try {
      const root = document.documentElement;
      root.lang = languageLocale(lang);
      root.dir = languageDir(lang);
    } catch {
      /* no document (server) */
    }
  }, [lang]);
  return version;
}
