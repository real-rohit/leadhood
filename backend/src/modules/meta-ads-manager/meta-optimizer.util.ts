import { DEFAULT_BUDGET_CAPS, readBudgetCaps } from './meta-goals.util.js';

/**
 * Meta 360 WS4, optimiser rules. From what each ad / ad set cost and earned in the CRM (leads,
 * qualified leads, orders, order value) it proposes: pause the losers, raise the budget of the
 * winners, refresh tired creatives. Pure: the service feeds it numbers and saves what it returns.
 */

export interface OptimizerSettings {
  /** Daily check + bell notification with the new recommendations. */
  enabled: boolean;
  /** Apply pause / budget recommendations without asking. Off by default (owner rule). */
  autoApply: boolean;
  windowDays: number;
  /** Ads that spent less than this in the window are not judged yet (ad account currency). */
  minSpend: number;
  maxCostPerLead: number | null;
  maxCostPerQualified: number | null;
  maxCostPerOrder: number | null;
  /** Order value / spend an ad set needs to count as a winner (default 2). */
  minRoas: number | null;
  /** How much a winner's daily budget goes up, in percent. */
  budgetRaisePct: number;
  /** A raise never takes a daily budget above this. */
  maxDailyBudget: number | null;
  /** Times the same person saw the ad before it counts as tired. */
  fatigueFrequency: number;
  /**
   * M1 owner caps (meta-goals.util budgetGuard): the total daily budget of everything running never
   * goes above this; no budget goes up while it is unset.
   */
  accountDailyBudgetCeiling: number | null;
  /** A proposed or automatic budget change moves a budget by at most this percent (default 20). */
  maxChangePct: number;
  /** Proposed or automatic budget changes per campaign / ad set per day (default 1). */
  maxBudgetChangesPerDay: number;
}

export const DEFAULT_OPTIMIZER_SETTINGS: OptimizerSettings = {
  enabled: true,
  autoApply: false,
  windowDays: 7,
  minSpend: 500,
  maxCostPerLead: null,
  maxCostPerQualified: null,
  maxCostPerOrder: null,
  minRoas: null,
  budgetRaisePct: 20,
  maxDailyBudget: null,
  fatigueFrequency: 3,
  ...DEFAULT_BUDGET_CAPS,
};

export function readOptimizerSettings(raw: unknown): OptimizerSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof OptimizerSettings, unknown>>;
  const pos = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);
  const days = Math.round(Number(r.windowDays));
  const pct = Math.round(Number(r.budgetRaisePct));
  const freq = Number(r.fatigueFrequency);
  return {
    enabled: r.enabled !== false,
    autoApply: r.autoApply === true,
    windowDays: [3, 7, 14, 30].includes(days) ? days : 7,
    minSpend: pos(r.minSpend) != null ? Math.round(pos(r.minSpend)!) : 500,
    maxCostPerLead: pos(r.maxCostPerLead),
    maxCostPerQualified: pos(r.maxCostPerQualified),
    maxCostPerOrder: pos(r.maxCostPerOrder),
    minRoas: pos(r.minRoas),
    budgetRaisePct: Number.isFinite(pct) && pct >= 5 && pct <= 100 ? pct : 20,
    maxDailyBudget: pos(r.maxDailyBudget),
    fatigueFrequency: Number.isFinite(freq) && freq >= 1.5 && freq <= 10 ? Math.round(freq * 10) / 10 : 3,
    ...readBudgetCaps(r),
  };
}

/** One ad or ad set over the window, from the Ad ROI dashboard. */
export interface OptimizerRow {
  objectId: string;
  objectName: string | null;
  spend: number;
  leads: number;
  costPerLead: number | null;
  qualified: number;
  costPerQualified: number | null;
  orders: number;
  costPerOrder: number | null;
  revenue: number;
  roas: number | null;
}

/** Ad ROI dashboard row → the numbers the rules read. An order = an accepted PI, else a won lead. */
export function toOptimizerRow(row: {
  objectId: string;
  objectName: string | null;
  spend: number;
  leads: number;
  cpl: number | null;
  funnel: { qualified: number; costPerQualified: number | null; won: number };
  revenue: { orders: number; revenue: number; roas: number | null };
}): OptimizerRow {
  const orders = row.revenue.orders || row.funnel.won || 0;
  return {
    objectId: row.objectId,
    objectName: row.objectName,
    spend: row.spend,
    leads: row.leads,
    costPerLead: row.cpl,
    qualified: row.funnel.qualified,
    costPerQualified: row.funnel.costPerQualified,
    orders,
    costPerOrder: orders > 0 ? row.spend / orders : null,
    revenue: row.revenue.revenue,
    roas: row.revenue.roas,
  };
}

export interface LiveAd {
  id: string;
  name: string;
  adsetId: string;
  campaignId: string;
  active: boolean;
}
export interface LiveBudgetObject {
  id: string;
  name: string;
  active: boolean;
  /** Daily budget in the account currency; null when the budget sits elsewhere or is lifetime. */
  dailyBudget: number | null;
}
export interface LiveAdset extends LiveBudgetObject {
  campaignId: string;
}

/** How often people saw the ad and how the click rate moved against the window before. */
export interface FatigueStat {
  adId: string;
  frequency: number;
  ctr: number;
  prevCtr: number | null;
}

/**
 * switch_goal = an M1 goal proposal (meta-goals.util): never applied by the daily run.
 * lower_budget = an M4 Meta engine proposal (modules/meta-engine): applied like a budget change.
 */
export type RecommendationKind = 'pause' | 'raise_budget' | 'lower_budget' | 'refresh_creative' | 'switch_goal';
/** The kinds the optimiser and the M4 engine compute (their daily save expires only these). */
export const OPTIMIZER_KINDS: RecommendationKind[] = ['pause', 'raise_budget', 'lower_budget', 'refresh_creative'];

export interface RecommendationDraft {
  level: 'campaign' | 'adset' | 'ad';
  objectId: string;
  objectName: string;
  kind: RecommendationKind;
  reason: string;
  detail: string;
  metrics: Record<string, number | string | null>;
  proposed: Record<string, number | string | null>;
}

export interface OptimizerInput {
  settings: OptimizerSettings;
  currency: string;
  account: { spend: number; leads: number; qualified: number };
  ads: OptimizerRow[];
  adsets: OptimizerRow[];
  liveAds: LiveAd[];
  liveAdsets: LiveAdset[];
  liveCampaigns: LiveBudgetObject[];
  fatigue: FatigueStat[];
}

const round = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? null : Math.round(n));

export function buildRecommendations(input: OptimizerInput): RecommendationDraft[] {
  const s = input.settings;
  const cur = input.currency || 'INR';
  const money = (n: number | null) => (n == null ? '-' : `${cur} ${Math.round(n).toLocaleString('en-IN')}`);
  const out: RecommendationDraft[] = [];
  const accountCpl = input.account.leads >= 5 ? input.account.spend / input.account.leads : null;
  const accountCpq = input.account.qualified >= 3 ? input.account.spend / input.account.qualified : null;
  const minRoas = s.minRoas ?? 2;
  const liveAd = new Map(input.liveAds.map((a) => [a.id, a]));
  const liveAdset = new Map(input.liveAdsets.map((a) => [a.id, a]));
  const liveCampaign = new Map(input.liveCampaigns.map((c) => [c.id, c]));
  const metricsOf = (r: OptimizerRow) => ({
    spend: round(r.spend),
    leads: r.leads,
    costPerLead: round(r.costPerLead),
    qualified: r.qualified,
    costPerQualified: round(r.costPerQualified),
    orders: r.orders,
    costPerOrder: round(r.costPerOrder),
    revenue: round(r.revenue),
    roas: r.roas,
    windowDays: s.windowDays,
  });

  // 1. Losers: active ads that cost too much for what they bring.
  const paused = new Set<string>();
  for (const r of [...input.ads].sort((a, b) => b.spend - a.spend)) {
    const ad = liveAd.get(r.objectId);
    if (!ad?.active || r.spend < s.minSpend) continue;
    // An ad that earns its money back is never a loser, whatever its lead cost.
    if (r.roas != null && r.roas >= minRoas) continue;
    const cplLimit = s.maxCostPerLead ?? (accountCpl != null ? accountCpl * 2 : null);
    const cpqLimit = s.maxCostPerQualified ?? (accountCpq != null ? accountCpq * 2 : null);
    let reason: string | null = null;
    let detail = '';
    if (r.leads === 0 && r.spend >= Math.max(s.minSpend, (s.maxCostPerLead ?? accountCpl ?? s.minSpend) * 2)) {
      reason = 'no_leads';
      detail = `Spent ${money(r.spend)} in ${s.windowDays} days and brought no leads.`;
    } else if (s.maxCostPerOrder && r.costPerOrder != null && r.costPerOrder > s.maxCostPerOrder) {
      reason = 'cost_per_order';
      detail = `Costs ${money(r.costPerOrder)} per order; your limit is ${money(s.maxCostPerOrder)}.`;
    } else if (cpqLimit && r.costPerQualified != null && r.costPerQualified > cpqLimit) {
      reason = 'cost_per_qualified';
      detail = s.maxCostPerQualified
        ? `Costs ${money(r.costPerQualified)} per qualified lead; your limit is ${money(s.maxCostPerQualified)}.`
        : `Costs ${money(r.costPerQualified)} per qualified lead, more than twice the account average (${money(accountCpq)}).`;
    } else if (cplLimit && r.leads > 0 && r.costPerLead != null && r.costPerLead > cplLimit && r.qualified === 0) {
      reason = 'cost_per_lead';
      detail = s.maxCostPerLead
        ? `Costs ${money(r.costPerLead)} per lead with no qualified lead yet; your limit is ${money(s.maxCostPerLead)}.`
        : `Costs ${money(r.costPerLead)} per lead with no qualified lead yet, more than twice the account average (${money(accountCpl)}).`;
    }
    if (!reason) continue;
    paused.add(r.objectId);
    out.push({
      level: 'ad',
      objectId: r.objectId,
      objectName: r.objectName || ad.name || r.objectId,
      kind: 'pause',
      reason,
      detail,
      metrics: metricsOf(r),
      proposed: { status: 'PAUSED' },
    });
  }

  // 2. Winners: active ad sets that earn or bring qualified leads cheaply → more daily budget.
  const raised = new Set<string>();
  for (const r of [...input.adsets].sort((a, b) => (b.roas ?? 0) - (a.roas ?? 0) || b.qualified - a.qualified)) {
    const adset = liveAdset.get(r.objectId);
    if (!adset?.active || r.spend < s.minSpend) continue;
    let reason: string | null = null;
    let detail = '';
    if (r.roas != null && r.orders > 0 && r.roas >= minRoas) {
      reason = 'roas';
      detail = `Earned ${r.roas}x its spend (${money(r.revenue)} from ${r.orders} order${r.orders === 1 ? '' : 's'}).`;
    } else if (s.maxCostPerQualified && r.qualified >= 2 && r.costPerQualified != null && r.costPerQualified <= s.maxCostPerQualified * 0.7) {
      reason = 'cost_per_qualified';
      detail = `Brings qualified leads at ${money(r.costPerQualified)}, well under your limit of ${money(s.maxCostPerQualified)}.`;
    } else if (accountCpq != null && r.qualified >= 2 && r.costPerQualified != null && r.costPerQualified <= accountCpq * 0.7) {
      reason = 'cost_per_qualified';
      detail = `Brings qualified leads at ${money(r.costPerQualified)}; the account average is ${money(accountCpq)}.`;
    } else if (accountCpl != null && r.leads >= 5 && r.qualified >= 1 && r.costPerLead != null && r.costPerLead <= (s.maxCostPerLead ?? accountCpl) * 0.7) {
      reason = 'cost_per_lead';
      detail = `Brings leads at ${money(r.costPerLead)}; ${s.maxCostPerLead ? `your limit is ${money(s.maxCostPerLead)}` : `the account average is ${money(accountCpl)}`}.`;
    }
    if (!reason) continue;
    const campaign = liveCampaign.get(adset.campaignId);
    const budgetObj: { level: 'adset' | 'campaign'; o: LiveBudgetObject } | null =
      adset.dailyBudget != null ? { level: 'adset', o: adset } : campaign?.dailyBudget != null && campaign.active ? { level: 'campaign', o: campaign } : null;
    if (!budgetObj || raised.has(budgetObj.o.id)) continue;
    const current = budgetObj.o.dailyBudget!;
    // The owner's step cap wins over the raise size (M1: at most maxChangePct per change).
    let next = Math.round(current * (1 + Math.min(s.budgetRaisePct, s.maxChangePct) / 100));
    if (s.maxDailyBudget) next = Math.min(next, Math.round(s.maxDailyBudget));
    if (next <= current) continue;
    raised.add(budgetObj.o.id);
    out.push({
      level: budgetObj.level,
      objectId: budgetObj.o.id,
      objectName: budgetObj.o.name || r.objectName || budgetObj.o.id,
      kind: 'raise_budget',
      reason,
      detail: `${detail} Raise the daily budget from ${money(current)} to ${money(next)}.`,
      metrics: { ...metricsOf(r), adsetId: r.objectId },
      proposed: { dailyBudget: next, currentDailyBudget: current },
    });
  }

  // 3. Tired creatives: people saw the ad many times and click less than before.
  const rowByAd = new Map(input.ads.map((r) => [r.objectId, r]));
  for (const f of input.fatigue) {
    const ad = liveAd.get(f.adId);
    const r = rowByAd.get(f.adId);
    if (!ad?.active || paused.has(f.adId) || !r || r.spend < s.minSpend) continue;
    const dropped = f.prevCtr != null && f.prevCtr > 0 && f.ctr <= f.prevCtr * 0.7;
    let reason: string | null = null;
    let detail = '';
    if (f.frequency >= s.fatigueFrequency && dropped) {
      reason = 'fatigue';
      detail = `People saw it ${f.frequency.toFixed(1)} times each and clicks fell from ${f.prevCtr!.toFixed(2)}% to ${f.ctr.toFixed(2)}%. Make a new photo, video or text for it.`;
    } else if (f.frequency >= s.fatigueFrequency + 1.5) {
      reason = 'frequency';
      detail = `People saw it ${f.frequency.toFixed(1)} times each. Make a new photo, video or text before results drop.`;
    }
    if (!reason) continue;
    out.push({
      level: 'ad',
      objectId: f.adId,
      objectName: r.objectName || ad.name || f.adId,
      kind: 'refresh_creative',
      reason,
      detail,
      metrics: { ...metricsOf(r), frequency: Math.round(f.frequency * 10) / 10, ctr: Math.round(f.ctr * 100) / 100, prevCtr: f.prevCtr != null ? Math.round(f.prevCtr * 100) / 100 : null },
      proposed: {},
    });
  }
  return out;
}

/** Only these change something on Meta; a tired creative needs a person to make a new ad. */
export const isApplicableKind = (kind: string): kind is 'pause' | 'raise_budget' | 'lower_budget' =>
  kind === 'pause' || kind === 'raise_budget' || kind === 'lower_budget';
