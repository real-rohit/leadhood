import {
  addDaysToKey,
  parseNaiveInZone,
  zonedDateKey,
  zonedParts,
} from '../../../shared/utils/org-timezone.util.js';

/** The part of a duty the catch-up reads (AiEmployeeDuty is assignable to it). */
export interface CatchUpDuty {
  id: string;
  at: string;
  days: string[];
  on: boolean;
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Plan §4 "Duties and wake-ups": up to 6 h late a duty still runs ("late"); past that it is skipped. */
export const DUTY_CATCHUP = {
  /** Within this many minutes of its time a duty is on time (the scheduler window). */
  onTimeMinutes: 60,
  maxLateHours: 6,
  /** How far back a skipped occurrence is still written down. */
  lookBackHours: 30,
} as const;

export type DutyOccurrenceState = 'due' | 'late' | 'skip';

export interface DutyOccurrence<D extends CatchUpDuty = CatchUpDuty> {
  duty: D;
  /** When it should have run. */
  at: Date;
  /** The org date (YYYY-MM-DD) of that time: the once-per-day key. */
  dayKey: string;
  state: DutyOccurrenceState;
  minutesLate: number;
}

/**
 * Every occurrence of the duties that has come and not yet passed out of the look-back, as one of:
 * - `due`: within the on-time window (runs as before);
 * - `late`: 1–6 h after its time (runs, marked late) — an outage no longer loses the day;
 * - `skip`: more than 6 h late (written down as `skipped_duty`, never run).
 *
 * `notBefore` (the employee's created / last-edited time) keeps a duty that was just added or an
 * employee that was just resumed from catching up on times before that: those are neither run late
 * nor reported as skipped. On-time occurrences ignore it (as before).
 */
export function dutyOccurrences<D extends CatchUpDuty>(
  duties: readonly D[] | null | undefined,
  now: Date,
  timeZone: string,
  notBefore?: Date | null,
): DutyOccurrence<D>[] {
  const out: DutyOccurrence<D>[] = [];
  const today = zonedDateKey(now, timeZone);
  const lookBackMs = DUTY_CATCHUP.lookBackHours * 3600_000;
  for (const duty of duties ?? []) {
    if (!duty?.on || !HHMM.test(duty.at || '')) continue;
    for (const dayKey of [addDaysToKey(today, -1), today]) {
      const at = parseNaiveInZone(`${dayKey}T${duty.at}`, timeZone);
      if (!at) continue;
      const weekday = WEEKDAYS[zonedParts(at, timeZone).weekday];
      if (!duty.days.includes(weekday)) continue;
      const lateMs = now.getTime() - at.getTime();
      if (lateMs < 0 || lateMs > lookBackMs) continue;
      const minutesLate = Math.floor(lateMs / 60_000);
      const state: DutyOccurrenceState =
        minutesLate < DUTY_CATCHUP.onTimeMinutes
          ? 'due'
          : minutesLate < DUTY_CATCHUP.maxLateHours * 60
            ? 'late'
            : 'skip';
      if (state !== 'due' && notBefore && at.getTime() < notBefore.getTime())
        continue;
      out.push({ duty, at, dayKey, state, minutesLate });
    }
  }
  return out.sort((a, z) => a.at.getTime() - z.at.getTime());
}
