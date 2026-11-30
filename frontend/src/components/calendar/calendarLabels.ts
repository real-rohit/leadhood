import type { AppKey, AppT } from '@/i18n/app';
import type { CalendarItem, CalendarItemType } from './calendarTypes';

type T = AppT;

export function typeLabel(t: T, type: CalendarItemType): string {
  return t(`webCalendar.type.${type}` as AppKey);
}

/** Title to show; items without one are named by what they are. */
export function itemTitle(t: T, item: CalendarItem): string {
  const title = item.title?.trim();
  if (title) return title;
  if (item.type === 'ai_duty') {
    const kind = item.subtype && ['check_in', 'audit', 'report', 'task'].includes(item.subtype) ? item.subtype : 'task';
    return t(`webCalendar.duty.${kind}` as AppKey);
  }
  return typeLabel(t, item.type);
}

/** Who it belongs to, as a short line ("Asha", "Sales Desk · AI", "Veda"). */
export function ownerLabel(t: T, item: CalendarItem): string {
  if (item.owner.kind === 'veda') return t('webCalendar.owner.veda');
  if (item.owner.kind === 'ai') return t('webCalendar.owner.ai', { name: item.owner.name || '—' });
  if (item.owner.kind === 'none') return t('webCalendar.owner.none');
  return item.owner.name || '—';
}

export function timeFmt(locale: string, iso: string): string {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
}

export function dateFmt(locale: string, d: Date, opts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale, opts).format(d);
}
