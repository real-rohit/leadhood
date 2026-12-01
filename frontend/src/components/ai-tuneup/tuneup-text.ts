import { useState } from 'react';
import { APP_MESSAGES, type AppKey, type AppT } from '@/i18n/app';
import type { HealthTile, TuneupTask } from '@/services/ai-tuneup.service';

/** True when the i18n table has this key (task and choice keys come from the server). */
export function hasText(key: string): key is AppKey {
  return Object.prototype.hasOwnProperty.call(APP_MESSAGES, key);
}

/** `webTuneup.task.<key>.<part>`, else the English the catalogue sent. */
export function taskText(t: AppT, taskKey: string, part: 'title' | 'why' | 'question', fallback: string): string {
  const key = `webTuneup.task.${taskKey}.${part}`;
  return hasText(key) ? t(key) : fallback;
}

export function choiceLabel(t: AppT, taskKey: string, choiceKey: string, fallback: string): string {
  const key = `webTuneup.task.${taskKey}.choice.${choiceKey}`;
  return hasText(key) ? t(key) : fallback;
}

export function weekLabel(t: AppT, weekNo: number, fallback: string): string {
  const key = `webTuneup.week.${weekNo}`;
  return hasText(key) ? t(key) : fallback;
}

export function tileText(t: AppT, tileKey: string, part: 'label' | 'def'): string {
  const key = `webTuneup.health.tile.${tileKey}.${part}`;
  return hasText(key) ? t(key) : part === 'label' ? tileKey : '';
}

/** Render-stable "now" for relative times (React purity rule: no Date.now() in render). */
export function useNow(): number {
  const [now] = useState(() => Date.now());
  return now;
}

export function relativeTime(t: AppT, iso: string | null | undefined, now: number): string {
  if (!iso) return '';
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 60_000) return t('webTuneup.time.justNow');
  const min = Math.floor(ms / 60_000);
  if (min < 60) return t('webTuneup.time.minutesAgo', { n: min });
  const h = Math.floor(min / 60);
  if (h < 48) return t('webTuneup.time.hoursAgo', { n: h });
  return t('webTuneup.time.daysAgo', { n: Math.floor(h / 24) });
}

/** `credits` turns a USD tile value into "N credits" (users only ever see credits). */
export function formatTileValue(
  tile: HealthTile,
  value: number | null | undefined,
  locale: string,
  credits: (usd: number) => string,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '–';
  switch (tile.unit) {
    case 'usd':
      return credits(value);
    case 'pct':
    case 'pct_points':
      return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
    case 'per_1k':
      return value.toLocaleString(locale, { maximumFractionDigits: 1 });
    default:
      return value.toLocaleString(locale, { maximumFractionDigits: 0 });
  }
}

export function formatDateRange(start: string, end: string, locale: string): string {
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return `${start} – ${end}`;
  return `${s.toLocaleDateString(locale, opts)} – ${e.toLocaleDateString(locale, opts)}`;
}

export function isClosed(task: TuneupTask): boolean {
  return task.status === 'done' || task.status === 'skipped' || task.status === 'nothing_to_do';
}

/** Minutes of owner time still open this week. */
export function minutesLeft(tasks: TuneupTask[]): number {
  return tasks.filter((x) => !isClosed(x)).reduce((sum, x) => sum + (x.estimatedMinutes || 0), 0);
}

export const SEVERITY_COLOR: Record<string, string> = {
  ok: 'success',
  watch: 'warning',
  act: 'danger',
};

export const STATUS_COLOR: Record<string, string> = {
  pending: 'neutral',
  in_progress: 'info',
  done: 'success',
  skipped: 'neutral',
  nothing_to_do: 'success',
};
