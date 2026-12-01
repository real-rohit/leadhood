'use client';

import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { TaskEngineService, type TaskEngineLanguage } from '@/services/task-engine.service';
import { TE_MESSAGES, type TeKey } from './messages';
import { APP_LANGUAGE_SELECT, fromLocale, languageLocale, useLocaleFile } from '../languages';

export type { TeKey } from './messages';
export type TeParams = Record<string, string | number | null | undefined>;
export type TeT = (key: TeKey, params?: TeParams) => string;

export const TE_LANGUAGES: { value: TaskEngineLanguage; label: string }[] = APP_LANGUAGE_SELECT;

/** Text for `key` in `lang` (English when missing), with `{name}` filled. */
export function teText(lang: TaskEngineLanguage, key: TeKey, params: TeParams = {}): string {
  const entry = TE_MESSAGES[key];
  const text =
    (entry && (lang === 'hindi' || lang === 'hinglish' ? entry[lang] || entry.english : fromLocale(lang, entry.english))) ||
    String(key);
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    const v = params[name];
    return v === null || v === undefined ? '' : String(v);
  });
}

export const TE_LANGUAGE_QUERY = ['task-engine-language'] as const;

/**
 * The reader's Task Engine language (their own choice, else the org default,
 * else English) and `t()` for it. Dates use `locale`.
 */
export function useTe(opts: { enabled?: boolean } = {}) {
  const { data } = useQuery({
    queryKey: TE_LANGUAGE_QUERY,
    queryFn: () => TaskEngineService.language(),
    staleTime: 5 * 60_000,
    retry: false,
    // Off where the Task Engine isn't shown (e.g. the sidebar for other orgs).
    enabled: opts.enabled ?? true,
  });
  const lang: TaskEngineLanguage = data?.language ?? 'english';
  const ready = useLocaleFile(lang);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const t: TeT = useCallback((key, params) => teText(lang, key, params), [lang, ready]);
  return {
    t,
    lang,
    locale: languageLocale(lang),
    mine: data?.mine ?? null,
    orgDefault: data?.orgDefault ?? 'english',
  };
}
