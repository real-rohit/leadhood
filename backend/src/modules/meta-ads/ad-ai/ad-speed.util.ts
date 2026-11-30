/**
 * Meta 360 C7 — speed to lead: how fast an ad lead got its first reply (AI or a person) and how
 * long it took to reach qualified, a visit and an order, per campaign / ad set / ad. Pure folding
 * of one row per (lead, campaign, ad set, ad) into the report rows.
 */
import type { MetaAdLeadBand } from '../../../core/database/schema/meta_ads.js';

export type SpeedLevel = 'campaign' | 'adset' | 'ad';

/** One ad touch of a lead with the lead's milestones. */
export type SpeedLeadRow = {
  leadId: string;
  campaignId: string;
  campaignName: string | null;
  adsetId: string;
  adsetName: string | null;
  adId: string;
  adName: string | null;
  /** First ad touch on this campaign / ad set / ad. */
  leadAt: Date;
  firstReplyAt: Date | null;
  /** ai | user (a person on the team). */
  firstReplyBy: string | null;
  qualifiedAt: Date | null;
  firstVisitAt: Date | null;
  /** First order: accepted / paid proforma invoice, else the won date. */
  orderAt: Date | null;
  band: MetaAdLeadBand | null;
};

export type SpeedStats = {
  leads: number;
  replied: number;
  /** Leads older than WAITING_AFTER_MS that nobody (AI or person) has answered yet. */
  waiting: number;
  aiFirst: number;
  humanFirst: number;
  medianFirstReplySeconds: number | null;
  avgFirstReplySeconds: number | null;
  /** Share of all leads answered within 5 minutes, 0–100. */
  within5MinPct: number | null;
  qualified: number;
  avgHoursToQualified: number | null;
  visited: number;
  avgDaysToVisit: number | null;
  orders: number;
  avgDaysToOrder: number | null;
  hot: number;
  warm: number;
  cold: number;
};

export type SpeedObjectRow = SpeedStats & { objectId: string; objectName: string | null };

export const WAITING_AFTER_MS = 15 * 60 * 1000;
const FIVE_MIN_S = 300;

const round1 = (n: number) => Math.round(n * 10) / 10;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}
/** Seconds from a to b, or null when b is missing or before a. */
const gap = (a: Date, b: Date | null) => (b && b.getTime() >= a.getTime() ? (b.getTime() - a.getTime()) / 1000 : null);

export function speedStats(rows: SpeedLeadRow[], now: Date = new Date()): SpeedStats {
  const reply: number[] = [];
  const toQualified: number[] = [];
  const toVisit: number[] = [];
  const toOrder: number[] = [];
  const s: SpeedStats = {
    leads: rows.length,
    replied: 0,
    waiting: 0,
    aiFirst: 0,
    humanFirst: 0,
    medianFirstReplySeconds: null,
    avgFirstReplySeconds: null,
    within5MinPct: null,
    qualified: 0,
    avgHoursToQualified: null,
    visited: 0,
    avgDaysToVisit: null,
    orders: 0,
    avgDaysToOrder: null,
    hot: 0,
    warm: 0,
    cold: 0,
  };
  let within5 = 0;
  for (const r of rows) {
    const g = gap(r.leadAt, r.firstReplyAt);
    if (g != null) {
      s.replied += 1;
      reply.push(g);
      if (g <= FIVE_MIN_S) within5 += 1;
      if (r.firstReplyBy === 'ai') s.aiFirst += 1;
      else s.humanFirst += 1;
    } else if (now.getTime() - r.leadAt.getTime() > WAITING_AFTER_MS) {
      s.waiting += 1;
    }
    // A lead that was qualified / a customer before the ad touch counts, with 0 time.
    if (r.qualifiedAt) {
      s.qualified += 1;
      toQualified.push(gap(r.leadAt, r.qualifiedAt) ?? 0);
    }
    if (r.firstVisitAt) {
      s.visited += 1;
      const v = gap(r.leadAt, r.firstVisitAt);
      if (v != null) toVisit.push(v);
    }
    if (r.orderAt) {
      s.orders += 1;
      const o = gap(r.leadAt, r.orderAt);
      if (o != null) toOrder.push(o);
    }
    if (r.band === 'hot') s.hot += 1;
    else if (r.band === 'warm') s.warm += 1;
    else if (r.band === 'cold') s.cold += 1;
  }
  const med = median(reply);
  const mean = avg(reply);
  s.medianFirstReplySeconds = med == null ? null : Math.round(med);
  s.avgFirstReplySeconds = mean == null ? null : Math.round(mean);
  s.within5MinPct = rows.length ? Math.round((within5 / rows.length) * 100) : null;
  const q = avg(toQualified);
  s.avgHoursToQualified = q == null ? null : round1(q / 3600);
  const v = avg(toVisit);
  s.avgDaysToVisit = v == null ? null : round1(v / 86400);
  const o = avg(toOrder);
  s.avgDaysToOrder = o == null ? null : round1(o / 86400);
  return s;
}

/** A lead counts once per object (its earliest touch there); 'all' = once per lead. */
function dedupe(rows: SpeedLeadRow[], keyOf: (r: SpeedLeadRow) => string): Map<string, SpeedLeadRow[]> {
  const best = new Map<string, SpeedLeadRow>();
  for (const r of rows) {
    const k = `${keyOf(r)}\u0000${r.leadId}`;
    const cur = best.get(k);
    if (!cur || r.leadAt.getTime() < cur.leadAt.getTime()) best.set(k, r);
  }
  const groups = new Map<string, SpeedLeadRow[]>();
  for (const [k, r] of best) {
    const objectId = k.split('\u0000')[0];
    const list = groups.get(objectId) || [];
    list.push(r);
    groups.set(objectId, list);
  }
  return groups;
}

export function foldSpeed(rows: SpeedLeadRow[], level: SpeedLevel, now: Date = new Date()): SpeedObjectRow[] {
  const idOf = (r: SpeedLeadRow) => (level === 'campaign' ? r.campaignId : level === 'adset' ? r.adsetId : r.adId);
  const nameOf = (r: SpeedLeadRow) =>
    level === 'campaign' ? r.campaignName : level === 'adset' ? r.adsetName : r.adName;
  const out: SpeedObjectRow[] = [];
  for (const [objectId, list] of dedupe(rows, idOf)) {
    out.push({
      objectId,
      objectName: list.map(nameOf).find((n) => !!n) || null,
      ...speedStats(list, now),
    });
  }
  return out.sort((a, b) => b.leads - a.leads);
}

export function foldSpeedSummary(rows: SpeedLeadRow[], now: Date = new Date()): SpeedStats {
  const all = dedupe(rows, () => 'all').get('all') || [];
  return speedStats(all, now);
}
