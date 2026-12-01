'use client';

import { useT, type AppKey } from '@/i18n/app';
import { agoLabel } from '@/components/assistant/brain/brainFormat';
import type { RosterEntry } from './useEmployeeRoster';

const DUTY_KEY: Record<string, AppKey> = {
  check_in: 'desktopEmployees.now.check_in',
  audit: 'desktopEmployees.now.audit',
  report: 'desktopEmployees.now.report',
  task: 'desktopEmployees.now.task',
};

/** What it is doing now, in plain words: the live run's duty, the holds, or when it last worked. */
export function useNowLine(entry: RosterEntry): string {
  const { t, locale } = useT();
  if (entry.status === 'asleep') return t('desktopEmployees.now.asleep');
  if (entry.status === 'waiting') return t('desktopEmployees.now.waiting', { n: Math.max(1, entry.holds) });
  // The mood shows in the line too: a working employee is "focused".
  if (entry.current) return t('webDesktopLife.mood.focused', { what: t(DUTY_KEY[entry.current.dutyKind] ?? 'desktopEmployees.now.task') });
  return t('desktopEmployees.now.lastWorked', { when: agoLabel(entry.employee.lastRunAt, locale, t) });
}
