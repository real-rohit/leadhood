import { addDaysToKey, zonedDateKey, zonedKeyStart } from '../../../shared/utils/org-timezone.util.js';
import { LEAD_SOURCE_LABELS, isLeadSource } from './lead-source.util.js';

/** Named periods the lead counts understand (org calendar days). */
export const LEAD_PERIODS = ['today', 'yesterday', 'this_week', 'last_7_days', 'this_month', 'last_month', 'last_30_days'] as const;
export type LeadPeriod = (typeof LEAD_PERIODS)[number];

export type LeadPeriodRange = {
  /** UTC instant of the first moment (inclusive). */
  start: Date;
  /** UTC instant just after the last moment (exclusive). */
  end: Date;
  /** First and last org calendar day, YYYY-MM-DD. */
  fromDay: string;
  toDay: string;
  /** The period name, or "custom" for from / to. */
  period: LeadPeriod | 'custom';
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The [start, end) range of a period in the org's time zone. `from` / `to` (YYYY-MM-DD, both
 * inclusive) win over `period`; only one of them = that single side, the other is today.
 * Weeks start on Monday. Unknown input → today.
 */
export function resolveLeadPeriod(
  input: { period?: string | null; from?: string | null; to?: string | null },
  timeZone: string,
  now: Date = new Date(),
): LeadPeriodRange {
  const today = zonedDateKey(now, timeZone);
  const range = (fromDay: string, toDay: string, period: LeadPeriodRange['period']): LeadPeriodRange => {
    const [a, b] = fromDay <= toDay ? [fromDay, toDay] : [toDay, fromDay];
    return { start: zonedKeyStart(a, timeZone), end: zonedKeyStart(addDaysToKey(b, 1), timeZone), fromDay: a, toDay: b, period };
  };
  const from = typeof input.from === 'string' && DAY.test(input.from.trim()) ? input.from.trim() : null;
  const to = typeof input.to === 'string' && DAY.test(input.to.trim()) ? input.to.trim() : null;
  if (from || to) return range(from ?? to!, to ?? (from! > today ? from! : today), 'custom');

  const period = (LEAD_PERIODS as readonly string[]).includes(String(input.period || '')) ? (input.period as LeadPeriod) : 'today';
  switch (period) {
    case 'yesterday': {
      const y = addDaysToKey(today, -1);
      return range(y, y, period);
    }
    case 'this_week': {
      // ISO weekday of today in the org zone (Monday = 1).
      const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay() || 7;
      return range(addDaysToKey(today, 1 - weekday), today, period);
    }
    case 'last_7_days':
      return range(addDaysToKey(today, -6), today, period);
    case 'last_30_days':
      return range(addDaysToKey(today, -29), today, period);
    case 'this_month':
      return range(`${today.slice(0, 8)}01`, today, period);
    case 'last_month': {
      const firstThis = `${today.slice(0, 8)}01`;
      const lastPrev = addDaysToKey(firstThis, -1);
      return range(`${lastPrev.slice(0, 8)}01`, lastPrev, period);
    }
    default:
      return range(today, today, 'today');
  }
}

/** The breakdown the agent / MCP reads: biggest source first, with % and a Meta-ads total. */
export function leadSourceBreakdownResult(
  rows: Array<{ source: unknown; count: unknown }>,
  range: LeadPeriodRange,
  timeZone: string,
) {
  const merged = new Map<string, number>();
  for (const r of rows) {
    const key = String(r.source || 'import');
    merged.set(key, (merged.get(key) ?? 0) + (Number(r.count) || 0));
  }
  const sources = [...merged]
    .filter(([, count]) => count > 0)
    .map(([source, count]) => ({ source, label: isLeadSource(source) ? LEAD_SOURCE_LABELS[source] : source, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const total = sources.reduce((n, r) => n + r.count, 0);
  const metaAds = sources.filter((r) => r.source === 'meta_form' || r.source === 'meta_ctwa').reduce((n, r) => n + r.count, 0);
  return {
    period: range.period,
    from: range.fromDay,
    to: range.toDay,
    timeZone,
    total,
    metaAds,
    sources: sources.map((r) => ({ ...r, percent: total ? Math.round((r.count / total) * 1000) / 10 : 0 })),
    note: 'Counts leads created in the period (org time). Meta ads = Meta form ad + Meta click-to-WhatsApp ad. WhatsApp = the customer wrote to a WhatsApp number on their own (no ad matched).',
  };
}
