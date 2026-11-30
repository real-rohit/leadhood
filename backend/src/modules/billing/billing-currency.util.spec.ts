import {
  billingCurrencyOf,
  currencyForPhones,
  currencyForTimezone,
  formatMoney,
  isBillingCurrency,
  runningPlanCurrency,
} from './billing-currency.util.js';

describe('billing currency', () => {
  it('India pays in rupees, every other timezone in US dollars', () => {
    expect(currencyForTimezone('Asia/Kolkata')).toBe('INR');
    expect(currencyForTimezone('Asia/Calcutta')).toBe('INR');
    expect(currencyForTimezone('Asia/Dubai')).toBe('USD');
    expect(currencyForTimezone('America/New_York')).toBe('USD');
    expect(currencyForTimezone('')).toBeNull();
    expect(currencyForTimezone(undefined)).toBeNull();
    // A server default says nothing about the country.
    expect(currencyForTimezone('UTC')).toBeNull();
    expect(currencyForTimezone('Etc/UTC')).toBeNull();
    expect(billingCurrencyOf({ timezone: 'UTC' })).toBe('INR');
  });

  it('reads the country of the WhatsApp numbers: any Indian number means India', () => {
    expect(currencyForPhones(['919876543210'])).toBe('INR');
    expect(currencyForPhones(['+91 98765 43210', '971501234567'])).toBe('INR');
    expect(currencyForPhones(['971501234567'])).toBe('USD');
    expect(currencyForPhones(['+44 7911 123456'])).toBe('USD');
    // No country code, Meta test numbers, empty: no signal.
    expect(currencyForPhones(['9876543210'])).toBeNull();
    expect(currencyForPhones(['15551234567'])).toBeNull();
    expect(currencyForPhones([null, '', undefined])).toBeNull();
    expect(currencyForPhones([])).toBeNull();
  });

  it('defaults to rupees when nothing is known', () => {
    expect(billingCurrencyOf(null)).toBe('INR');
    expect(billingCurrencyOf({})).toBe('INR');
  });

  it('reads the timezone of the workspace (also from business hours)', () => {
    expect(billingCurrencyOf({ timezone: 'Europe/London' })).toBe('USD');
    expect(billingCurrencyOf({ businessHours: { timezone: 'Asia/Kolkata' } })).toBe('INR');
  });

  it('a saved currency wins over the timezone, so a timezone change cannot move the price list', () => {
    expect(billingCurrencyOf({ billingCurrency: 'USD', timezone: 'Asia/Kolkata' })).toBe('USD');
    expect(billingCurrencyOf({ billingCurrency: 'INR', timezone: 'Europe/London' })).toBe('INR');
    expect(billingCurrencyOf({ billingCurrency: 'EUR', timezone: 'Europe/London' })).toBe('USD');
  });

  it('a running plan keeps its currency, even over a saved one; one from before US dollar prices is a rupee plan', () => {
    const live = { provider: 'razorpay', subscriptionId: 's', status: 'active' };
    expect(billingCurrencyOf({ billing: { ...live, currency: 'USD' }, timezone: 'Asia/Kolkata' })).toBe('USD');
    expect(billingCurrencyOf({ billing: { ...live, currency: 'USD' }, billingCurrency: 'INR' })).toBe('USD');
    expect(billingCurrencyOf({ billing: live, timezone: 'Europe/London' })).toBe('INR');
    expect(billingCurrencyOf({ billing: live, billingCurrency: 'USD' })).toBe('INR');
    // An unpaid checkout does not pin the workspace.
    expect(billingCurrencyOf({ billing: { ...live, status: 'created', currency: 'USD' }, timezone: 'Asia/Kolkata' })).toBe('INR');
    expect(billingCurrencyOf({ billing: { ...live, status: 'created' }, timezone: 'Europe/London' })).toBe('USD');
  });

  it('a cancelled plan counts as running until its paid period ends', () => {
    const cancelled = { provider: 'razorpay', subscriptionId: 's', status: 'cancelled', currency: 'USD' };
    const future = new Date(Date.now() + 5 * 24 * 3600e3).toISOString();
    const past = new Date(Date.now() - 24 * 3600e3).toISOString();
    expect(runningPlanCurrency({ ...cancelled, currentPeriodEnd: future })).toBe('USD');
    expect(runningPlanCurrency({ ...cancelled, currentPeriodEnd: past })).toBeNull();
    expect(runningPlanCurrency(null)).toBeNull();
    expect(billingCurrencyOf({ billing: { ...cancelled, currentPeriodEnd: past }, billingCurrency: 'INR' })).toBe('INR');
  });

  it('formats money with the right sign', () => {
    expect(formatMoney(2999)).toBe('₹2,999');
    expect(formatMoney(3538.82, 'INR')).toBe('₹3,538.82');
    expect(formatMoney(100, 'USD')).toBe('$100');
    expect(formatMoney(1234.5, 'USD')).toBe('$1,234.50');
    expect(isBillingCurrency('USD')).toBe(true);
    expect(isBillingCurrency('usd')).toBe(false);
  });
});
