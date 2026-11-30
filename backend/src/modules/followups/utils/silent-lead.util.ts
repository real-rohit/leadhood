import {
  pickTimezone,
} from '../../../shared/utils/org-timezone.util.js';
/**
 * Silent lead → agent task (§10bf). Pure helpers for SilentLeadScannerService.
 *
 * Why: on prod 88% of customer replies come within 1h of our message, so a lead quiet for an hour
 * after our reply is the moment a human call helps most. Before this, a human only heard about a
 * silent lead after maxAttempts AI follow-ups — which Evolution send quotas (~50 follow-ups/day for
 * 7,000+ silent leads) meant almost never happened (2 leads on prod had reached 5).
 */

/** Org settings key (root of organizations.settings) holding when silent-lead tasks started. */
export const SILENT_TASKS_STARTED_AT_KEY = 'silentLeadTasksStartedAt';

export type SilentTaskKind = 'went_silent' | 'never_replied';

export const SILENT_TASK_SOURCE: Record<SilentTaskKind, string> = {
  went_silent: 'silent_lead',
  never_replied: 'silent_first_contact',
};

/**
 * Leads that were already silent before the feature started never get a task — only conversations
 * whose silence began after this moment (the owner: don't create thousands of tasks at once).
 */
export function resolveSilentTasksStart(
  orgSettings: Record<string, unknown> | null | undefined,
): Date | null {
  const raw = (orgSettings as any)?.[SILENT_TASKS_STARTED_AT_KEY];
  const t = typeof raw === 'string' ? Date.parse(raw) : NaN;
  return Number.isFinite(t) ? new Date(t) : null;
}

/** Hot leads (buying-signal score) first; never-replied first-contact tasks are lower priority. */
export function silentTaskPriority(
  kind: SilentTaskKind,
  buyingSignalScore: number | null | undefined,
): 'urgent' | 'high' | 'medium' | 'low' {
  const score = Number(buyingSignalScore) || 0;
  if (kind === 'never_replied') return score >= 30 ? 'medium' : 'low';
  if (score >= 60) return 'urgent';
  if (score >= 30) return 'high';
  return 'medium';
}

/**
 * organizations.settings.businessHours = { start: 'HH:mm', end: 'HH:mm', days?: number[] (0=Sun),
 * timezone? }. Not configured → always inside (same default as the escalation reminders).
 */
export function isWithinBusinessHours(
  orgSettings: Record<string, unknown> | null | undefined,
  now: Date = new Date(),
): boolean {
  const bh = (orgSettings as any)?.businessHours;
  if (!bh?.start || !bh?.end) return true;
  try {
    const tz = pickTimezone(bh.timezone, orgSettings as Record<string, any>);
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: 'numeric',
      minute: 'numeric',
      hour12: false,
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
    const hour = Number(get('hour')) % 24;
    const minutes = hour * 60 + Number(get('minute'));
    const days: number[] = (bh.days || [1, 2, 3, 4, 5]).map(Number);
    if (!days.includes(day)) return false;
    const toMin = (hhmm: string) => {
      const [h, m] = String(hhmm).split(':').map((x) => parseInt(x, 10) || 0);
      return h * 60 + m;
    };
    return minutes >= toMin(bh.start) && minutes < toMin(bh.end);
  } catch {
    return true;
  }
}
