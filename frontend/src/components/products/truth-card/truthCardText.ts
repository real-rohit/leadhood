/**
 * Plain-word labels for product truth cards (D1): attribute labels and preset values through i18n
 * (`truthCards.attr.*`, `truthCards.val.*`), falling back to the business's own label / value.
 */
import { APP_MESSAGES, type AppKey, type AppT } from '@/i18n/app';

export type TruthValue = string | number | boolean | string[] | null;

export type TruthField = {
  key: string;
  label: string;
  type: 'select' | 'multi' | 'text' | 'list' | 'number' | 'boolean';
  group: string;
  unit: string | null;
  fill: string;
  allowedValues: string[];
  editable: boolean;
  value: TruthValue;
  display: string;
  standing: 'feed' | 'ai' | 'confirmed' | null;
  confidence: number | null;
  aiValue: TruthValue;
  aiConfidence: number | null;
  suggestedValue: TruthValue;
  suggestedBy: string | null;
  suggestionNote: string | null;
  reviewStatus: 'none' | 'pending' | 'resolved';
  reviewReason: 'low_confidence' | 'conflict' | 'staff_suggestion' | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
};

export type TruthCard = {
  product: { id: string; name: string; categoryName: string | null; images: string[] };
  status: 'empty' | 'filled' | 'needs_review' | 'confirmed';
  indexLine: string | null;
  photoKinds: Array<{ url: string; kind: string }>;
  visionReadAt: string | null;
  visionModel: string | null;
  hasDefinitions: boolean;
  fields: TruthField[];
  canConfirm: boolean;
  reviewBelow: number;
};

const has = (k: string): k is AppKey => Object.prototype.hasOwnProperty.call(APP_MESSAGES, k);
const slug = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

export function attrLabel(t: AppT, key: string, fallback: string): string {
  const k = `truthCards.attr.${key}`;
  return has(k) ? t(k) : fallback;
}

export function valueWord(t: AppT, v: string): string {
  const k = `truthCards.val.${slug(v)}`;
  return has(k) ? t(k) : v;
}

export function groupLabel(t: AppT, g: string): string {
  const k = `truthCards.group.${g}`;
  return has(k) ? t(k) : g;
}

export function showValue(t: AppT, f: Pick<TruthField, 'type' | 'unit'>, v: TruthValue): string {
  if (v === null || v === undefined || v === '') return '';
  if (Array.isArray(v)) return v.map((x) => (f.type === 'list' ? x : valueWord(t, x))).join(', ');
  if (typeof v === 'boolean') return v ? t('truthCards.yes') : t('truthCards.no');
  if (typeof v === 'number') return f.unit ? `${v} ${f.unit}` : String(v);
  return f.type === 'select' ? valueWord(t, v) : v;
}

export function standingWords(t: AppT, f: TruthField, locale?: string): string {
  if (!f.standing) return t('truthCards.standing.none');
  if (f.standing === 'feed') return t('truthCards.standing.feed');
  if (f.standing === 'ai') return t('truthCards.standing.ai', { pct: Math.round((f.confidence ?? 0) * 100) });
  const who = f.confirmedBy ? t('truthCards.standing.confirmed', { name: f.confirmedBy }) : t('truthCards.standing.confirmedNoName');
  const when = f.confirmedAt ? ` ${t('truthCards.confirmedOn', { date: new Date(f.confirmedAt).toLocaleDateString(locale) })}` : '';
  return `${who}${when}`;
}

export function reviewWords(t: AppT, reason: string | null, by?: string | null): string {
  if (reason === 'low_confidence') return t('truthCards.review.low_confidence');
  if (reason === 'conflict') return t('truthCards.review.conflict');
  if (reason === 'staff_suggestion') return by ? t('truthCards.review.staff_suggestion', { name: by }) : t('truthCards.review.staffSuggestionNoName');
  return '';
}

export const STANDING_COLOR: Record<string, string> = {
  feed: 'neutral',
  ai: 'warning',
  confirmed: 'success',
};

export const STATUS_KEY: Record<TruthCard['status'], AppKey> = {
  empty: 'truthCards.status.empty',
  filled: 'truthCards.status.filled',
  needs_review: 'truthCards.status.needs_review',
  confirmed: 'truthCards.status.confirmed',
};
