/**
 * Billing currency of a workspace. India pays in rupees (GST added); every other country pays in
 * US dollars (export of services: no GST added). Pure helpers with no imports, so the AI credits
 * code can read them without loading the billing module.
 */
export type BillingCurrency = 'INR' | 'USD';

export const BILLING_CURRENCIES: BillingCurrency[] = ['INR', 'USD'];

export function isBillingCurrency(v: unknown): v is BillingCurrency {
  return v === 'INR' || v === 'USD';
}

const INDIA_TIMEZONES = ['asia/kolkata', 'asia/calcutta'];
/** Server defaults, not a place: they say nothing about the country. */
const NO_PLACE_TIMEZONES = ['utc', 'etc/utc', 'gmt', 'etc/gmt', 'universal', 'etc/universal', 'zulu'];

/** The currency a timezone points to; null when the workspace has no timezone yet (or only UTC). */
export function currencyForTimezone(timezone: unknown): BillingCurrency | null {
  const tz = typeof timezone === 'string' ? timezone.trim().toLowerCase() : '';
  if (!tz || NO_PLACE_TIMEZONES.includes(tz)) return null;
  return INDIA_TIMEZONES.includes(tz) ? 'INR' : 'USD';
}

/**
 * The currency the workspace's own WhatsApp numbers point to: any Indian number (+91, 12 digits)
 * means India; otherwise a full number of another country means outside India. Numbers without a
 * country code (10 digits) and Meta's test numbers (+1 555…) say nothing. Null = no signal.
 */
export function currencyForPhones(numbers: ReadonlyArray<string | null | undefined>): BillingCurrency | null {
  let foreign = false;
  for (const raw of numbers) {
    const d = String(raw ?? '').replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('91')) return 'INR';
    if (d.length >= 11 && d.length <= 15 && !d.startsWith('1555')) foreign = true;
  }
  return foreign ? 'USD' : null;
}

/**
 * The currency of the plan the workspace is paying for right now (renewing, or cancelled but still
 * inside its paid period); null when no plan is running. A plan from before US dollar prices is a
 * rupee plan. Plan changes and resumes are charged in this currency, so it also decides which
 * price list is shown.
 */
export function runningPlanCurrency(billing: unknown, now: Date = new Date()): BillingCurrency | null {
  const b = billing && typeof billing === 'object' ? (billing as Record<string, any>) : null;
  if (!b || b.provider !== 'razorpay') return null;
  const renewing = ['authenticated', 'active', 'pending'].includes(b.status);
  const paidOut = b.status === 'cancelled' && !!b.currentPeriodEnd && new Date(b.currentPeriodEnd).getTime() > now.getTime();
  if (!renewing && !paidOut) return null;
  return isBillingCurrency(b.currency) ? b.currency : 'INR';
}

/**
 * What the workspace is charged in:
 * 1. the currency of its running plan (so the price list shown always matches what is charged);
 * 2. `settings.billingCurrency`: set by a Leadhood super admin, or fixed the first time the
 *    workspace opens Plan & Billing (so changing the timezone later cannot change the price list);
 * 3. its timezone (India → INR, anywhere else → USD);
 * 4. INR when nothing is known yet.
 */
export function billingCurrencyOf(settings: Record<string, any> | null | undefined): BillingCurrency {
  const s = settings || {};
  const running = runningPlanCurrency(s.billing);
  if (running) return running;
  if (isBillingCurrency(s.billingCurrency)) return s.billingCurrency;
  return currencyForTimezone(s.timezone || s.businessHours?.timezone) ?? 'INR';
}

/** "₹2,999" / "$100" (two decimals only when the amount has cents / paise). */
export function formatMoney(amount: number, currency: BillingCurrency = 'INR'): string {
  const whole = Number.isInteger(amount);
  const text = amount.toLocaleString(currency === 'USD' ? 'en-US' : 'en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${currency === 'USD' ? '$' : '₹'}${text}`;
}
