import { GST_RATE, chargeMinor, type BillingInterval, type BillingPlanId } from './billing-plans.js';
import type { BillingCurrency } from './billing-currency.util.js';
import type { RazorpaySubscription } from './razorpay.client.js';

/** organizations.settings.billing — the org's online (Razorpay) subscription. */
/** A plan Leadhood priced for one workspace (System Console → custom plan link). */
export type CustomPlan = {
  name: string;
  /** Per interval: rupees before GST, or US dollars (no GST added) when currency is USD. */
  price: number;
  /** Missing = INR (plans made before US dollar prices). */
  currency?: BillingCurrency;
  interval: BillingInterval;
  /** null = no limit. */
  users: number | null;
  whatsappNumbers: number | null;
};

export type OrgBilling = {
  provider: 'razorpay';
  subscriptionId: string;
  plan: BillingPlanId | 'custom';
  custom?: CustomPlan | null;
  interval: BillingInterval;
  /** What the subscription is charged in. Missing = INR (started before US dollar prices). */
  currency?: BillingCurrency;
  /** Razorpay subscription status: created | authenticated | active | pending | halted | cancelled | completed | expired */
  status: string;
  currentPeriodStart?: string | null;
  currentPeriodEnd: string | null;
  /** Owner cancelled: the plan runs to currentPeriodEnd. Razorpay is only told ~a day before renewal,
   * so a Resume before then needs no new payment. */
  cancelAtPeriodEnd: boolean;
  cancelRequestedAt?: string | null;
  /** The cancel has been sent to Razorpay (no undo there; a Resume then needs a new mandate). */
  razorpayCancelSent?: boolean;
  shortUrl: string | null;
  lastPaymentId?: string | null;
  /** A plan change waiting for its new Razorpay subscription (see changeKind). */
  pendingChange?: PendingPlanChange | null;
  updatedAt: string;
};

export type PendingPlanChange = {
  subscriptionId: string;
  plan: BillingPlanId | 'custom';
  custom?: CustomPlan | null;
  interval: BillingInterval;
  currency?: BillingCurrency;
  /** upgrade = starts now, unused days of the old plan refunded; scheduled = starts when the paid period ends. */
  kind: 'upgrade' | 'scheduled';
  startsAt: string | null;
  createdAt: string;
  /** Razorpay hosted page for this subscription (custom plan offers). */
  shortUrl?: string | null;
  /** Set by whoever applies the change first (webhook or checkout return), so it runs once. */
  claimedAt?: string | null;
};

type PlanRef = { plan: BillingPlanId | 'custom'; interval: BillingInterval; custom?: CustomPlan | null; currency?: BillingCurrency };

/** What Razorpay charges for a custom plan, in the smallest unit: paise with GST, or US cents. */
export const customChargePaise = (c: CustomPlan) =>
  c.currency === 'USD' ? Math.round(c.price * 100) : Math.round(c.price * 100 * (1 + GST_RATE));

/** Per-month charge (smallest unit of the plan's currency), to compare plans across intervals. */
const monthlyPaise = (p: PlanRef) => {
  const charge =
    p.plan === 'custom' ? (p.custom ? customChargePaise(p.custom) : 0) : chargeMinor(p.plan, p.interval, p.currency ?? 'INR');
  return p.interval === 'yearly' ? charge / 12 : charge;
};

/**
 * Moving to a bigger plan, or from monthly to yearly, starts now (it costs more today);
 * anything smaller starts when the paid period ends.
 */
export function changeKind(from: PlanRef, to: PlanRef): 'same' | 'upgrade' | 'downgrade' {
  if (from.plan !== 'custom' && from.plan === to.plan && from.interval === to.interval) return 'same';
  if (from.plan !== 'custom' && from.plan === to.plan) return to.interval === 'yearly' ? 'upgrade' : 'downgrade';
  return monthlyPaise(to) > monthlyPaise(from) ? 'upgrade' : 'downgrade';
}

/** Paise to give back for the unused part of a paid period (pro-rata by time). */
export function proRataRefundPaise(
  paidPaise: number,
  periodStart: string | null | undefined,
  periodEnd: string | null | undefined,
  now: Date = new Date(),
): number {
  if (!paidPaise || !periodStart || !periodEnd) return 0;
  const start = new Date(periodStart).getTime();
  const end = new Date(periodEnd).getTime();
  const total = end - start;
  const left = end - now.getTime();
  if (!(total > 0) || !(left > 0)) return 0;
  return Math.max(0, Math.floor((paidPaise * Math.min(left, total)) / total));
}

/** The org still has paid days left on its current subscription (even if renewal was stopped). */
export function hasPaidPeriod(billing: OrgBilling | null, now: Date = new Date()): boolean {
  if (!billing?.currentPeriodEnd) return false;
  if (!['authenticated', 'active', 'pending', 'cancelled'].includes(billing.status)) return false;
  return new Date(billing.currentPeriodEnd).getTime() > now.getTime();
}

/** settings.billingHistory — what survives plan changes: every subscription made. */
export type BillingHistory = {
  subscriptionIds?: string[];
  /** First time a plan was paid. */
  firstPaidAt?: string | null;
};

export type PaidInvoice = {
  paymentId: string;
  paidAt: number;
  /** Smallest unit of `currency` (paise / US cents). */
  amount: number;
  refunded: number;
  billingStart: number | null;
  subscriptionId: string;
  currency?: BillingCurrency;
};

/** Two paid invoices for the same period of one subscription: every one after the first is a double charge. */
export function duplicateCharges(payments: PaidInvoice[]): PaidInvoice[] {
  const seen = new Map<string, PaidInvoice>();
  const dupes: PaidInvoice[] = [];
  for (const p of [...payments].sort((a, b) => a.paidAt - b.paidAt)) {
    if (p.billingStart == null) continue;
    const key = `${p.subscriptionId}:${p.billingStart}`;
    if (seen.has(key)) dupes.push(p);
    else seen.set(key, p);
  }
  return dupes;
}

export function parseOrgBilling(raw: unknown): OrgBilling | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, any>;
  if (b.provider !== 'razorpay' || typeof b.subscriptionId !== 'string') return null;
  return b as OrgBilling;
}

/** A subscription that is paying (or set up to pay) blocks starting a second one. */
export function hasLiveSubscription(billing: OrgBilling | null): boolean {
  return !!billing && ['authenticated', 'active', 'pending'].includes(billing.status) && !billing.cancelAtPeriodEnd;
}

const unixToIso = (s: number | null | undefined) =>
  typeof s === 'number' && s > 0 ? new Date(s * 1000).toISOString() : null;

/**
 * Settings patch for a Razorpay subscription state (webhook or checkout return).
 * `subscription` is the access block resolveSubscription reads; it is only set when
 * access changes, so a cancelled plan keeps working until its paid period ends.
 */
export function billingPatchFromRazorpay(
  sub: RazorpaySubscription,
  prev: OrgBilling,
  opts: { paymentId?: string | null; now?: Date } = {},
): { billing: OrgBilling; subscription?: Record<string, unknown> } {
  const now = opts.now ?? new Date();
  const currentPeriodEnd = unixToIso(sub.current_end) ?? prev.currentPeriodEnd;
  const billing: OrgBilling = {
    ...prev,
    status: sub.status,
    currentPeriodStart: unixToIso(sub.current_start) ?? prev.currentPeriodStart ?? null,
    currentPeriodEnd,
    cancelAtPeriodEnd:
      ['cancelled', 'completed', 'expired'].includes(sub.status) || prev.cancelAtPeriodEnd,
    lastPaymentId: opts.paymentId ?? prev.lastPaymentId ?? null,
    updatedAt: now.toISOString(),
  };

  if (sub.status === 'active' || sub.status === 'authenticated') {
    // Authenticated = mandate set, first charge on its way: two days until the charge webhook.
    const paidUntil =
      currentPeriodEnd ?? new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000).toISOString();
    return {
      billing,
      subscription: { plan: prev.plan, status: 'active', trialEndsAt: null, paidUntil },
    };
  }
  if (sub.status === 'halted') {
    // Every renewal retry failed.
    return {
      billing,
      subscription: { plan: prev.plan, status: 'expired', trialEndsAt: null, paidUntil: currentPeriodEnd },
    };
  }
  return { billing };
}
