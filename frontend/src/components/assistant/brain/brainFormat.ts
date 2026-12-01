import type { AppKey } from '@/i18n/app';

type T = (key: AppKey, params?: Record<string, string | number>) => string;

/** "Never" / "3 min ago" / "2 h ago" / "4 d ago" / a date — in the reader's words. */
export function agoLabel(iso: string | null | undefined, locale: string, t: T): string {
  if (!iso) return t('webAgent.brain.time.never');
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return t('webAgent.brain.time.never');
  const diff = Date.now() - d.getTime();
  const min = Math.round(diff / 60_000);
  if (min < 1) return t('webAgent.brain.time.justNow');
  if (min < 60) return t('webAgent.brain.time.minAgo', { n: min });
  const h = Math.round(min / 60);
  if (h < 24) return t('webAgent.brain.time.hourAgo', { n: h });
  const days = Math.round(h / 24);
  if (days < 7) return t('webAgent.brain.time.dayAgo', { n: days });
  return d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}

export function whenLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

export function dateLabel(iso: string | null | undefined, locale: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(locale, { day: 'numeric', month: 'short' });
}
