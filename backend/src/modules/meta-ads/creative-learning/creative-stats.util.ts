/**
 * Outcome maths for creative learning (package M3): rates with Wilson intervals, cost per outcome
 * with a range, and the plain-words verdict of one group of ads against the rest.
 *
 * Every verdict is a correlation between what an ad showed and what its leads did, never a cause:
 * the ads ran at different times, to different people, with different budgets.
 */

export interface OutcomeCounts {
  spend: number;
  impressions: number;
  clicks: number;
  leads: number;
  qualified: number;
  visited: number;
  won: number;
  saleValue: number;
  junk: number;
}

export const emptyCounts = (): OutcomeCounts => ({
  spend: 0,
  impressions: 0,
  clicks: 0,
  leads: 0,
  qualified: 0,
  visited: 0,
  won: 0,
  saleValue: 0,
  junk: 0,
});

export function addCounts(
  a: OutcomeCounts,
  b: Partial<OutcomeCounts>,
): OutcomeCounts {
  return {
    spend: a.spend + (b.spend ?? 0),
    impressions: a.impressions + (b.impressions ?? 0),
    clicks: a.clicks + (b.clicks ?? 0),
    leads: a.leads + (b.leads ?? 0),
    qualified: a.qualified + (b.qualified ?? 0),
    visited: a.visited + (b.visited ?? 0),
    won: a.won + (b.won ?? 0),
    saleValue: a.saleValue + (b.saleValue ?? 0),
    junk: a.junk + (b.junk ?? 0),
  };
}

export interface Rate {
  /** successes / n, null when n = 0. */
  rate: number | null;
  low: number | null;
  high: number | null;
  n: number;
  k: number;
}

const Z95 = 1.96;

/** Wilson score interval (95 %): honest at small n and at 0 or n successes. */
export function wilson(k: number, n: number, z = Z95): Rate {
  if (!n || n <= 0) return { rate: null, low: null, high: null, n: 0, k: 0 };
  const kk = Math.max(0, Math.min(k, n));
  const p = kk / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    rate: p,
    low: Math.max(0, centre - half),
    high: Math.min(1, centre + half),
    n,
    k: kk,
  };
}

export interface CostRange {
  /** spend / outcomes, null when there are no outcomes. */
  cost: number | null;
  /** Range from the rate interval: spend / (leads × high) … spend / (leads × low). */
  low: number | null;
  high: number | null;
}

/** Cost per outcome with a range that widens when the counts are small. */
export function costPerOutcome(
  spend: number,
  leads: number,
  outcomes: number,
): CostRange {
  if (spend <= 0) return { cost: null, low: null, high: null };
  const r = wilson(outcomes, leads);
  const cost = outcomes > 0 ? spend / outcomes : null;
  const low = r.high && leads ? spend / (leads * r.high) : null;
  const high = r.low && leads ? spend / (leads * r.low) : null;
  return { cost, low, high };
}

export type Verdict =
  | 'not_enough_data'
  | 'clearly_better'
  | 'leaning_better'
  | 'about_the_same'
  | 'leaning_worse'
  | 'clearly_worse';

/** English labels; the web and app translate them through i18n (webCreativeLearning.verdict.*). */
export const VERDICT_LABEL: Record<Verdict, string> = {
  not_enough_data: 'Not enough data yet',
  clearly_better: 'Clearly better',
  leaning_better: 'Leaning better',
  about_the_same: 'About the same',
  leaning_worse: 'Leaning worse',
  clearly_worse: 'Clearly worse',
};

export interface SampleRules {
  /** Fewest leads in a group (and in the rest) before any verdict (default 20). */
  minLeads: number;
  /** Fewest outcomes (in both groups together) before any verdict (default 3). */
  minEvents: number;
}

export const DEFAULT_SAMPLE_RULES: SampleRules = { minLeads: 20, minEvents: 3 };

export interface Comparison {
  verdict: Verdict;
  label: string;
  group: Rate;
  rest: Rate;
  /** Two-proportion z (pooled); positive = the group's rate is higher. */
  z: number | null;
  /** True when the counts are under the sample rules (the verdict is then not_enough_data). */
  smallSample: boolean;
}

/**
 * The group's rate against the rest of the ads. `higherIsBetter` is false for junk.
 * - under the sample rules → not enough data yet;
 * - |z| ≥ 1.96 and the 95 % intervals do not overlap → clearly better / worse;
 * - |z| ≥ 1.0 → leaning better / worse;
 * - else about the same.
 */
export function compareRates(
  groupK: number,
  groupN: number,
  restK: number,
  restN: number,
  rules: SampleRules = DEFAULT_SAMPLE_RULES,
  higherIsBetter = true,
): Comparison {
  const group = wilson(groupK, groupN);
  const rest = wilson(restK, restN);
  const small =
    groupN < rules.minLeads ||
    restN < rules.minLeads ||
    groupK + restK < rules.minEvents;
  if (small)
    return {
      verdict: 'not_enough_data',
      label: VERDICT_LABEL.not_enough_data,
      group,
      rest,
      z: null,
      smallSample: true,
    };
  const p = (groupK + restK) / (groupN + restN);
  const se = Math.sqrt(p * (1 - p) * (1 / groupN + 1 / restN));
  const z = se > 0 ? ((group.rate ?? 0) - (rest.rate ?? 0)) / se : 0;
  const signed = higherIsBetter ? z : -z;
  const apart =
    group.low !== null &&
    group.high !== null &&
    rest.low !== null &&
    rest.high !== null &&
    (group.low > rest.high || group.high < rest.low);
  let verdict: Verdict = 'about_the_same';
  if (signed >= Z95 && apart) verdict = 'clearly_better';
  else if (signed <= -Z95 && apart) verdict = 'clearly_worse';
  else if (signed >= 1) verdict = 'leaning_better';
  else if (signed <= -1) verdict = 'leaning_worse';
  return {
    verdict,
    label: VERDICT_LABEL[verdict],
    group,
    rest,
    z: Math.round(z * 100) / 100,
    smallSample: false,
  };
}

export interface OutcomeView extends OutcomeCounts {
  cpl: number | null;
  qualifiedRate: Rate;
  visitRate: Rate;
  saleRate: Rate;
  junkRate: Rate;
  costPerQualified: CostRange;
  costPerVisit: CostRange;
  costPerSale: CostRange;
  /** Leads under the minimum: every number here is a small sample. */
  smallSample: boolean;
}

export function outcomeView(
  c: OutcomeCounts,
  rules: SampleRules = DEFAULT_SAMPLE_RULES,
): OutcomeView {
  return {
    ...c,
    spend: round2(c.spend),
    saleValue: round2(c.saleValue),
    cpl: c.leads > 0 && c.spend > 0 ? round2(c.spend / c.leads) : null,
    qualifiedRate: wilson(c.qualified, c.leads),
    visitRate: wilson(c.visited, c.leads),
    saleRate: wilson(c.won, c.leads),
    junkRate: wilson(c.junk, c.leads),
    costPerQualified: roundRange(costPerOutcome(c.spend, c.leads, c.qualified)),
    costPerVisit: roundRange(costPerOutcome(c.spend, c.leads, c.visited)),
    costPerSale: roundRange(costPerOutcome(c.spend, c.leads, c.won)),
    smallSample: c.leads < rules.minLeads,
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const roundRange = (r: CostRange): CostRange => ({
  cost: r.cost === null ? null : round2(r.cost),
  low: r.low === null ? null : round2(r.low),
  high: r.high === null ? null : round2(r.high),
});

const DID = {
  qualified: 'reached qualified',
  visit: 'visited',
  sale: 'bought',
  junk: 'were junk',
} as const;

const pct = (v: number | null) =>
  v === null ? 'n/a' : `${Math.round(v * 1000) / 10}%`;

/** Words that claim a cause. Report sentences never use them (checked in tests and before saving). */
export const CAUSAL_WORDS =
  /\b(because|caused?|causes|causing|drives?|driving|makes?|made|leads? to|results? in|thanks to|due to|works?|proves?|guarantees?)\b/i;

export function assertCorrelationWording(sentence: string): string {
  if (CAUSAL_WORDS.test(sentence))
    throw new Error(`Report wording claims a cause: "${sentence}"`);
  return sentence;
}

/**
 * One sentence about a group, worded as a correlation, with the sample size in it.
 * e.g. "Ads showing Alaska Granite went with a qualified rate of 12% (24 of 200 leads) against 6% for the
 * other ads (30 of 500): leaning better."
 */
export function comparisonSentence(
  subject: string,
  outcome: 'qualified' | 'visit' | 'sale' | 'junk',
  cmp: Comparison,
): string {
  const what =
    outcome === 'qualified'
      ? 'a qualified rate'
      : outcome === 'visit'
        ? 'a visit rate'
        : outcome === 'sale'
          ? 'a sale rate'
          : 'a junk rate';
  const s =
    cmp.verdict === 'not_enough_data'
      ? `${subject}: ${cmp.group.k} of ${cmp.group.n} leads ${DID[outcome]}, not enough data yet to compare.`
      : `${subject} went with ${what} of ${pct(cmp.group.rate)} (${cmp.group.k} of ${cmp.group.n} leads) against ${pct(cmp.rest.rate)} for the other ads (${cmp.rest.k} of ${cmp.rest.n}): ${cmp.label.toLowerCase()}.`;
  return assertCorrelationWording(s);
}
