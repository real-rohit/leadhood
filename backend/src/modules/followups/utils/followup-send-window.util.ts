import {
  normalizeTimeZone,
} from '../../../shared/utils/org-timezone.util.js';
import { currentOrgTimezone } from '../../../shared/utils/request-timezone.context.js';
export function parseFollowupHhmm(
  value: string | null | undefined,
): string | null {
  const trimmed = String(value || '').trim();
  if (!trimmed) return null;
  const match = trimmed.match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/);
  if (!match) return null;
  return `${match[1]}:${match[2]}`;
}

function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/**
 * HTML time inputs are 24h. 10:00–06:00 is an overnight window (includes 2 AM).
 * If start is morning and end is also morning, treat end as PM (10:00–18:00).
 * Real overnight windows like 22:00–06:00 stay overnight.
 */
export function normalizeFollowupWindow(
  startTime?: string | null,
  endTime?: string | null,
): { start: string | null; end: string | null } {
  const start = parseFollowupHhmm(startTime);
  const end = parseFollowupHhmm(endTime);
  if (!start || !end) return { start, end };
  const startMin = minutesOfDay(start);
  const endMin = minutesOfDay(end);
  if (startMin <= endMin) return { start, end };
  if (startMin < 13 * 60 && endMin > 0 && endMin < 12 * 60) {
    const pmMin = endMin + 12 * 60;
    if (pmMin > startMin) {
      const hh = String(Math.floor(pmMin / 60)).padStart(2, '0');
      const mm = String(pmMin % 60).padStart(2, '0');
      return { start, end: `${hh}:${mm}` };
    }
  }
  return { start, end };
}

function nowMinutesInTimeZone(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
  const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
  return hour * 60 + minute;
}

function isInsideWindow(
  nowMin: number,
  startMin: number,
  endMin: number,
): boolean {
  if (startMin === endMin) return true;
  if (startMin < endMin) return nowMin >= startMin && nowMin < endMin;
  return nowMin >= startMin || nowMin < endMin;
}

/** Hours in the daily send window. No window set = 24h. Overnight windows work. */
export function sendWindowHours(
  startTime?: string | null,
  endTime?: string | null,
): number {
  const { start, end } = normalizeFollowupWindow(startTime, endTime);
  if (!start && !end) return 24;
  const startHhmm = start || '00:00';
  const endHhmm = end || '23:59';
  const startMin = minutesOfDay(startHhmm);
  const endMin = minutesOfDay(endHhmm);
  if (startMin === endMin) return 24;
  const mins =
    startMin < endMin
      ? endMin - startMin
      : 24 * 60 - startMin + endMin;
  return Math.max(1 / 60, mins / 60);
}

/**
 * How many auto follow-ups this instance can actually finish today.
 * Null = unlimited (official channel with no caps).
 */
export function instanceDailySendCapacity(opts: {
  maxPerHour: number;
  maxPerDay: number;
  minGapSeconds: number;
  startTime?: string | null;
  endTime?: string | null;
}): number | null {
  const hours = sendWindowHours(opts.startTime, opts.endTime);
  const caps: number[] = [];
  if (opts.maxPerDay > 0) caps.push(opts.maxPerDay);
  if (opts.maxPerHour > 0) {
    caps.push(Math.max(1, Math.floor(opts.maxPerHour * hours)));
  }
  if (opts.minGapSeconds > 0) {
    caps.push(Math.max(1, Math.floor((hours * 3600) / opts.minGapSeconds)));
  }
  if (caps.length === 0) return null;
  return Math.max(1, Math.min(...caps));
}

/**
 * Delay until the instance send window opens. Null/0 means send now.
 * Overnight windows (22:00–06:00) are supported.
 */
export function delayMsUntilFollowupWindow(opts: {
  startTime?: string | null;
  endTime?: string | null;
  timezone?: string | null;
  now?: Date;
}): number {
  const { start, end } = normalizeFollowupWindow(opts.startTime, opts.endTime);
  if (!start && !end) return 0;

  const startHhmm = start || '00:00';
  const endHhmm = end || '23:59';
  const tz = normalizeTimeZone(opts.timezone) ?? currentOrgTimezone();
  const now = opts.now || new Date();

  let nowMin = 0;
  try {
    nowMin = nowMinutesInTimeZone(tz, now);
  } catch {
    nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  }

  const startMin = minutesOfDay(startHhmm);
  const endMin = minutesOfDay(endHhmm);
  if (isInsideWindow(nowMin, startMin, endMin)) return 0;

  const minutesUntilStart = (startMin - nowMin + 24 * 60) % (24 * 60);
  const delay = minutesUntilStart * 60 * 1000;
  return Math.max(60_000, delay);
}

/**
 * Delay until the HH:mm window is open in every listed timezone (overlap).
 * Used when a phone country spans multiple zones and we must not send at 2am
 * in any of them.
 */
export function delayMsUntilFollowupWindowAllZones(opts: {
  startTime?: string | null;
  endTime?: string | null;
  timezones: string[];
  now?: Date;
}): number {
  const zones = [
    ...new Set(
      (opts.timezones || []).map((z) => (z || '').trim()).filter(Boolean),
    ),
  ];
  if (zones.length === 0) {
    return delayMsUntilFollowupWindow({
      startTime: opts.startTime,
      endTime: opts.endTime,
      timezone: currentOrgTimezone(),
      now: opts.now,
    });
  }
  const origin = opts.now || new Date();
  let cursor = origin;
  for (let i = 0; i < 48; i++) {
    const delays = zones.map((timezone) =>
      delayMsUntilFollowupWindow({
        startTime: opts.startTime,
        endTime: opts.endTime,
        timezone,
        now: cursor,
      }),
    );
    const maxDelay = Math.max(0, ...delays);
    if (maxDelay === 0) {
      return cursor.getTime() === origin.getTime()
        ? 0
        : Math.max(60_000, cursor.getTime() - origin.getTime());
    }
    cursor = new Date(cursor.getTime() + maxDelay);
  }
  return Math.max(60_000, cursor.getTime() - origin.getTime());
}
