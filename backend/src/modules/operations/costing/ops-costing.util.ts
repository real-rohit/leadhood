import { opsCostingEnabled } from '../forms/ops-forms-flags.js';
import { resolveOrgTimezone } from '../../../shared/utils/org-timezone.util.js';

/** Pure helpers for Operations costing (no DB). docs/ops-costing-plan.md */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** "YYYY-MM-DD" for a moment in a time zone. */
export function dateKeyIn(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** A real calendar date "YYYY-MM-DD", or null. */
export function parseDateKey(raw: unknown): string | null {
  const s = typeof raw === 'string' ? raw.trim().slice(0, 10) : '';
  if (!DATE_RE.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s
    ? null
    : s;
}

/**
 * Org settings with `opsCosting.startedOn` stamped the first time costing is on,
 * as the day in the org's time zone (same as rates). Never moves; off → unchanged.
 */
export function withCostingStart(
  settings: Record<string, unknown>,
  now: Date,
): Record<string, unknown> {
  if (!opsCostingEnabled(settings)) return settings;
  const cur = (settings.opsCosting ?? {}) as Record<string, unknown>;
  if (parseDateKey(cur.startedOn)) return settings;
  return {
    ...settings,
    opsCosting: {
      ...cur,
      startedOn: dateKeyIn(now, resolveOrgTimezone(settings)),
    },
  };
}

export interface RateRow {
  id: string;
  rate: string | number;
  effectiveFrom: string;
}

/** The rate valid on a day: the latest effective_from on or before it (null = none yet). */
export function rateOn<T extends RateRow>(rates: T[], day: string): T | null {
  let best: T | null = null;
  for (const r of rates) {
    if (r.effectiveFrom > day) continue;
    if (!best || r.effectiveFrom > best.effectiveFrom) best = r;
  }
  return best;
}

/** A rate the owner typed: ≥ 0, at most 4 decimals, below numeric(14,4). */
export function parseRate(raw: unknown): number | null {
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string'
        ? Number(raw.replace(/,/g, '').trim())
        : NaN;
  if (!Number.isFinite(n) || n < 0 || n >= 1e10) return null;
  return Math.round(n * 10_000) / 10_000;
}

/** Trimmed text with inner spaces collapsed, cut to max; empty → null. */
export function cleanText(raw: unknown, max: number): string | null {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : '';
  return s ? s.slice(0, max) : null;
}
