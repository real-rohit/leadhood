/**
 * The org timezone for the current request / job, so deep helpers (report buckets, day keys) can
 * use it without threading a parameter through every call. Set per request by
 * OrgTimezoneInterceptor and per org by background jobs (`runWithOrgTimezone`). Outside any
 * context → DEFAULT_ORG_TIMEZONE, i.e. the old IST behaviour.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { DEFAULT_ORG_TIMEZONE, normalizeTimeZone } from './org-timezone.util.js';

const storage = new AsyncLocalStorage<{ timeZone: string }>();

export function currentOrgTimezone(): string {
  return storage.getStore()?.timeZone ?? DEFAULT_ORG_TIMEZONE;
}

export function runWithOrgTimezone<T>(timeZone: string, fn: () => T): T {
  return storage.run({ timeZone: normalizeTimeZone(timeZone) ?? DEFAULT_ORG_TIMEZONE }, fn);
}
