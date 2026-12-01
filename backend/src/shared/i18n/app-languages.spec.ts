import {
  APP_LANGUAGES,
  isAppLanguage,
  isLocaleLanguage,
  languageLocale,
  languagePromptName,
  localeTexts,
  translateEnglish,
} from './app-languages.js';
import { tr } from '../../modules/task-engine/i18n/translate.js';
import { MESSAGES } from '../../modules/task-engine/i18n/messages.js';

describe('app languages', () => {
  it('knows the hand-written and the locale-file languages', () => {
    expect(APP_LANGUAGES).toContain('english');
    expect(APP_LANGUAGES).toContain('arabic');
    expect(isAppLanguage('russian')).toBe(true);
    expect(isAppLanguage('klingon')).toBe(false);
    expect(isLocaleLanguage('hindi')).toBe(false);
    expect(isLocaleLanguage('turkish')).toBe(true);
  });

  it('names each language for AI prompts and dates', () => {
    expect(languagePromptName('chinese')).toBe('Simplified Chinese');
    expect(languagePromptName('nope')).toBe('simple English');
    expect(languageLocale('portuguese')).toBe('pt-BR');
    expect(languageLocale(undefined)).toBe('en-IN');
  });

  it('falls back to English when a text has no translation', () => {
    expect(translateEnglish('russian', 'A text nobody translated 12345')).toBe('A text nobody translated 12345');
    expect(translateEnglish('english', 'Hello')).toBe('Hello');
  });

  it('tr() reads the locale file for the other languages, keeping {params}', () => {
    const key = 'task.notFound' as keyof typeof MESSAGES;
    const english = MESSAGES[key].english;
    const ru = localeTexts('russian')[english];
    expect(tr('russian', key)).toBe(ru || english);
    expect(tr('hindi', key)).toBe(MESSAGES[key].hindi);
  });

  it('every locale translation keeps the English {placeholders}', () => {
    const ph = (s: string) => JSON.stringify((s.match(/\{\w+\}/g) || []).sort());
    for (const lang of APP_LANGUAGES) {
      if (!isLocaleLanguage(lang)) continue;
      for (const [english, text] of Object.entries(localeTexts(lang))) {
        expect([lang, english, ph(text)]).toEqual([lang, english, ph(english)]);
      }
    }
  });
});
