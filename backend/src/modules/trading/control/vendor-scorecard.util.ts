/**
 * Vendor scorecard (spec section 19): reply speed, rate accuracy (first quote vs final rate), QC pass %,
 * thickness variance, breakage % and complaints → a 0–100 score and grade A/B/C/D. Pure.
 */
export interface VendorScoreInput {
  vendorLeadId: string;
  /** Minutes from RFQ sent to reply, one per replied RFQ. */
  replyMinutes: number[];
  rfqsSent: number;
  /** Per closed deal: first quoted rate and the final agreed vendor rate. */
  rateChecks: { quoted: number; final: number }[];
  /** Per QC: passed (match ≥ min and customer OK) or not. */
  qcResults: boolean[];
  /** Per QC: measured thickness vs spec thickness (mm). */
  thickness: { specMm: number; measuredMm: number }[];
  /** Per delivered deal: breakage qty and delivered qty. */
  breakage: { broken: number; qty: number }[];
  complaints: number;
  deals: number;
}

export interface VendorScorecard {
  vendorLeadId: string;
  grade: 'A' | 'B' | 'C' | 'D' | null;
  score: number | null;
  medianReplyMinutes: number | null;
  replyRatePct: number | null;
  rateAccuracyPct: number | null;
  qcPassPct: number | null;
  thicknessVarianceMm: number | null;
  breakagePct: number | null;
  complaints: number;
  deals: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function median(values: number[]): number | null {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** 100 at ≤ good, 0 at ≥ bad, straight line between. */
function band(value: number, good: number, bad: number): number {
  if (value <= good) return 100;
  if (value >= bad) return 0;
  return ((bad - value) / (bad - good)) * 100;
}

export function scoreVendor(i: VendorScoreInput): VendorScorecard {
  const medianReply = median(i.replyMinutes);
  const replyRate = i.rfqsSent > 0 ? (i.replyMinutes.length / i.rfqsSent) * 100 : null;
  const accuracy = i.rateChecks.length
    ? i.rateChecks.reduce((s, c) => s + (c.quoted > 0 ? Math.max(0, 100 - (Math.abs(c.final - c.quoted) / c.quoted) * 100) : 0), 0) / i.rateChecks.length
    : null;
  const qcPass = i.qcResults.length ? (i.qcResults.filter(Boolean).length / i.qcResults.length) * 100 : null;
  const thick = i.thickness.length ? i.thickness.reduce((s, t) => s + Math.abs(t.measuredMm - t.specMm), 0) / i.thickness.length : null;
  const qty = i.breakage.reduce((s, b) => s + b.qty, 0);
  const breakage = qty > 0 ? (i.breakage.reduce((s, b) => s + b.broken, 0) / qty) * 100 : null;

  // Weighted parts; a part with no data is left out and the weights re-normalise.
  const parts: [number, number | null][] = [
    [15, medianReply === null ? null : band(medianReply, 30, 24 * 60)],
    [10, replyRate],
    [20, accuracy === null ? null : band(100 - accuracy, 0, 10)],
    [25, qcPass],
    [10, thick === null ? null : band(thick, 0.5, 3)],
    [10, breakage === null ? null : band(breakage, 0.5, 5)],
    [10, i.deals > 0 ? band(i.complaints / i.deals, 0, 0.5) : null],
  ];
  const known = parts.filter((p): p is [number, number] => p[1] !== null);
  const weight = known.reduce((s, p) => s + p[0], 0);
  // Grade only with real deal data (a QC, a rate check or a delivery), not reply speed alone.
  const enough = i.qcResults.length + i.rateChecks.length + i.breakage.length > 0;
  const score = weight > 0 && enough ? Math.round(known.reduce((s, p) => s + p[0] * p[1], 0) / weight) : null;
  const grade = score === null ? null : score >= 85 ? 'A' : score >= 70 ? 'B' : score >= 50 ? 'C' : 'D';
  return {
    vendorLeadId: i.vendorLeadId,
    grade,
    score,
    medianReplyMinutes: medianReply === null ? null : Math.round(medianReply),
    replyRatePct: replyRate === null ? null : r1(replyRate),
    rateAccuracyPct: accuracy === null ? null : r1(accuracy),
    qcPassPct: qcPass === null ? null : r1(qcPass),
    thicknessVarianceMm: thick === null ? null : r1(thick),
    breakagePct: breakage === null ? null : r1(breakage),
    complaints: i.complaints,
    deals: i.deals,
  };
}
