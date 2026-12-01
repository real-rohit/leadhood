import type {
  ChecklistFrequency,
  ChecklistFrequencyKind,
  ChecklistHolidayRule,
} from '@/services/task-engine.service';
import type { TeKey, TeT } from '@/i18n/task-engine';

const KINDS: ChecklistFrequencyKind[] = ['daily', 'weekly', 'fortnightly', 'monthly', 'quarterly', 'yearly'];

/** Short name on a card ("Daily", "Fortnightly"…). */
export const frequencyLabel = (t: TeT, kind: ChecklistFrequencyKind) =>
  t(`checklist.freq.${kind}` as TeKey);

/** Choices in the checklist form ("Once a week"…). */
export const frequencyOptions = (t: TeT) =>
  KINDS.map((value) => ({ value, label: t(`checklist.freqOption.${value}` as TeKey) }));

export const holidayOptions = (t: TeT): { value: ChecklistHolidayRule; label: string }[] =>
  (['next_working_day', 'previous_working_day', 'skip'] as const).map((value) => ({
    value,
    label: t(`checklist.holiday.${value}` as TeKey),
  }));

/** 0 = Sunday … 6 = Saturday. */
export const weekdayShort = (t: TeT, d: number) => t(`weekday.${d}` as TeKey);

export const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Daily 10:00", "Every Sat 11:00", "1 and 15", "Every 10th", "5 Jan / Apr / Jul / Oct". */
export function checklistWhen(t: TeT, f: ChecklistFrequency): string {
  const days = (f.monthDays ?? []).join(` ${t('common.and')} `);
  const weekdays = (list: number[]) => list.map((d) => weekdayShort(t, d)).join(', ');
  switch (f.kind) {
    case 'daily':
      return f.weekdays?.length && f.weekdays.length < 7
        ? `${weekdays(f.weekdays)} ${f.time}`
        : t('checklist.when.daily', { time: f.time });
    case 'weekly':
      return t('checklist.when.weekly', { days: weekdays(f.weekdays ?? [1]), time: f.time });
    case 'fortnightly':
      return `${days} · ${f.time}`;
    case 'monthly':
      return t('checklist.when.monthly', { days, time: f.time });
    case 'quarterly':
    case 'yearly':
      return `${days} ${(f.months ?? []).map((m) => MONTH_SHORT[m - 1]).join(' / ')} · ${f.time}`;
  }
}
