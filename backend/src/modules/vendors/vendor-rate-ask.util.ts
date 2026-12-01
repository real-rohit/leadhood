/**
 * The AI asks a vendor, in their private WhatsApp chat, for the rate of products that have none.
 * Pure rules (message text, quiet hours, limits); the job is VendorRateAskService.
 * The bot line is English (repo rule); chat messages carry no emojis.
 */
import { zonedParts } from '../../shared/utils/org-timezone.util.js';

/** Only products saved on or after this day are asked about, so turning this on never messages old vendors in bulk. */
export const RATE_ASK_SINCE = '2026-11-13T00:00:00Z';
/** At most this many asks per vendor, at least this many days apart. */
export const RATE_ASK_MAX_PER_VENDOR = 3;
export const RATE_ASK_GAP_DAYS = 3;
/** Vendors messaged per org per day. */
export const RATE_ASK_DAILY_CAP = 25;
/** Products named in one message (the rest wait for the next ask). */
export const RATE_ASK_MAX_PRODUCTS = 8;
/** Send only between these local hours (start inclusive, end exclusive). */
export const RATE_ASK_HOURS = { start: 9, end: 20 } as const;
/** Skip while the chat is active: the vendor wrote, or we wrote, within this many minutes. */
export const RATE_ASK_QUIET_CHAT_MIN = 180;

export interface RateAskProduct {
  name: string;
  grade?: string | null;
  sizes?: string | null;
  thickness?: string | null;
}

export function rateAskProductLine(p: RateAskProduct): string {
  const details = [p.grade, p.sizes, p.thickness].filter(Boolean).join(', ');
  return `- ${p.name}${details ? ` (${details})` : ''}`;
}

/** The one English message: names each product and asks for the rate with its unit. */
export function buildRateAskMessage(name: string | null | undefined, products: RateAskProduct[]): string {
  const list = products.slice(0, RATE_ASK_MAX_PRODUCTS).map(rateAskProductLine);
  const who = (name || '').trim() || 'there';
  return [
    `Hello ${who}, thank you for sharing your products. We still need the rate for:`,
    ...list,
    'Could you please send the rate for each, with the unit (per sqft, per box, per ton)? Thank you.',
  ].join('\n');
}

/** Inside the allowed local hours in the org's time zone. */
export function withinRateAskHours(at: Date, timeZone: string): boolean {
  const hour = zonedParts(at, timeZone).hour;
  return hour >= RATE_ASK_HOURS.start && hour < RATE_ASK_HOURS.end;
}

/** Is the vendor due another ask (not asked 3 times, last ask at least the gap ago)? */
export function rateAskDue(count: number, lastAskAt: Date | null, now: Date): boolean {
  if (count >= RATE_ASK_MAX_PER_VENDOR) return false;
  if (!lastAskAt) return true;
  return now.getTime() - lastAskAt.getTime() >= RATE_ASK_GAP_DAYS * 24 * 60 * 60_000;
}
