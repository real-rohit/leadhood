/**
 * The customer quote message and its photos (spec section 10). Pure. 2–3 photos from the chosen quote,
 * never a photo from a quote flagged watermark / contact; valid 48 h by default. The text names no
 * vendor, place or number.
 */
import type { TradeMediaRef } from '../../../core/database/schema/trading.js';

export interface CustomerQuoteText {
  item: string;
  rate: number;
  unit: string;
  gstPct: number;
  hsn: string;
  includesFreight: boolean;
  validityHours: number;
  stockQty?: number | null;
}

export function customerQuoteText(q: CustomerQuoteText): string {
  const parts = [
    `${q.item}: ₹${q.rate} per ${q.unit} + ${q.gstPct}% GST (HSN ${q.hsn})${q.includesFreight ? ', including delivery to your site' : ''}.`,
    q.stockQty && q.stockQty > 0 ? `About ${q.stockQty} ${q.unit} is in stock.` : '',
    `This rate is valid for ${q.validityHours} hours.`,
  ];
  return parts.filter(Boolean).join(' ');
}

const BLOCK_FLAGS = ['watermark', 'contact_in_photo'];

/** Up to `max` photos (3), none when the quote is flagged watermark / contact. */
export function quotePhotos(photos: TradeMediaRef[] | null | undefined, flags: string[] | null | undefined, max = 3): TradeMediaRef[] {
  if ((flags ?? []).some((f) => BLOCK_FLAGS.includes(f))) return [];
  return (photos ?? []).filter((p) => p && (p.storageKey || p.url)).slice(0, max);
}

export function quoteValidTill(now: Date, hours: number): Date {
  return new Date(now.getTime() + hours * 3_600_000);
}
