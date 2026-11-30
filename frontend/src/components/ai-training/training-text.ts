import type { AppT } from '@/i18n/app';
import type { LearningClass, LearningSource, PlaybookKind, PlaybookWhen } from './learning-api';
import { WHEN_FIELDS } from './learning-api';

/** A key built at run time (each one exists in webAiTraining.ts; the export check lists missing ones). */
export const tk = (t: AppT, key: string, params?: Record<string, string | number>) =>
  t(key as 'webAiTraining.nav', params);

export const classLabel = (t: AppT, c: LearningClass) => tk(t, `webAiTraining.class.${c}`);
export const classHelp = (t: AppT, c: LearningClass) => tk(t, `webAiTraining.classHelp.${c}`);
export const kindLabel = (t: AppT, k: PlaybookKind | null | undefined) => (k ? tk(t, `webAiTraining.kind.${k}`) : '');
export const sourceLabel = (t: AppT, s: LearningSource) => tk(t, `webAiTraining.source.${s}`);

/** Risk in plain words: 1 wording, 2 selling approach, 3 money / promises / claims. */
export const riskLabel = (t: AppT, tier: number) => tk(t, `webAiTraining.risk.${Math.min(3, Math.max(1, tier))}`);
export const riskColor = (tier: number) => (tier >= 3 ? 'danger' : tier === 2 ? 'warning' : 'neutral');

export const classColor: Record<LearningClass, string> = {
  fact: 'info',
  style: 'neutral',
  approach: 'primary',
  policy: 'warning',
  briefing_edit: 'primary',
};

/** "Customer type: dealer · Stage: price talk", or null when it applies everywhere. */
export function whenChips(t: AppT, w: PlaybookWhen | null | undefined): string[] {
  if (!w) return [];
  return WHEN_FIELDS.filter((f) => w[f]).map((f) => `${tk(t, `webAiTraining.when.${f}`)}: ${w[f]}`);
}

export function roleLabel(t: AppT, role: string | null | undefined): string {
  if (role === 'owner' || role === 'admin' || role === 'manager' || role === 'agent') return tk(t, `webAiTraining.role.${role}`);
  return role ?? '';
}

export function fmtDate(iso: string | null | undefined, locale?: string): string {
  if (!iso) return '–';
  try {
    return new Date(iso).toLocaleDateString(locale || undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  } catch {
    return iso.slice(0, 10);
  }
}

export function fmtDateTime(iso: string | null | undefined, locale?: string): string {
  if (!iso) return '–';
  try {
    return new Date(iso).toLocaleString(locale || undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  } catch {
    return iso;
  }
}
