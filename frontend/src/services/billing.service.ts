import api from '@/utils/api';
import type { OrgSubscription } from '@/services/onboarding.service';

export type BillingPlanId = 'starter' | 'growth' | 'business';
export type BillingInterval = 'monthly' | 'yearly';
/** INR = India (GST added); USD = every other country (no GST added). */
export type BillingCurrency = 'INR' | 'USD';

/** "₹2,999" / "$100" (decimals only when the amount has paise / cents). */
export const money = (n: number, currency: BillingCurrency = 'INR') =>
  `${currency === 'USD' ? '$' : '₹'}${n.toLocaleString(currency === 'USD' ? 'en-US' : 'en-IN', {
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
  })}`;

export interface BillingPlan {
  id: BillingPlanId;
  name: string;
  users: number;
  whatsappNumbers: number;
  /** Missing = INR (older backends). */
  currency?: BillingCurrency;
  /** `withGst` is the amount charged: with 18% GST in rupees, the plain price in US dollars. */
  monthly: { price: number; withGst: number };
  yearly: { price: number; withGst: number };
  /** AI credits each month (older backends leave it out). */
  aiCredits?: number;
  /** Credits a new workspace gets once for its trial. */
  trialCredits?: number;
  /** Whether this plan may buy top-up packs. */
  topupAllowed?: boolean;
  /** Top-up packs on sale: price in the plan's currency (rupees before GST, or US dollars) → credits. */
  topupPacks?: { price?: number; priceInr?: number; credits: number }[];
  topupValidityDays?: number;
}

export interface OrgBilling {
  subscriptionId: string;
  plan: BillingPlanId | 'custom';
  /** A plan Leadhood priced for this workspace. */
  custom?: { name: string; price: number; currency?: BillingCurrency; interval: BillingInterval; users: number | null; whatsappNumbers: number | null } | null;
  interval: BillingInterval;
  currency?: BillingCurrency;
  status: string;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelRequestedAt?: string | null;
  razorpayCancelSent?: boolean;
  shortUrl: string | null;
  pendingChange?: {
    subscriptionId: string;
    plan: BillingPlanId | 'custom';
    interval: BillingInterval;
    kind: 'upgrade' | 'scheduled';
    startsAt: string | null;
  } | null;
}

export interface CustomPlanInfo {
  name: string;
  price: number;
  interval: BillingInterval;
  users: number | null;
  whatsappNumbers: number | null;
}

/** A plan Leadhood made for this workspace, waiting for its first payment. */
export interface CustomPlanOffer {
  subscriptionId: string;
  shortUrl: string | null;
  plan: CustomPlanInfo;
  currency?: BillingCurrency;
  /** The amount charged: with GST in rupees, the plain price in US dollars. */
  amountWithGst: number;
  replacesCurrentPlan: boolean;
}

export interface BillingStatus {
  configured: boolean;
  /** What this workspace pays in. */
  currency?: BillingCurrency;
  keyId: string | null;
  customOffer: CustomPlanOffer | null;
  plans: BillingPlan[];
  subscription: OrgSubscription;
  billing: OrgBilling | null;
  limits: { plan: string; users: number | null; whatsappNumbers: number | null };
  usage: { users: number; pendingInvites: number; whatsappNumbers: number };
}

export interface BillingCheckout {
  keyId: string;
  subscriptionId: string;
  shortUrl: string | null;
  name: string;
  description: string;
  currency?: BillingCurrency;
  amountWithGst: number;
  prefill: { name: string; email: string };
  /** new = first plan; upgrade = starts now, old plan's unused days refunded; scheduled = starts at startsAt. */
  kind: 'new' | 'upgrade' | 'scheduled';
  startsAt: string | null;
  refundEstimate: number;
}

/** Settings → Plan & Billing (owner). */
export const billingService = {
  status: () => api.get<BillingStatus>('/billing/status'),
  checkout: (plan: BillingPlanId, interval: BillingInterval) =>
    api.post<BillingCheckout>('/billing/checkout', { plan, interval }),
  verify: (body: Record<string, string>) => api.post<BillingStatus>('/billing/verify', body),
  refresh: () => api.post<BillingStatus>('/billing/refresh'),
  cancel: () => api.post<BillingStatus>('/billing/cancel'),
  resume: () =>
    api.post<{ resumed: true; status: BillingStatus } | { resumed: false; checkout: BillingCheckout }>('/billing/resume'),
  invoices: () => api.get<BillingInvoice[]>('/billing/invoices'),
  invoicePdf: (id: string) => api.get<{ url: string; fileName: string }>(`/billing/invoices/${id}/pdf`),
  resendInvoice: (id: string) => api.post<{ ok: boolean; to: string | null }>(`/billing/invoices/${id}/resend`),
  details: () => api.get<BillingDetails>('/billing/details'),
  saveDetails: (body: BillingDetails) => api.put<BillingDetails>('/billing/details', body),
};

/** An invoice for one Leadhood payment (plan, custom plan or AI top-up): a GST tax invoice in rupees, an export invoice in US dollars. */
export interface BillingInvoice {
  id: string;
  number: string;
  kind: 'plan' | 'custom' | 'topup';
  description: string;
  taxable: number;
  gst: number;
  total: number;
  currency?: BillingCurrency;
  issuedAt: string;
  emailTo: string | null;
  emailedAt: string | null;
}

/** Buyer details printed on the workspace's invoices. */
export interface BillingDetails {
  legalName?: string | null;
  gstin?: string | null;
  address?: string | null;
  stateCode?: string | null;
  email?: string | null;
}

const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';

/** Loads Razorpay Checkout once. */
export function loadRazorpayCheckout(): Promise<any> {
  const w = window as any;
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${CHECKOUT_SRC}"]`);
    const script = existing ?? document.createElement('script');
    script.src = CHECKOUT_SRC;
    script.async = true;
    script.onload = () => resolve(w.Razorpay);
    script.onerror = () => reject(new Error('Could not load Razorpay Checkout'));
    if (!existing) document.body.appendChild(script);
  });
}
