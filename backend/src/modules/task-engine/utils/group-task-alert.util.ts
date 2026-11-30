/**
 * WhatsApp text for work given in a create_task group: the doer and the people the group "also
 * tells" (the manager who gets it done) read what the work is, who does it, who gets it done and
 * by when. Used when the task is made and for its reminders. Pure.
 */
import type { TaskEngineLanguage } from '../../../core/database/schema/task_engine.js';
import { lateLabelIn, tr } from '../i18n/translate.js';

export type GroupTaskAlertInput = {
  title: string;
  doerName: string;
  giverName: string | null;
  /** Names of the people who get it done (alsoTell), without the doer. */
  alsoTellNames: string[];
  /** Due time already written in the reader's language, or null for no date. */
  dueText: string | null;
};

/** The lines of one task: title, who does it, who gave it, who gets it done, by when. */
export function groupTaskLines(
  lang: TaskEngineLanguage,
  t: GroupTaskAlertInput,
  extra?: string | null,
): string[] {
  return [
    t.title,
    tr(lang, 'groupTask.doer', { name: t.doerName }),
    t.giverName ? tr(lang, 'groupTask.givenBy', { name: t.giverName }) : '',
    t.alsoTellNames.length
      ? tr(lang, 'groupTask.getsItDone', { names: t.alsoTellNames.join(', ') })
      : '',
    t.dueText
      ? tr(lang, 'groupTask.due', { when: t.dueText })
      : tr(lang, 'groupTask.noDue'),
    extra ?? '',
  ].filter(Boolean);
}

export type GroupReminderKind = 'soon' | 'late' | 'open';

export type GroupReminderTask = {
  dueAt: Date | null;
  createdAt: Date;
  /** ISO time of the last reminder of each kind (task metadata.groupRemind). */
  last: Partial<Record<GroupReminderKind, string>>;
};

export type GroupReminderRules = {
  remindBeforeMinutes: number;
  remindLateEveryHours: number;
  remindNoDateEveryDays: number;
};

const HOUR = 60 * 60 * 1000;

/**
 * Which reminder (if any) is due for an open group task now:
 *  - soon: once, when the due time is within remindBeforeMinutes (and not passed);
 *  - late: after the due time, every remindLateEveryHours (the first one at the due time);
 *  - open: no date, every remindNoDateEveryDays days after it was given.
 * 0 switches a kind off.
 */
export function groupReminderDue(
  t: GroupReminderTask,
  rules: GroupReminderRules,
  now: Date,
): GroupReminderKind | null {
  const at = (k: GroupReminderKind) => {
    const v = t.last[k];
    const d = v ? new Date(v) : null;
    return d && !Number.isNaN(d.getTime()) ? d : null;
  };
  if (t.dueAt) {
    const left = t.dueAt.getTime() - now.getTime();
    if (left > 0) {
      if (!rules.remindBeforeMinutes || at('soon')) return null;
      return left <= rules.remindBeforeMinutes * 60 * 1000 ? 'soon' : null;
    }
    if (!rules.remindLateEveryHours) return null;
    const last = at('late');
    // A late reminder sent before the due date moved does not count.
    if (!last || last.getTime() < t.dueAt.getTime()) return 'late';
    return now.getTime() - last.getTime() >= rules.remindLateEveryHours * HOUR
      ? 'late'
      : null;
  }
  if (!rules.remindNoDateEveryDays) return null;
  const every = rules.remindNoDateEveryDays * 24 * HOUR;
  const last = at('open') ?? t.createdAt;
  return now.getTime() - last.getTime() >= every ? 'open' : null;
}

/** The extra line of a reminder: how late, or how long open. */
export function reminderExtraLine(
  lang: TaskEngineLanguage,
  kind: GroupReminderKind,
  t: { dueAt: Date | null; createdAt: Date },
  now: Date,
): string | null {
  if (kind === 'late' && t.dueAt)
    return tr(lang, 'groupTask.lateBy', {
      time: lateLabelIn(
        lang,
        Math.max(1, (now.getTime() - t.dueAt.getTime()) / HOUR),
      ),
    });
  if (kind === 'open')
    return tr(lang, 'groupTask.openFor', {
      time: lateLabelIn(lang, (now.getTime() - t.createdAt.getTime()) / HOUR),
    });
  return null;
}

export const REMINDER_TITLE: Record<
  GroupReminderKind,
  'groupTask.soonTitle' | 'groupTask.lateTitle' | 'groupTask.openTitle'
> = {
  soon: 'groupTask.soonTitle',
  late: 'groupTask.lateTitle',
  open: 'groupTask.openTitle',
};
