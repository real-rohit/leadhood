import type { BudgetCaps } from '../meta-ads-manager/meta-goals.util.js';
import type { RecommendationDraft } from '../meta-ads-manager/meta-optimizer.util.js';

/**
 * Meta engine (package M4): the daily decision step. Pure: the service reads the ad account, the
 * Ad ROI funnel (leads → qualified → visit → sale, sale value from the sales ledger) and the other
 * Meta packages, and this file decides what to apply, what to propose and what it may not touch.
 *
 * The caps below are in code on purpose (owner decision 2026-11-24): settings can make them
 * stricter, never looser.
 */

/** A change moves a budget by at most this percent, whatever the settings say. */
export const HARD_MAX_CHANGE_PCT = 20;
/** Budget changes per campaign / ad set per day, whatever the settings say. */
export const HARD_MAX_BUDGET_CHANGES_PER_DAY = 1;
/** At most this many automatic changes in one run; the rest wait as proposals. */
export const HARD_MAX_AUTO_CHANGES_PER_RUN = 10;
/** Meta's smallest daily budget we set (account currency). */
export const MIN_DAILY_BUDGET = 100;

export const ENGINE_MODES = ['off', 'propose', 'apply'] as const;
export type EngineMode = (typeof ENGINE_MODES)[number];

export interface EngineSettings {
  /** off = nothing runs; propose = proposals only; apply = applies inside the caps. Default off. */
  mode: EngineMode;
  /** Stops every automatic change at once (the engine still proposes). */
  killSwitch: boolean;
  /** Campaigns the engine never touches or proposes for. */
  handsOffCampaignIds: string[];
  /** Days of results the decisions read (3, 7, 14 or 30). */
  windowDays: number;
  /** An ad is paused automatically only after it spent at least this (account currency). */
  minSpendForPause: number;
  /** … and brought at least this many leads (the minimum sample). */
  minLeadsForPause: number;
  /** … and its cost per qualified lead is at least this many times the account's. */
  pauseCpqMultiple: number;
  /** Nothing younger than this many days (Meta's learning window) is changed automatically. */
  learningDays: number;
  /** Hour of the day (org time zone) the daily loop runs. */
  runHour: number;
  /** Daily summary to owners and admins (in-app). */
  notifyOwner: boolean;
}

export const DEFAULT_ENGINE_SETTINGS: EngineSettings = {
  mode: 'off',
  killSwitch: false,
  handsOffCampaignIds: [],
  windowDays: 7,
  minSpendForPause: 1000,
  minLeadsForPause: 10,
  pauseCpqMultiple: 2.5,
  learningDays: 7,
  runHour: 9,
  notifyOwner: true,
};

const num = (v: unknown) => (v === null || v === undefined || v === '' ? NaN : Number(v));

export function readEngineSettings(raw: unknown): EngineSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_ENGINE_SETTINGS;
  const inRange = (v: unknown, lo: number, hi: number, dflt: number, round = true) => {
    const n = num(v);
    if (!Number.isFinite(n) || n < lo || n > hi) return dflt;
    return round ? Math.round(n) : Math.round(n * 10) / 10;
  };
  const window = Math.round(num(r.windowDays));
  const ids = Array.isArray(r.handsOffCampaignIds) ? r.handsOffCampaignIds : [];
  return {
    mode: ENGINE_MODES.includes(r.mode as EngineMode) ? (r.mode as EngineMode) : d.mode,
    killSwitch: r.killSwitch === true,
    handsOffCampaignIds: Array.from(new Set(ids.map((x) => String(x).trim()).filter((x) => /^\d{5,32}$/.test(x)))).slice(0, 200),
    windowDays: [3, 7, 14, 30].includes(window) ? window : d.windowDays,
    minSpendForPause: inRange(r.minSpendForPause, 100, 10_000_000, d.minSpendForPause),
    minLeadsForPause: inRange(r.minLeadsForPause, 3, 1000, d.minLeadsForPause),
    pauseCpqMultiple: inRange(r.pauseCpqMultiple, 1.5, 10, d.pauseCpqMultiple, false),
    learningDays: inRange(r.learningDays, 3, 30, d.learningDays),
    runHour: inRange(r.runHour, 0, 23, d.runHour),
    notifyOwner: r.notifyOwner !== false,
  };
}

/** Owner caps made no looser than the hard ones. */
export function effectiveCaps(caps: BudgetCaps): BudgetCaps {
  return {
    accountDailyBudgetCeiling: caps.accountDailyBudgetCeiling,
    maxChangePct: Math.min(Math.max(1, caps.maxChangePct || HARD_MAX_CHANGE_PCT), HARD_MAX_CHANGE_PCT),
    maxBudgetChangesPerDay: Math.min(Math.max(1, caps.maxBudgetChangesPerDay || 1), HARD_MAX_BUDGET_CHANGES_PER_DAY),
  };
}

/** Moves `before` towards `next` by at most `maxPct` percent, rounded to whole units. */
export function clampChange(before: number, next: number, maxPct: number): number {
  const pct = Math.min(Math.max(0, maxPct), HARD_MAX_CHANGE_PCT) / 100;
  const hi = Math.floor(before * (1 + pct));
  const lo = Math.ceil(before * (1 - pct));
  return Math.round(Math.min(hi, Math.max(lo, next)));
}

// ------------------------------------------------------------------ inputs

export interface EngineCampaign {
  id: string;
  name: string;
  active: boolean;
  dailyBudget: number | null;
}
export interface EngineAdset {
  id: string;
  name: string;
  campaignId: string;
  active: boolean;
  dailyBudget: number | null;
  createdTime: string | null;
  /** Meta's learning_stage_info.status: LEARNING, SUCCESS, FAIL (= learning limited). */
  learningStatus: string | null;
}
export interface EngineAd {
  id: string;
  name: string;
  adsetId: string;
  campaignId: string;
  active: boolean;
  createdTime: string | null;
}
/** Results of one ad or ad set over the window (Ad ROI funnel). */
export interface EngineRow {
  objectId: string;
  spend: number;
  leads: number;
  qualified: number;
  visits: number;
  sales: number;
  saleValue: number;
}
export interface CreativePause {
  proposalId: string;
  adId: string;
  reason: string;
}

export interface DecideInput {
  now: Date;
  settings: EngineSettings;
  caps: BudgetCaps;
  currency: string;
  account: { spend: number; leads: number; qualified: number };
  /** The optimiser's proposals (meta-optimizer.util buildRecommendations). */
  drafts: RecommendationDraft[];
  adRows: EngineRow[];
  adsetRows: EngineRow[];
  ads: EngineAd[];
  adsets: EngineAdset[];
  campaigns: EngineCampaign[];
  /** M3: open "pause this creative" proposals. */
  creativePauses: CreativePause[];
  /** Budget changes already made today per object (not undone). */
  budgetChangesToday: Record<string, number>;
  /** Daily budgets of everything running now. */
  totalActiveDaily: number;
}

// ------------------------------------------------------------------ outputs

export type EngineKind = 'pause' | 'raise_budget' | 'lower_budget' | 'refresh_creative';
export type EngineOutcome = 'apply' | 'propose' | 'skip';
/** Why it was not applied automatically (outcome propose) or not even proposed (outcome skip). */
export type EngineBlock =
  | 'mode_propose'
  | 'kill_switch'
  | 'no_ceiling'
  | 'hands_off'
  | 'too_young'
  | 'learning'
  | 'learning_limited'
  | 'min_spend'
  | 'min_sample'
  | 'cpq_not_far_above'
  | 'no_account_average'
  | 'has_sales'
  | 'last_running_ad'
  | 'once_a_day'
  | 'above_ceiling'
  | 'no_daily_budget'
  | 'needs_person'
  | 'run_limit';

export interface EngineDecision {
  kind: EngineKind;
  level: 'campaign' | 'adset' | 'ad';
  objectId: string;
  objectName: string;
  campaignId: string | null;
  /** optimiser reason code, or creative_verdict / high_cost_per_qualified. */
  reason: string;
  /** One English line (notifications, MCP); the web builds its own words from the codes. */
  detail: string;
  before: Record<string, number | string | null>;
  after: Record<string, number | string | null>;
  evidence: Record<string, number | string | null>;
  outcome: EngineOutcome;
  blockedBy: EngineBlock | null;
  /** The step cap or the ceiling made the change smaller than the rule asked for. */
  clamped: boolean;
  creativeProposalId: string | null;
}

export interface EngineNote {
  code: string;
  detail: string;
}

const DAY_MS = 86_400_000;
const ageDays = (iso: string | null, now: Date) => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? (now.getTime() - t) / DAY_MS : null;
};
const round = (n: number | null) => (n == null || !Number.isFinite(n) ? null : Math.round(n));

function evidenceOf(r: EngineRow | undefined, accountCpq: number | null, windowDays: number) {
  const spend = r?.spend ?? 0;
  const qualified = r?.qualified ?? 0;
  return {
    spend: round(spend),
    leads: r?.leads ?? 0,
    qualified,
    visits: r?.visits ?? 0,
    sales: r?.sales ?? 0,
    saleValue: round(r?.saleValue ?? 0),
    costPerLead: r && r.leads > 0 ? round(spend / r.leads) : null,
    costPerQualified: qualified > 0 ? round(spend / qualified) : null,
    costPerVisit: r && r.visits > 0 ? round(spend / r.visits) : null,
    costPerSale: r && r.sales > 0 ? round(spend / r.sales) : null,
    accountCostPerQualified: round(accountCpq),
    windowDays,
  };
}

/**
 * The decision step. Every candidate ends as apply, propose or skip, with the cap or rule that
 * stopped it. Nothing here calls Meta.
 */
export function decide(input: DecideInput): { decisions: EngineDecision[]; notes: EngineNote[] } {
  const s = input.settings;
  const caps = effectiveCaps(input.caps);
  const cur = input.currency || 'INR';
  const money = (n: number | null) => (n == null ? '-' : `${cur} ${Math.round(n).toLocaleString('en-IN')}`);
  const notes: EngineNote[] = [];
  const handsOff = new Set(s.handsOffCampaignIds);
  const adById = new Map(input.ads.map((a) => [a.id, a]));
  const adsetById = new Map(input.adsets.map((a) => [a.id, a]));
  const campaignById = new Map(input.campaigns.map((c) => [c.id, c]));
  const adRow = new Map(input.adRows.map((r) => [r.objectId, r]));
  const adsetRow = new Map(input.adsetRows.map((r) => [r.objectId, r]));
  const accountCpq = input.account.qualified >= 3 ? input.account.spend / input.account.qualified : null;
  const autoAllowed: EngineBlock | null =
    s.killSwitch ? 'kill_switch' : s.mode !== 'apply' ? 'mode_propose' : caps.accountDailyBudgetCeiling == null ? 'no_ceiling' : null;

  if (s.killSwitch) notes.push({ code: 'kill_switch', detail: 'The kill switch is on: nothing is changed automatically, everything waits for you.' });
  else if (s.mode === 'apply' && caps.accountDailyBudgetCeiling == null)
    notes.push({ code: 'no_ceiling', detail: 'No total daily budget ceiling is set, so the engine only proposes. Set the ceiling to let it apply changes inside the caps.' });
  if (accountCpq == null)
    notes.push({ code: 'no_account_average', detail: 'Fewer than 3 qualified leads in the window: there is no account cost per qualified lead to compare with, so nothing is paused automatically.' });

  const decisions: EngineDecision[] = [];
  const seen = new Set<string>();
  const add = (d: Omit<EngineDecision, 'outcome' | 'blockedBy' | 'clamped' | 'creativeProposalId'> & Partial<EngineDecision>) => {
    const key = `${d.objectId}:${d.kind}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const full: EngineDecision = { outcome: 'propose', blockedBy: null, clamped: false, creativeProposalId: null, ...d };
    decisions.push(full);
    return full;
  };

  // --- pauses: the optimiser's losers and M3's creative verdicts ---
  const pauseCandidates: Array<{ adId: string; reason: string; detail: string; creativeProposalId: string | null }> = [];
  for (const d of input.drafts) if (d.kind === 'pause' && d.level === 'ad') pauseCandidates.push({ adId: d.objectId, reason: d.reason, detail: d.detail, creativeProposalId: null });
  for (const c of input.creativePauses) {
    const existing = pauseCandidates.find((p) => p.adId === c.adId);
    if (existing) existing.creativeProposalId = c.proposalId;
    else pauseCandidates.push({ adId: c.adId, reason: 'creative_verdict', detail: c.reason, creativeProposalId: c.proposalId });
  }
  const pausedInAdset = new Map<string, number>();
  for (const p of pauseCandidates) {
    const ad = adById.get(p.adId);
    if (!ad?.active) continue;
    const r = adRow.get(p.adId);
    const ev = evidenceOf(r, accountCpq, s.windowDays);
    const d = add({
      kind: 'pause',
      level: 'ad',
      objectId: ad.id,
      objectName: ad.name || ad.id,
      campaignId: ad.campaignId || null,
      reason: p.reason,
      detail: p.detail,
      before: { status: 'ACTIVE' },
      after: { status: 'PAUSED' },
      evidence: ev,
      creativeProposalId: p.creativeProposalId,
    });
    if (!d) continue;
    if (handsOff.has(ad.campaignId)) {
      d.outcome = 'skip';
      d.blockedBy = 'hands_off';
      continue;
    }
    // The clear-rule gate for an automatic pause. Failing it leaves a proposal for the owner.
    const adset = adsetById.get(ad.adsetId);
    const spend = r?.spend ?? 0;
    const cpq = r && r.qualified > 0 ? r.spend / r.qualified : Infinity;
    const runningInAdset = input.ads.filter((a) => a.adsetId === ad.adsetId && a.active).length - (pausedInAdset.get(ad.adsetId) ?? 0);
    const age = ageDays(ad.createdTime, input.now);
    const gate: EngineBlock | null =
      age == null || age < s.learningDays
        ? 'too_young'
        : adset?.learningStatus === 'LEARNING'
          ? 'learning'
          : adset?.learningStatus === 'FAIL'
            ? 'learning_limited'
            : spend < s.minSpendForPause
              ? 'min_spend'
              : (r?.leads ?? 0) < s.minLeadsForPause
                ? 'min_sample'
                : accountCpq == null
                  ? 'no_account_average'
                  : cpq < accountCpq * s.pauseCpqMultiple
                    ? 'cpq_not_far_above'
                    : (r?.sales ?? 0) > 0
                      ? 'has_sales'
                      : runningInAdset <= 1
                        ? 'last_running_ad'
                        : null;
    d.blockedBy = gate ?? autoAllowed;
    d.outcome = d.blockedBy ? 'propose' : 'apply';
    if (d.outcome === 'apply') pausedInAdset.set(ad.adsetId, (pausedInAdset.get(ad.adsetId) ?? 0) + 1);
  }

  // --- budgets: the optimiser's winners (raise) and the engine's high-cost ad sets (lower) ---
  const budgetCandidates: Array<{ kind: 'raise_budget' | 'lower_budget'; level: 'adset' | 'campaign'; id: string; next: number; reason: string; detail: string; row: EngineRow | undefined }> = [];
  for (const d of input.drafts) {
    if (d.kind !== 'raise_budget' || (d.level !== 'adset' && d.level !== 'campaign')) continue;
    const adsetId = typeof d.metrics.adsetId === 'string' ? d.metrics.adsetId : d.objectId;
    budgetCandidates.push({ kind: 'raise_budget', level: d.level, id: d.objectId, next: Number(d.proposed.dailyBudget), reason: d.reason, detail: d.detail, row: adsetRow.get(adsetId) });
  }
  if (accountCpq != null) {
    for (const r of input.adsetRows) {
      const a = adsetById.get(r.objectId);
      if (!a?.active || a.dailyBudget == null || r.spend < s.minSpendForPause || r.leads < s.minLeadsForPause || r.sales > 0) continue;
      const cpq = r.qualified > 0 ? r.spend / r.qualified : Infinity;
      if (cpq < accountCpq * s.pauseCpqMultiple) continue;
      if (budgetCandidates.some((b) => b.id === a.id)) continue;
      budgetCandidates.push({
        kind: 'lower_budget',
        level: 'adset',
        id: a.id,
        next: Math.round(a.dailyBudget * (1 - caps.maxChangePct / 100)),
        reason: 'high_cost_per_qualified',
        detail:
          r.qualified > 0
            ? `Costs ${money(cpq)} per qualified lead, ${(cpq / accountCpq).toFixed(1)} times the account's ${money(accountCpq)}, with no sale.`
            : `Spent ${money(r.spend)} for ${r.leads} leads and no qualified lead or sale.`,
        row: r,
      });
    }
  }

  let total = input.totalActiveDaily;
  for (const b of budgetCandidates) {
    const o = b.level === 'adset' ? adsetById.get(b.id) : campaignById.get(b.id);
    const campaignId = b.level === 'adset' ? (o as EngineAdset | undefined)?.campaignId ?? null : b.id;
    const before = o?.dailyBudget ?? null;
    const d = add({
      kind: b.kind,
      level: b.level,
      objectId: b.id,
      objectName: o?.name || b.id,
      campaignId,
      reason: b.reason,
      detail: b.detail,
      before: { dailyBudget: before, currency: cur },
      after: { dailyBudget: null, currency: cur },
      evidence: evidenceOf(b.row, accountCpq, s.windowDays),
    });
    if (!d) continue;
    const skip = (why: EngineBlock) => {
      d.outcome = 'skip';
      d.blockedBy = why;
    };
    if (campaignId && handsOff.has(campaignId)) {
      skip('hands_off');
      continue;
    }
    if (!o || before == null || before <= 0) {
      skip('no_daily_budget');
      continue;
    }
    // Learning: never touch a budget while Meta is still learning or the object is young.
    const adsetsUnder = b.level === 'adset' ? [o as EngineAdset] : input.adsets.filter((a) => a.campaignId === b.id && a.active);
    if (adsetsUnder.some((a) => a.learningStatus === 'LEARNING' || (ageDays(a.createdTime, input.now) ?? 0) < s.learningDays)) {
      skip('learning');
      continue;
    }
    if ((input.budgetChangesToday[b.id] ?? 0) >= caps.maxBudgetChangesPerDay) {
      skip('once_a_day');
      continue;
    }
    let next = clampChange(before, Number.isFinite(b.next) ? b.next : before, caps.maxChangePct);
    // Rounding to whole units is not a clamp; a cut of more than one unit is.
    let clamped = Math.abs(next - Math.round(b.next)) > 1;
    if (b.kind === 'lower_budget') next = Math.max(next, MIN_DAILY_BUDGET);
    if (b.kind === 'raise_budget' && caps.accountDailyBudgetCeiling != null) {
      const active = o.active;
      const room = caps.accountDailyBudgetCeiling - (total - (active ? before : 0));
      if (next > room) {
        next = Math.floor(room);
        clamped = true;
      }
    }
    if ((b.kind === 'raise_budget' && next <= before) || (b.kind === 'lower_budget' && next >= before)) {
      skip(b.kind === 'raise_budget' ? 'above_ceiling' : 'no_daily_budget');
      continue;
    }
    d.after = { dailyBudget: next, currency: cur };
    d.clamped = clamped;
    d.blockedBy = autoAllowed;
    d.outcome = d.blockedBy ? 'propose' : 'apply';
    if (d.outcome === 'apply') total += next - before;
  }

  // --- tired creatives: a person makes the new ad ---
  for (const dr of input.drafts) {
    if (dr.kind !== 'refresh_creative') continue;
    const ad = adById.get(dr.objectId);
    const d = add({
      kind: 'refresh_creative',
      level: 'ad',
      objectId: dr.objectId,
      objectName: dr.objectName,
      campaignId: ad?.campaignId ?? null,
      reason: dr.reason,
      detail: dr.detail,
      before: {},
      after: {},
      evidence: evidenceOf(adRow.get(dr.objectId), accountCpq, s.windowDays),
    });
    if (!d) continue;
    if (ad && handsOff.has(ad.campaignId)) {
      d.outcome = 'skip';
      d.blockedBy = 'hands_off';
    } else d.blockedBy = 'needs_person';
  }

  // --- run limit ---
  let applied = 0;
  for (const d of decisions) {
    if (d.outcome !== 'apply') continue;
    applied++;
    if (applied > HARD_MAX_AUTO_CHANGES_PER_RUN) {
      d.outcome = 'propose';
      d.blockedBy = 'run_limit';
    }
  }
  return { decisions, notes };
}

/** Decision → the optimiser recommendation row it is saved as (approve / reject / undo reuse it). */
export function toRecommendationDraft(d: EngineDecision): RecommendationDraft {
  return {
    level: d.level,
    objectId: d.objectId,
    objectName: d.objectName,
    kind: d.kind,
    reason: d.reason.slice(0, 32),
    detail:
      d.kind === 'raise_budget' || d.kind === 'lower_budget'
        ? `${d.detail} ${d.kind === 'raise_budget' ? 'Raise' : 'Lower'} the daily budget from ${d.before.dailyBudget} to ${d.after.dailyBudget} ${d.after.currency ?? ''}.`.trim()
        : d.detail,
    metrics: { ...d.evidence, engine: 'm4', blockedBy: d.blockedBy, creativeProposalId: d.creativeProposalId },
    proposed:
      d.kind === 'pause'
        ? { status: 'PAUSED' }
        : d.kind === 'refresh_creative'
          ? {}
          : { dailyBudget: Number(d.after.dailyBudget), currentDailyBudget: Number(d.before.dailyBudget) },
  };
}

// ------------------------------------------------------------------ money picture

export interface MoneyPicture {
  from: string;
  to: string;
  currency: string;
  spend: number;
  leads: number;
  qualified: number;
  visits: number;
  sales: number;
  saleValue: number;
  costPerLead: number | null;
  costPerQualified: number | null;
  costPerVisit: number | null;
  costPerSale: number | null;
  /** sale value / spend. */
  roas: number | null;
}

export function moneyPicture(i: { from: string; to: string; currency: string; spend: number; leads: number; qualified: number; visits: number; sales: number; saleValue: number }): MoneyPicture {
  const per = (n: number) => (n > 0 && i.spend > 0 ? Math.round(i.spend / n) : null);
  return {
    ...i,
    spend: Math.round(i.spend),
    saleValue: Math.round(i.saleValue),
    costPerLead: per(i.leads),
    costPerQualified: per(i.qualified),
    costPerVisit: per(i.visits),
    costPerSale: per(i.sales),
    roas: i.spend > 0 && i.saleValue > 0 ? Math.round((i.saleValue / i.spend) * 100) / 100 : null,
  };
}

/** Plain-words summary lines for the owner's daily notification. */
export function summaryLines(picture: MoneyPicture, decisions: EngineDecision[]): string[] {
  const m = (n: number | null) => (n == null ? '-' : `${picture.currency} ${n.toLocaleString('en-IN')}`);
  const lines = [
    `Yesterday: spent ${m(picture.spend)}, ${picture.leads} leads, ${picture.qualified} qualified, ${picture.visits} visits, ${picture.sales} sales worth ${m(picture.saleValue)}.`,
  ];
  const verb: Record<EngineKind, string> = { pause: 'Paused', raise_budget: 'Raised budget', lower_budget: 'Lowered budget', refresh_creative: 'New creative needed' };
  for (const d of decisions.filter((x) => x.outcome === 'apply').slice(0, 5)) lines.push(`• ${verb[d.kind]}: ${d.objectName}.`);
  const proposed = decisions.filter((x) => x.outcome === 'propose').length;
  if (proposed) lines.push(`${proposed} proposal${proposed === 1 ? '' : 's'} wait for you.`);
  return lines;
}
