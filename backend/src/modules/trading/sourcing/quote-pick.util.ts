/**
 * Comparison and auto-pick (spec section 8). Pick the lowest landed quote from a vendor graded B or
 * better whose photo match is over 80 %; a tie goes to the vendor who replied faster. A quote with an
 * unclear unit, an unusual rate or a watermark / contact photo is never auto-picked. Pure.
 */
import { gradeAtLeast, type VendorGrade } from './vendor-rank.util.js';

export interface QuoteForPick {
  quoteId: string;
  vendorLeadId: string;
  landed: number | null;
  rate: number | null;
  grade: VendorGrade | null;
  photoMatchPct: number | null;
  flags: string[];
  /** Minutes from RFQ sent to reply (null when unknown). */
  replyMinutes: number | null;
  stockQty?: number | null;
  qtyNeeded?: number | null;
}

const BLOCKING = ['unit_unclear', 'unusual_rate', 'watermark', 'contact_in_photo', 'low_photo_match'];

export function pickBlockers(q: QuoteForPick, photoMatchMin: number): string[] {
  const out: string[] = [];
  if (q.landed == null || q.rate == null) out.push('no_rate');
  if (!gradeAtLeast(q.grade, 'B')) out.push('grade_below_b');
  if (q.photoMatchPct == null || !(q.photoMatchPct > photoMatchMin)) out.push('photo_match_low');
  for (const f of q.flags) if (BLOCKING.includes(f) && !out.includes(f)) out.push(f);
  if (q.stockQty != null && q.qtyNeeded != null && q.stockQty < q.qtyNeeded) out.push('short_stock');
  return out;
}

/** Lowest landed among the eligible quotes; tie → faster reply. Null when none is eligible. */
export function autoPick(quotes: QuoteForPick[], photoMatchMin = 80): { quoteId: string; reason: string } | null {
  const ok = quotes.filter((q) => pickBlockers(q, photoMatchMin).length === 0);
  if (!ok.length) return null;
  ok.sort((a, b) => (a.landed as number) - (b.landed as number) || (a.replyMinutes ?? Infinity) - (b.replyMinutes ?? Infinity));
  return { quoteId: ok[0].quoteId, reason: ok.length > 1 && ok[0].landed === ok[1].landed ? 'tie on landed cost, faster reply' : 'lowest landed cost' };
}

/** Enough quotes to compare: `waitQuotes` valid ones in, or `waitMinutes` passed since the wave went out. */
export function readyToCompare(validQuotes: number, minutesSinceSent: number, waitQuotes: number, waitMinutes: number): boolean {
  return validQuotes >= waitQuotes || minutesSinceSent >= waitMinutes;
}

export type WaveStep = 'wait' | 'compare' | 'wave2' | 'escalate';

/** After the wait: compare when a quote is in; else a second wave (max waves); else escalate. */
export function nextWaveStep(input: { validQuotes: number; minutesSinceSent: number; wave: number; maxWaves: number; waitQuotes: number; waitMinutes: number }): WaveStep {
  if (!readyToCompare(input.validQuotes, input.minutesSinceSent, input.waitQuotes, input.waitMinutes)) return 'wait';
  if (input.validQuotes > 0) return 'compare';
  return input.wave < input.maxWaves ? 'wave2' : 'escalate';
}
