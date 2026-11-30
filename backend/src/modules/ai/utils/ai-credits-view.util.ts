import type { OrgCreditStatus } from '../services/ai-credits.service.js';
import { displayCredits } from './ai-credits.util.js';

/**
 * What a customer sees of its AI credits: whole credits, %, reset date and the next step. Never
 * rupees, USD or the margin (those stay in System Console).
 */
export function customerCreditView(st: OrgCreditStatus | null) {
  if (!st) return { enabled: false, unlimited: true, billedBy: 'org' as const, creditsPerUsd: 0 };
  const unlimited = !st.enabled || st.billedBy !== 'platform';
  return {
    enabled: st.enabled,
    /** Exempt, own key (BYOK) or credits off: nothing to count down. */
    unlimited,
    ownKey: st.billedBy === 'byok',
    plan: st.plan,
    period: st.period,
    resetsAt: st.resetsAt,
    allowance: displayCredits(st.balance.allowance),
    used: displayCredits(st.balance.used),
    topupLeft: displayCredits(st.balance.topupLeft),
    left: displayCredits(st.balance.left),
    usedPct: st.exhausted ? 100 : Math.min(100, st.balance.usedPct),
    warnPct: st.warnPct,
    warning: !unlimited && st.warning,
    exhausted: !unlimited && st.exhausted,
    upsell: unlimited ? ('none' as const) : st.upsell,
    /** Credits per US dollar of AI cost: screens turn a USD cost or cap into credits with it. */
    creditsPerUsd: st.creditsPerUsd,
  };
}
