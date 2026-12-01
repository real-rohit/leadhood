import type {
  CreativeTagKey,
  MetaAdCreativeRow,
} from '../../../core/database/schema/meta_creative_learning.js';
import {
  readFatigue,
  readVariety,
  weekStartOf,
  type FatigueRead,
  type FatigueRules,
  type VarietyRead,
  type WeekPoint,
} from './creative-checks.util.js';
import {
  addCounts,
  assertCorrelationWording,
  compareRates,
  comparisonSentence,
  emptyCounts,
  outcomeView,
  type Comparison,
  type OutcomeCounts,
  type OutcomeView,
  type SampleRules,
  type Verdict,
} from './creative-stats.util.js';
import { tagValue } from './creative-tags.util.js';
import type { AdLeadRow, WeeklyIn } from './creative-learning.repository.js';

/** Spend, views and clicks of one ad in the window (from MetaAdsDashboardService.byAd). */
export interface AdSpend {
  adId: string;
  adName: string | null;
  spend: number;
  impressions: number;
  clicks: number;
  /** Form fills and chats Meta counted (also those not matched to a Leadhood lead). */
  metaLeads: number;
}

export interface CreativeOutcomeRow {
  adId: string;
  adName: string | null;
  adsetId: string | null;
  adsetName: string | null;
  campaignName: string | null;
  thumbnailUrl: string | null;
  headline: string | null;
  hook: string | null;
  tags: MetaAdCreativeRow['tags'];
  metaLeads: number;
  outcome: OutcomeView;
  /** Against all other ads: qualified rate, sale rate, junk rate. */
  vsRest: { qualified: Comparison; sale: Comparison; junk: Comparison };
  fatigue: FatigueRead;
  junkWhy: Record<string, number>;
  byCustomerType: Record<string, OutcomeCounts>;
  byLeadSource: Record<string, OutcomeCounts>;
  /** Leads that came through another lead of the same person, or an ad chat without a click id (M0). */
  personLinkedLeads: number;
}

export const ATTRIBUTE_KEYS: CreativeTagKey[] = [
  'family',
  'format',
  'hookType',
  'offerType',
  'language',
  'destination',
  'product',
];

export interface AttributeGroup {
  key: CreativeTagKey;
  value: string;
  ads: number;
  outcome: OutcomeView;
  qualified: Comparison;
  sale: Comparison;
  junk: Comparison;
  /** Correlation sentences with the sample sizes in them. */
  lines: string[];
}

const UNKNOWN = '(not known)';

function countsOf(leads: AdLeadRow[]): OutcomeCounts {
  const c = emptyCounts();
  c.leads = leads.length;
  for (const l of leads) {
    if (l.qualified) c.qualified += 1;
    if (l.visited) c.visited += 1;
    if (l.won) c.won += 1;
    c.saleValue += l.saleValue || 0;
    if (l.junk) c.junk += 1;
  }
  return c;
}

/** Leads of each ad, each lead once per ad. */
export function leadsByAd(rows: AdLeadRow[]): Map<string, AdLeadRow[]> {
  const m = new Map<string, AdLeadRow[]>();
  for (const r of rows) m.set(r.adId, [...(m.get(r.adId) ?? []), r]);
  return m;
}

function sliceBy(
  leads: AdLeadRow[],
  key: (l: AdLeadRow) => string | null,
): Record<string, OutcomeCounts> {
  const out: Record<string, AdLeadRow[]> = {};
  for (const l of leads) {
    const k = key(l) ?? UNKNOWN;
    (out[k] ??= []).push(l);
  }
  return Object.fromEntries(
    Object.entries(out).map(([k, v]) => [k, countsOf(v)]),
  );
}

export function weekPoints(
  adId: string,
  weekly: WeeklyIn[],
  leads: AdLeadRow[],
): WeekPoint[] {
  const byWeek = new Map<string, number>();
  for (const l of leads)
    if (l.at && l.via !== 'person_link')
      byWeek.set(weekStartOf(l.at), (byWeek.get(weekStartOf(l.at)) ?? 0) + 1);
  return weekly
    .filter((w) => w.adId === adId)
    .map((w) => ({
      weekStart: w.weekStart,
      spend: w.spend,
      impressions: w.impressions,
      clicks: w.clicks,
      frequency: w.frequency,
      leads: byWeek.get(w.weekStart) ?? 0,
    }));
}

/** One row per creative with its outcomes, comparisons against the other ads and the tired check. */
export function creativeOutcomes(
  creatives: MetaAdCreativeRow[],
  spend: AdSpend[],
  leadRows: AdLeadRow[],
  weekly: WeeklyIn[],
  rules: SampleRules,
  fatigueRules: FatigueRules,
  today = new Date(),
): CreativeOutcomeRow[] {
  const spendBy = new Map(spend.map((s) => [s.adId, s]));
  const leadsBy = leadsByAd(leadRows);
  const all = countsOf(leadRows);
  const ids = new Set([...creatives.map((c) => c.adId)]);
  const rows: CreativeOutcomeRow[] = [];
  for (const c of creatives) {
    const leads = leadsBy.get(c.adId) ?? [];
    const s = spendBy.get(c.adId);
    const counts = addCounts(countsOf(leads), {
      spend: s?.spend ?? 0,
      impressions: s?.impressions ?? 0,
      clicks: s?.clicks ?? 0,
    });
    const rest = {
      leads: all.leads - counts.leads,
      qualified: all.qualified - counts.qualified,
      won: all.won - counts.won,
      junk: all.junk - counts.junk,
    };
    const junkWhy: Record<string, number> = {};
    for (const l of leads)
      if (l.junkWhy) junkWhy[l.junkWhy] = (junkWhy[l.junkWhy] ?? 0) + 1;
    rows.push({
      adId: c.adId,
      adName: c.adName ?? s?.adName ?? null,
      adsetId: c.adsetId,
      adsetName: c.adsetName,
      campaignName: c.campaignName,
      thumbnailUrl: c.thumbnailUrl,
      headline: c.headline,
      hook: tagValue(c.tags, 'hook'),
      tags: c.tags,
      metaLeads: s?.metaLeads ?? 0,
      outcome: outcomeView(counts, rules),
      vsRest: {
        qualified: compareRates(
          counts.qualified,
          counts.leads,
          rest.qualified,
          rest.leads,
          rules,
        ),
        sale: compareRates(
          counts.won,
          counts.leads,
          rest.won,
          rest.leads,
          rules,
        ),
        junk: compareRates(
          counts.junk,
          counts.leads,
          rest.junk,
          rest.leads,
          rules,
          false,
        ),
      },
      fatigue: readFatigue(
        weekPoints(c.adId, weekly, leads),
        fatigueRules,
        today,
      ),
      junkWhy,
      byCustomerType: sliceBy(leads, (l) => l.customerType),
      byLeadSource: sliceBy(leads, (l) => l.leadSource),
      personLinkedLeads: leads.filter((l) => l.via === 'person_link').length,
    });
  }
  // Ads with spend or leads but no creative row yet still show, untagged.
  for (const s of spend) {
    if (ids.has(s.adId) || s.adId === 'unknown') continue;
    const leads = leadsBy.get(s.adId) ?? [];
    const counts = addCounts(countsOf(leads), {
      spend: s.spend,
      impressions: s.impressions,
      clicks: s.clicks,
    });
    const rest = {
      leads: all.leads - counts.leads,
      qualified: all.qualified - counts.qualified,
      won: all.won - counts.won,
      junk: all.junk - counts.junk,
    };
    rows.push({
      adId: s.adId,
      adName: s.adName,
      adsetId: null,
      adsetName: null,
      campaignName: null,
      thumbnailUrl: null,
      headline: null,
      hook: null,
      tags: {},
      metaLeads: s.metaLeads,
      outcome: outcomeView(counts, rules),
      vsRest: {
        qualified: compareRates(
          counts.qualified,
          counts.leads,
          rest.qualified,
          rest.leads,
          rules,
        ),
        sale: compareRates(
          counts.won,
          counts.leads,
          rest.won,
          rest.leads,
          rules,
        ),
        junk: compareRates(
          counts.junk,
          counts.leads,
          rest.junk,
          rest.leads,
          rules,
          false,
        ),
      },
      fatigue: readFatigue(
        weekPoints(s.adId, weekly, leads),
        fatigueRules,
        today,
      ),
      junkWhy: {},
      byCustomerType: sliceBy(leads, (l) => l.customerType),
      byLeadSource: sliceBy(leads, (l) => l.leadSource),
      personLinkedLeads: leads.filter((l) => l.via === 'person_link').length,
    });
  }
  return rows.sort(
    (a, b) =>
      b.outcome.spend - a.outcome.spend || b.outcome.leads - a.outcome.leads,
  );
}

const LABEL: Record<string, string> = {
  family: 'Ads showing',
  product: 'Ads showing',
  format: 'Ads in the format',
  hookType: 'Ads opening with a',
  offerType: 'Ads with the offer type',
  language: 'Ads written in',
  destination: 'Ads that open',
};

export function attributeSubject(key: CreativeTagKey, value: string): string {
  if (key === 'hookType')
    return `Ads opening with a ${value.replace('_', ' ')} line`;
  return `${LABEL[key] ?? 'Ads with'} ${value}`;
}

/** Outcomes per attribute value (each ad counts in the group of its tag value). */
export function attributeGroups(
  rows: CreativeOutcomeRow[],
  rules: SampleRules,
  keys: CreativeTagKey[] = ATTRIBUTE_KEYS,
): AttributeGroup[] {
  const all = rows.reduce((acc, r) => addCounts(acc, r.outcome), emptyCounts());
  const out: AttributeGroup[] = [];
  for (const key of keys) {
    const groups = new Map<string, CreativeOutcomeRow[]>();
    for (const r of rows) {
      const v = tagValue(r.tags, key) ?? UNKNOWN;
      groups.set(v, [...(groups.get(v) ?? []), r]);
    }
    for (const [value, members] of groups) {
      const c = members.reduce(
        (acc, r) => addCounts(acc, r.outcome),
        emptyCounts(),
      );
      const restLeads = all.leads - c.leads;
      // One ad cannot say anything about an attribute: a group needs two or more ads with leads.
      const adsWithLeads = members.filter((r) => r.outcome.leads > 0).length;
      const groupRules =
        adsWithLeads >= 2
          ? rules
          : { ...rules, minLeads: Number.MAX_SAFE_INTEGER };
      const qualified = compareRates(
        c.qualified,
        c.leads,
        all.qualified - c.qualified,
        restLeads,
        groupRules,
      );
      const sale = compareRates(
        c.won,
        c.leads,
        all.won - c.won,
        restLeads,
        groupRules,
      );
      const junk = compareRates(
        c.junk,
        c.leads,
        all.junk - c.junk,
        restLeads,
        groupRules,
        false,
      );
      const subject = attributeSubject(key, value);
      out.push({
        key,
        value,
        ads: members.length,
        outcome: outcomeView(c, rules),
        qualified,
        sale,
        junk,
        lines:
          value === UNKNOWN
            ? []
            : [
                comparisonSentence(subject, 'qualified', qualified),
                comparisonSentence(subject, 'sale', sale),
              ],
      });
    }
  }
  return out;
}

/** "format:video" → verdict on qualified rate, for ordering variety suggestions. */
export function verdictIndex(
  groups: AttributeGroup[],
): Record<string, Verdict> {
  const idx: Record<string, Verdict> = {};
  for (const g of groups) idx[`${g.key}:${g.value}`] = g.qualified.verdict;
  return idx;
}

export function varietyByAdset(
  creatives: MetaAdCreativeRow[],
  activeAdIds: Set<string>,
  groups: AttributeGroup[],
  sellingFamilies: string[],
): VarietyRead[] {
  const by = new Map<string, MetaAdCreativeRow[]>();
  for (const c of creatives) {
    if (!c.adsetId || !activeAdIds.has(c.adId)) continue;
    by.set(c.adsetId, [...(by.get(c.adsetId) ?? []), c]);
  }
  const elsewhere = verdictIndex(groups);
  return [...by.entries()]
    .map(([adsetId, list]) =>
      readVariety(
        adsetId,
        list[0]?.adsetName ?? null,
        list.map((c) => ({
          adId: c.adId,
          adName: c.adName,
          tags: c.tags,
          mediaKey: c.mediaKey,
          textKey: c.textKey,
        })),
        { elsewhere, sellingFamilies },
      ),
    )
    .sort(
      (a, b) =>
        Number(b.flagged) - Number(a.flagged) || b.creatives - a.creatives,
    );
}

/** The lines every report carries (what the numbers can and cannot say). */
export const REPORT_CAVEATS = [
  'These numbers show which ads went with better leads, not why: ads ran at different times, to different people and with different budgets.',
  'Groups under the minimum sample say "not enough data yet" and are not compared.',
  'Sales count only when they are recorded in Leadhood and linked to the lead.',
].map(assertCorrelationWording);
