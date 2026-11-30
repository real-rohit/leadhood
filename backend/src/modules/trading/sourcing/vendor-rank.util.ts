/**
 * Which vendors get the RFQ (spec section 7). Score 0–1 from photo match, product-name match, grade
 * from past trades, freshness (last time the vendor was seen) and distance to the delivery city.
 * Opted-out vendors, vendors at their daily RFQ cap and removed vendors are left out. Pure.
 */

export type VendorGrade = 'A' | 'B' | 'C' | 'D';

export interface VendorHistory {
  rfqsSent: number;
  rfqsReplied: number;
  dealsWon: number;
  dealsDelivered: number;
  complaintsVendorFault: number;
}

export interface VendorCandidate {
  vendorLeadId: string;
  vendorId?: string | null;
  name?: string | null;
  city?: string | null;
  state?: string | null;
  /** 0–1 from the customer photo match (vendor-photo-match), null when the vendor was not a photo hit. */
  photoScore?: number | null;
  /** Products / offerings the vendor sells (names). */
  offeringNames?: string[];
  history?: VendorHistory | null;
  lastSeenAt?: Date | string | null;
  optedOut?: boolean;
  removed?: boolean;
  rfqsToday?: number;
}

export interface RankContext {
  material?: string | null;
  city?: string | null;
  state?: string | null;
  now: Date;
  maxPerVendorPerDay: number;
}

export interface RankedVendor {
  vendorLeadId: string;
  vendorId: string | null;
  name: string | null;
  city: string | null;
  score: number;
  grade: VendorGrade;
  reasons: { photo: number; name: number; grade: number; freshness: number; distance: number };
}

export const RANK_WEIGHTS = { photo: 0.35, name: 0.2, grade: 0.2, freshness: 0.15, distance: 0.1 } as const;
/** Grade score of a vendor with no trade history yet (neutral, still needs a first-deal approval). */
export const NEW_VENDOR_GRADE: VendorGrade = 'B';

const r4 = (v: number) => Math.round(v * 10000) / 10000;
const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));

/** A from history: reply rate, deals delivered out of won, complaints where the vendor was at fault. */
export function gradeFromHistory(h?: VendorHistory | null): { grade: VendorGrade; score: number } {
  if (!h || (h.rfqsSent === 0 && h.dealsWon === 0)) return { grade: NEW_VENDOR_GRADE, score: 0.65 };
  const replyRate = h.rfqsSent > 0 ? h.rfqsReplied / h.rfqsSent : 0.6;
  const deliveredRate = h.dealsWon > 0 ? h.dealsDelivered / h.dealsWon : 0.7;
  const complaintRate = h.dealsWon > 0 ? Math.min(1, h.complaintsVendorFault / h.dealsWon) : 0;
  const score = clamp01(0.5 * replyRate + 0.3 * deliveredRate + 0.2 * (1 - complaintRate));
  const grade: VendorGrade = score >= 0.8 ? 'A' : score >= 0.6 ? 'B' : score >= 0.4 ? 'C' : 'D';
  return { grade, score: r4(score) };
}

export function gradeAtLeast(grade: VendorGrade | null | undefined, min: VendorGrade): boolean {
  const order: VendorGrade[] = ['A', 'B', 'C', 'D'];
  return !!grade && order.indexOf(grade) <= order.indexOf(min);
}

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !['mm', 'sqft', 'sq', 'ft', 'the', 'and', 'of'].includes(t));
}

/** Best token overlap (share of the asked words found) between the material and any offering name. */
export function nameScore(material: string | null | undefined, offerings: string[] = []): number {
  const want = [...new Set(tokens(material ?? ''))];
  if (!want.length || !offerings.length) return 0;
  let best = 0;
  for (const o of offerings) {
    const have = new Set(tokens(o));
    const hit = want.filter((t) => have.has(t)).length;
    best = Math.max(best, hit / want.length);
  }
  return r4(best);
}

/** 1 when seen today, falling to 0 at 90 days; 0.3 when never seen. */
export function freshnessScore(lastSeenAt: Date | string | null | undefined, now: Date): number {
  if (!lastSeenAt) return 0.3;
  const t = new Date(lastSeenAt).getTime();
  if (!Number.isFinite(t)) return 0.3;
  const days = Math.max(0, (now.getTime() - t) / 86_400_000);
  return r4(clamp01(1 - days / 90));
}

const same = (a?: string | null, b?: string | null) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Same city 1, same state 0.6, unknown 0.5, elsewhere 0.3. */
export function distanceScore(vendor: { city?: string | null; state?: string | null }, ctx: { city?: string | null; state?: string | null }): number {
  if (!ctx.city && !ctx.state) return 0.5;
  if (same(vendor.city, ctx.city)) return 1;
  if (same(vendor.state, ctx.state)) return 0.6;
  if (!vendor.city && !vendor.state) return 0.5;
  return 0.3;
}

export function eligible(c: VendorCandidate, ctx: RankContext): boolean {
  return !c.optedOut && !c.removed && (c.rfqsToday ?? 0) < ctx.maxPerVendorPerDay;
}

export function rankVendors(candidates: VendorCandidate[], ctx: RankContext): RankedVendor[] {
  const out: RankedVendor[] = [];
  const seen = new Set<string>();
  for (const c of candidates) {
    if (seen.has(c.vendorLeadId) || !eligible(c, ctx)) continue;
    seen.add(c.vendorLeadId);
    const g = gradeFromHistory(c.history);
    const reasons = {
      photo: r4(clamp01(c.photoScore ?? 0)),
      name: nameScore(ctx.material, c.offeringNames),
      grade: g.score,
      freshness: freshnessScore(c.lastSeenAt, ctx.now),
      distance: distanceScore(c, ctx),
    };
    const score =
      RANK_WEIGHTS.photo * reasons.photo +
      RANK_WEIGHTS.name * reasons.name +
      RANK_WEIGHTS.grade * reasons.grade +
      RANK_WEIGHTS.freshness * reasons.freshness +
      RANK_WEIGHTS.distance * reasons.distance;
    out.push({ vendorLeadId: c.vendorLeadId, vendorId: c.vendorId ?? null, name: c.name ?? null, city: c.city ?? null, score: r4(score), grade: g.grade, reasons });
  }
  return out.sort((a, b) => b.score - a.score || a.vendorLeadId.localeCompare(b.vendorLeadId));
}
