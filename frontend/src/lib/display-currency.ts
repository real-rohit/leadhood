'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * Display currency for the website pricing (#pricing). There are two price lists (Razorpay,
 * backend billing-plans.ts): businesses in India are priced and billed in INR; businesses in every
 * other country are priced and billed in USD (its own prices, not the rupee ones converted). A
 * visitor who picks INR sees the India list; any other currency sees the USD list, exact in USD
 * and converted and rounded in other currencies, with a note that checkout is in US dollars. The
 * currency is guessed from the browser's time zone (no IP lookup) and the visitor can change it;
 * the choice is kept in localStorage.
 *
 * INR_PER: approximate rupees for one unit of each currency (November 2026: USD 93, the others
 * moved with it; NPR is pegged at 1.6 per rupee). They only drive the shown estimate; update them
 * here when a rate drifts more than a few percent.
 */
export const INR_PER = {
  INR: 1,
  USD: 93,
  EUR: 108,
  GBP: 124,
  CHF: 116,
  AED: 25.4,
  SAR: 24.8,
  QAR: 25.6,
  KWD: 303,
  OMR: 242,
  BHD: 247,
  CAD: 66.6,
  AUD: 61.3,
  NZD: 53.9,
  SGD: 71.9,
  MYR: 21.7,
  IDR: 0.0056,
  THB: 2.85,
  PHP: 1.59,
  VND: 0.0036,
  CNY: 13,
  JPY: 0.61,
  NPR: 0.625,
  BDT: 0.76,
  LKR: 0.31,
  PKR: 0.33,
  RUB: 1.16,
  TRY: 2.22,
  BRL: 16.9,
  MXN: 5.07,
  ZAR: 5.28,
  KES: 0.72,
  NGN: 0.061,
  EGP: 1.9,
} as const;

export type DisplayCurrency = keyof typeof INR_PER;

export const DISPLAY_CURRENCIES = Object.keys(INR_PER) as DisplayCurrency[];

const isCurrency = (v: string | null): v is DisplayCurrency => !!v && v in INR_PER;

const EURO_ZONES = [
  'Amsterdam', 'Andorra', 'Athens', 'Berlin', 'Bratislava', 'Brussels', 'Dublin', 'Helsinki',
  'Lisbon', 'Ljubljana', 'Luxembourg', 'Madrid', 'Malta', 'Monaco', 'Paris', 'Riga', 'Rome',
  'San_Marino', 'Tallinn', 'Vatican', 'Vienna', 'Vilnius', 'Zagreb',
];

/** Time zone (IANA) → currency. Exact zones first, then a region default. */
const ZONE_CURRENCY: Record<string, DisplayCurrency> = {
  'Asia/Kolkata': 'INR',
  'Asia/Calcutta': 'INR',
  'Asia/Dubai': 'AED',
  'Asia/Riyadh': 'SAR',
  'Asia/Qatar': 'QAR',
  'Asia/Kuwait': 'KWD',
  'Asia/Muscat': 'OMR',
  'Asia/Bahrain': 'BHD',
  'Asia/Singapore': 'SGD',
  'Asia/Kuala_Lumpur': 'MYR',
  'Asia/Jakarta': 'IDR',
  'Asia/Makassar': 'IDR',
  'Asia/Jayapura': 'IDR',
  'Asia/Pontianak': 'IDR',
  'Asia/Bangkok': 'THB',
  'Asia/Manila': 'PHP',
  'Asia/Ho_Chi_Minh': 'VND',
  'Asia/Saigon': 'VND',
  'Asia/Shanghai': 'CNY',
  'Asia/Chongqing': 'CNY',
  'Asia/Urumqi': 'CNY',
  'Asia/Tokyo': 'JPY',
  'Asia/Kathmandu': 'NPR',
  'Asia/Katmandu': 'NPR',
  'Asia/Dhaka': 'BDT',
  'Asia/Colombo': 'LKR',
  'Asia/Karachi': 'PKR',
  'Europe/London': 'GBP',
  'Europe/Zurich': 'CHF',
  'Europe/Moscow': 'RUB',
  'Europe/Istanbul': 'TRY',
  'Asia/Istanbul': 'TRY',
  'America/Toronto': 'CAD',
  'America/Vancouver': 'CAD',
  'America/Edmonton': 'CAD',
  'America/Winnipeg': 'CAD',
  'America/Halifax': 'CAD',
  'America/St_Johns': 'CAD',
  'America/Regina': 'CAD',
  'America/Mexico_City': 'MXN',
  'America/Monterrey': 'MXN',
  'America/Tijuana': 'MXN',
  'America/Cancun': 'MXN',
  'America/Sao_Paulo': 'BRL',
  'America/Fortaleza': 'BRL',
  'America/Recife': 'BRL',
  'America/Manaus': 'BRL',
  'America/Bahia': 'BRL',
  'Pacific/Auckland': 'NZD',
  'Africa/Johannesburg': 'ZAR',
  'Africa/Nairobi': 'KES',
  'Africa/Lagos': 'NGN',
  'Africa/Cairo': 'EGP',
};
for (const city of EURO_ZONES) ZONE_CURRENCY[`Europe/${city}`] = 'EUR';

/** Best guess from the browser's time zone; INR when unknown on the server, USD for other places. */
export function guessCurrency(timeZone?: string): DisplayCurrency {
  const zone = timeZone ?? (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : '');
  if (!zone) return 'INR';
  if (ZONE_CURRENCY[zone]) return ZONE_CURRENCY[zone];
  if (zone.startsWith('Australia/')) return 'AUD';
  return 'USD';
}

/**
 * Rounded amount in `currency` for `inr` rupees. INR stays exact. Others keep three significant
 * digits (USD 34.08 → 34, VND 882,059 → 882,000); `small` amounts under 10 keep two (2.65 → 2.7),
 * so a per-day price does not round to a misleading whole number.
 */
export function convertInr(inr: number, currency: DisplayCurrency, small = false): number {
  if (currency === 'INR') return Math.round(inr);
  const v = inr / INR_PER[currency];
  if (small && v < 10) return Number(v.toPrecision(2));
  if (v < 100) return Math.round(v);
  return Number(v.toPrecision(3));
}

/** Which price list a display currency shows: India's, or the US dollar one for everyone else. */
export function priceListFor(currency: DisplayCurrency): 'INR' | 'USD' {
  return currency === 'INR' ? 'INR' : 'USD';
}

/** A US dollar price in `currency`: exact in USD, a rounded estimate in the others. */
export function convertUsd(usd: number, currency: DisplayCurrency, small = false): number {
  if (currency === 'USD') return small ? Number(usd.toPrecision(2)) : Math.round(usd * 100) / 100;
  return convertInr(usd * INR_PER.USD, currency, small);
}

export function formatMoney(amount: number, currency: DisplayCurrency): string {
  const locale = currency === 'INR' ? 'en-IN' : 'en-US';
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    }).format(amount);
  } catch {
    return `${currency} ${amount.toLocaleString(locale)}`;
  }
}

/** "US Dollar" etc. in the site language, for the currency picker. */
export function currencyName(currency: DisplayCurrency, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'currency' }).of(currency) ?? currency;
  } catch {
    return currency;
  }
}

const STORAGE_KEY = 'ventaiq.pricing-currency';

/** The pricing currency: the visitor's saved pick, else the time-zone guess (INR on first render). */
export function useDisplayCurrency(): [DisplayCurrency, (c: DisplayCurrency) => void] {
  const [currency, setCurrencyState] = useState<DisplayCurrency>('INR');
  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      /* storage blocked */
    }
    // Browser-only facts (storage, time zone): read once after mount so SSR markup matches.
    setCurrencyState(isCurrency(saved) ? saved : guessCurrency());
  }, []);
  const setCurrency = useCallback((c: DisplayCurrency) => {
    setCurrencyState(c);
    try {
      window.localStorage.setItem(STORAGE_KEY, c);
    } catch {
      /* storage blocked */
    }
  }, []);
  return [currency, setCurrency];
}
