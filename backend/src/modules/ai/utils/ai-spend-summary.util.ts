import type { OrgCreditStatus } from '../services/ai-credits.service.js';
import { displayCredits, type CreditPlanKey } from './ai-credits.util.js';

/**
 * AI spend summary for the dashboard header widget (owner / admin) and get_ai_spend_summary.
 * Credits only, never money: the customer-facing rule of ai-credits-view.util.ts holds here too.
 * Pure helpers, no I/O.
 */

/** India time, same as the credit period (creditPeriod / periodRange in ai-credits.util.ts). */
export const SPEND_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;

export interface SpendPeriodStarts {
  /** Today 00:00 IST, as a UTC instant. */
  dayStart: Date;
  /** Monday 00:00 IST of this week. */
  weekStart: Date;
  /** 1st of this month 00:00 IST (the start of the monthly credit period). */
  monthStart: Date;
  /** The earliest of the three: one query from here covers them all. */
  from: Date;
}

/** Start of today, this week (Monday) and this month in India time. */
export function spendPeriodStarts(now: Date = new Date()): SpendPeriodStarts {
  // Shift to IST wall-clock time, take the calendar fields in UTC, shift back.
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const y = ist.getUTCFullYear();
  const mo = ist.getUTCMonth();
  const d = ist.getUTCDate();
  const dayStart = new Date(Date.UTC(y, mo, d) - IST_OFFSET_MS);
  // getUTCDay: 0 = Sunday … 6 = Saturday; days since Monday = (dow + 6) % 7.
  const sinceMonday = (ist.getUTCDay() + 6) % 7;
  const weekStart = new Date(dayStart.getTime() - sinceMonday * DAY_MS);
  const monthStart = new Date(Date.UTC(y, mo, 1) - IST_OFFSET_MS);
  const from = weekStart < monthStart ? weekStart : monthStart;
  return { dayStart, weekStart, monthStart, from };
}

/**
 * metered: credits count against the plan (quota, warning, CTA).
 * internal: exempt org (Leadhood, Stone eXpert …): metered, never billed, no limit.
 * not_enforced: credits are off platform-wide; spend is logged but nothing is limited.
 * own_key: the org pays its AI vendor itself (BYOK / own key); no credits are used.
 */
export type SpendMode = 'metered' | 'internal' | 'not_enforced' | 'own_key';

export interface SpendSummary {
  mode: SpendMode;
  /** Credits are enforced platform-wide. */
  enabled: boolean;
  exempt: boolean;
  billedBy: OrgCreditStatus['billedBy'];
  plan: CreditPlanKey | null;
  /** Credits used today / this week / this month (2 decimals; counted calls only). */
  today: number;
  week: number;
  month: number;
  /** Plan grant + adjustments for the credit period; null = no limit (internal, own key, not enforced). */
  quotaTotal: number | null;
  /** Credits used in the credit period (month, or the whole trial). */
  quotaUsed: number;
  /** Plan credits left plus top-ups; null when there is no limit. */
  remaining: number | null;
  /** 0–100; 0 when there is no limit. */
  usedPct: number;
  warnPct: number;
  warning: boolean;
  exhausted: boolean;
  /** Paid top-up credits not used yet. */
  topupBalance: number;
  /** The plan may buy credit packs (topupPlans). */
  canBuyTopup: boolean;
  /** What the widget offers: buy a pack, upgrade the plan, or nothing. */
  cta: 'topup' | 'upgrade' | 'none';
  /** "2026-11", or "trial" for the whole trial. */
  creditPeriod: string | null;
  resetsAt: string | null;
  periods: { timezone: string; dayStart: string; weekStart: string; monthStart: string };
  generatedAt: string;
}

const round2 = (n: number) => Math.round((Number.isFinite(n) ? Math.max(0, n) : 0) * 100) / 100;

export function spendMode(st: Pick<OrgCreditStatus, 'enabled' | 'billedBy'> | null): SpendMode {
  if (!st) return 'not_enforced';
  if (st.billedBy === 'exempt') return 'internal';
  if (st.billedBy === 'byok' || st.billedBy === 'org') return 'own_key';
  return st.enabled ? 'metered' : 'not_enforced';
}

/** Builds the summary from the org's credit status, its spend per period and the top-up plans. */
export function buildSpendSummary(input: {
  status: OrgCreditStatus | null;
  spend: { today: number; week: number; month: number };
  topupPlans: CreditPlanKey[];
  starts: SpendPeriodStarts;
  now?: Date;
}): SpendSummary {
  const st = input.status;
  const mode = spendMode(st);
  const limited = mode === 'metered';
  const canBuyTopup = !!st && input.topupPlans.includes(st.plan);
  const quotaTotal = limited && st ? displayCredits(st.balance.allowance) : null;
  return {
    mode,
    enabled: !!st?.enabled,
    exempt: mode === 'internal',
    billedBy: st?.billedBy ?? 'platform',
    plan: st?.plan ?? null,
    today: round2(input.spend.today),
    week: round2(input.spend.week),
    month: round2(input.spend.month),
    quotaTotal,
    quotaUsed: st ? displayCredits(st.balance.used) : 0,
    remaining: limited && st ? displayCredits(st.balance.left) : null,
    usedPct: limited && st ? (st.exhausted ? 100 : Math.min(100, st.balance.usedPct)) : 0,
    warnPct: st?.warnPct ?? 80,
    warning: limited && !!st?.warning,
    exhausted: limited && !!st?.exhausted,
    topupBalance: st ? displayCredits(st.balance.topupLeft) : 0,
    canBuyTopup,
    // Internal and own-key orgs are never asked to pay; credits off = nothing to sell yet.
    cta: !limited ? 'none' : canBuyTopup ? 'topup' : 'upgrade',
    creditPeriod: st?.period ?? null,
    resetsAt: st?.resetsAt ?? null,
    periods: {
      timezone: SPEND_TIMEZONE,
      dayStart: input.starts.dayStart.toISOString(),
      weekStart: input.starts.weekStart.toISOString(),
      monthStart: input.starts.monthStart.toISOString(),
    },
    generatedAt: (input.now ?? new Date()).toISOString(),
  };
}
