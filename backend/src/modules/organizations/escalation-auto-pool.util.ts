/**
 * Auto escalation pool: on top of the manual pool (`is_default_escalation_agent`), a member whose
 * role is eligible joins the pool for the day as soon as their first call of the day is logged.
 * Stored in `organizations.settings.escalationAutoPool`.
 */

import {
  addDaysToKey,
  isValidTimeZone,
  normalizeTimeZone,
  pickTimezone,
  zonedDateKey,
  zonedWallToUtc,
} from '../../shared/utils/org-timezone.util.js';

import { DEFAULT_UNWORKED_LEAD_LIMIT } from '../tasks/utils/silent-pool-routing.util.js';

export const MEMBERSHIP_ROLES = ['owner', 'admin', 'manager', 'agent'] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export interface EscalationAutoPoolSettings {
  enabled: boolean;
  /** Roles that can join the pool by calling. */
  eligibleRoles: MembershipRole[];
  /** Members who never join by calling (the manual pool is not affected). */
  excludedUserIds: string[];
  /** 'HH:mm' — when the day starts and the auto pool resets. */
  dayStartTime: string;
  /** IANA timezone for dayStartTime. */
  timezone: string;
  /**
   * Max open silent-lead tasks per agent for leads nobody has worked (no owner, or an owner who
   * never messaged/called/noted them). The rest wait in a queue. 0 = no limit. Applies whether or
   * not the auto pool is on.
   */
  unworkedLeadLimit: number;
}

export const ESCALATION_AUTO_POOL_KEY = 'escalationAutoPool';

function resolveLimit(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_UNWORKED_LEAD_LIMIT;
  return Math.min(100, Math.max(0, Math.round(n)));
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export { isValidTimeZone };

export function resolveEscalationAutoPool(
  orgSettings: Record<string, unknown> | null | undefined,
): EscalationAutoPoolSettings {
  const raw = ((orgSettings as any)?.[ESCALATION_AUTO_POOL_KEY] || {}) as Record<string, unknown>;
  const roles = Array.isArray(raw.eligibleRoles)
    ? (raw.eligibleRoles as unknown[]).filter((r): r is MembershipRole =>
        (MEMBERSHIP_ROLES as readonly string[]).includes(r as string),
      )
    : ['agent' as MembershipRole];
  return {
    enabled: raw.enabled === true,
    eligibleRoles: [...new Set(roles)],
    excludedUserIds: Array.isArray(raw.excludedUserIds)
      ? [...new Set((raw.excludedUserIds as unknown[]).filter((x): x is string => typeof x === 'string'))]
      : [],
    dayStartTime: typeof raw.dayStartTime === 'string' && HHMM.test(raw.dayStartTime) ? raw.dayStartTime : '00:00',
    timezone: pickTimezone(raw.timezone, orgSettings),
    unworkedLeadLimit: resolveLimit(raw.unworkedLeadLimit),
  };
}

/** The latest moment ≤ now at which the local clock in `timeZone` read `dayStartTime`. */
export function autoPoolDayStart(now: Date, dayStartTime: string, timeZone: string): Date {
  const [h, m] = (HHMM.test(dayStartTime) ? dayStartTime : '00:00').split(':').map(Number);
  const tz = normalizeTimeZone(timeZone) ?? 'UTC';
  const today = zonedDateKey(now, tz);
  for (const key of [today, addDaysToKey(today, -1)]) {
    const [y, mo, d] = key.split('-').map(Number);
    const start = zonedWallToUtc(y, mo, d, h, m, tz);
    if (start.getTime() <= now.getTime()) return start;
  }
  return now;
}
