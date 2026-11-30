/** Bench stand-in for '@/i18n/app' (the real one needs a signed-in API): English from webDesktopFx. */
import { MESSAGES } from '@/i18n/app/webDesktopFx';

type Key = keyof typeof MESSAGES;

export function useT() {
  const t = (key: string, params?: Record<string, string | number>) => {
    let s: string = (MESSAGES as Record<string, { english: string }>)[key as Key]?.english ?? key;
    for (const [k, v] of Object.entries(params ?? {})) s = s.replace(`{${k}}`, String(v));
    return s;
  };
  return { t, lang: 'english' as const, locale: 'en-IN', dir: 'ltr' as const };
}
