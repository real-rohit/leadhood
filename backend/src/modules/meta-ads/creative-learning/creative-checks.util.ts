import type { CreativeTags } from '../../../core/database/schema/meta_creative_learning.js';
import { CREATIVE_FORMATS, tagValue } from './creative-tags.util.js';
import type { Verdict } from './creative-stats.util.js';

// ───────────────────────── Tired creatives ─────────────────────────

export interface WeekPoint {
  weekStart: string;
  spend: number;
  impressions: number;
  clicks: number;
  /** Meta's frequency for the week (impressions / reach); null when only daily rows are known. */
  frequency: number | null;
  leads: number;
}

export type FatigueState =
  'not_enough_data' | 'stopped' | 'fresh' | 'tiring' | 'tired';

export interface FatigueRead {
  state: FatigueState;
  /** Plain English lines (the web shows them translated by key where it can). */
  reasons: string[];
  frequency: number | null;
  ctrEarly: number | null;
  ctrLate: number | null;
  leadsPer1kEarly: number | null;
  leadsPer1kLate: number | null;
  weeks: number;
}

export interface FatigueRules {
  /** Frequency from which people have seen the ad often (default 3). */
  frequency: number;
  /** Fewest impressions for a week to count (default 500). */
  minWeekImpressions: number;
  /** CTR fall (share) that counts as falling (default 0.25). */
  ctrDrop: number;
  /** Leads per 1,000 impressions fall (share) that counts as falling (default 0.3). */
  leadDrop: number;
}

export const DEFAULT_FATIGUE_RULES: FatigueRules = {
  frequency: 3,
  minWeekImpressions: 500,
  ctrDrop: 0.25,
  leadDrop: 0.3,
};

const avg = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;

/**
 * Early weeks against the latest weeks of one ad. Tired = seen often (frequency at or above the
 * rule) and falling results, or, when Meta's frequency is unknown, both the click rate and the
 * leads per 1,000 impressions falling. One sign alone = tiring.
 */
export function readFatigue(
  weeksIn: WeekPoint[],
  rules: FatigueRules = DEFAULT_FATIGUE_RULES,
  today = new Date(),
): FatigueRead {
  const weeks = [...weeksIn].sort((a, b) =>
    a.weekStart.localeCompare(b.weekStart),
  );
  const counted = weeks.filter(
    (w) => w.impressions >= rules.minWeekImpressions,
  );
  const base: FatigueRead = {
    state: 'not_enough_data',
    reasons: [],
    frequency: null,
    ctrEarly: null,
    ctrLate: null,
    leadsPer1kEarly: null,
    leadsPer1kLate: null,
    weeks: counted.length,
  };
  const last = weeks[weeks.length - 1];
  const lastDate = last ? new Date(`${last.weekStart}T00:00:00Z`) : null;
  if (
    !last ||
    !lastDate ||
    today.getTime() - lastDate.getTime() > 14 * 86400_000 ||
    last.spend <= 0
  ) {
    return { ...base, state: last ? 'stopped' : 'not_enough_data' };
  }
  if (counted.length < 3) return base;
  const early = counted.slice(0, 2);
  const late = counted.slice(-2);
  const ctr = (ws: WeekPoint[]) =>
    avg(ws.map((w) => (w.impressions ? w.clicks / w.impressions : 0)));
  const lpk = (ws: WeekPoint[]) =>
    avg(ws.map((w) => (w.impressions ? (w.leads * 1000) / w.impressions : 0)));
  const ctrEarly = ctr(early);
  const ctrLate = ctr(late);
  const lpkEarly = lpk(early);
  const lpkLate = lpk(late);
  const freqs = late
    .map((w) => w.frequency)
    .filter((f): f is number => f !== null && Number.isFinite(f));
  const frequency = freqs.length ? Math.max(...freqs) : null;
  const ctrFell =
    ctrEarly !== null &&
    ctrEarly > 0 &&
    ctrLate !== null &&
    1 - ctrLate / ctrEarly >= rules.ctrDrop;
  const leadsFell =
    lpkEarly !== null &&
    lpkEarly > 0 &&
    lpkLate !== null &&
    1 - lpkLate / lpkEarly >= rules.leadDrop;
  const seenOften = frequency !== null && frequency >= rules.frequency;
  const reasons: string[] = [];
  if (seenOften)
    reasons.push(
      `People saw it ${frequency.toFixed(1)} times on average in a week.`,
    );
  if (ctrFell)
    reasons.push(
      `Click rate fell from ${(ctrEarly * 100).toFixed(2)}% to ${(ctrLate * 100).toFixed(2)}%.`,
    );
  if (leadsFell)
    reasons.push(
      `Leads per 1,000 views fell from ${lpkEarly.toFixed(2)} to ${lpkLate.toFixed(2)}.`,
    );
  let state: FatigueState = 'fresh';
  if (
    (seenOften && (ctrFell || leadsFell)) ||
    (frequency === null && ctrFell && leadsFell)
  )
    state = 'tired';
  else if (seenOften || ctrFell || leadsFell) state = 'tiring';
  return {
    state,
    reasons,
    frequency: frequency === null ? null : Math.round(frequency * 100) / 100,
    ctrEarly,
    ctrLate,
    leadsPer1kEarly: lpkEarly,
    leadsPer1kLate: lpkLate,
    weeks: counted.length,
  };
}

/** Monday (UTC) of the week a date falls in, as YYYY-MM-DD. */
export function weekStartOf(d: Date | string): string {
  const x =
    typeof d === 'string'
      ? new Date(`${d.slice(0, 10)}T00:00:00Z`)
      : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = (x.getUTCDay() + 6) % 7;
  x.setUTCDate(x.getUTCDate() - day);
  return x.toISOString().slice(0, 10);
}

// ───────────────────────── Variety in an ad set ─────────────────────────

export interface VarietyCreative {
  adId: string;
  adName: string | null;
  tags: CreativeTags;
  mediaKey: string | null;
  textKey: string | null;
}

export type DuplicateWhy =
  'same_media' | 'same_text' | 'same_product_format_hook';

export interface VarietySuggestion {
  kind: 'format' | 'hookType' | 'family';
  value: string;
  /** English line for people and AI clients. */
  why: string;
  verdictElsewhere: Verdict | null;
}

export interface VarietyRead {
  adsetId: string;
  adsetName: string | null;
  creatives: number;
  pairs: number;
  duplicatePairs: Array<{ a: string; b: string; why: DuplicateWhy[] }>;
  /** Share of pairs that are near-duplicates. */
  duplicateShare: number;
  /** Groups of ads Meta is likely to treat as one ad. */
  lookAlikeGroups: string[][];
  flagged: boolean;
  formats: string[];
  hookTypes: string[];
  families: string[];
  suggestions: VarietySuggestion[];
}

const PROVEN_HOOKS = [
  'price',
  'stock',
  'factory_direct',
  'problem',
  'quality',
] as const;

export function duplicateWhy(
  a: VarietyCreative,
  b: VarietyCreative,
): DuplicateWhy[] {
  const why: DuplicateWhy[] = [];
  if (a.mediaKey && a.mediaKey === b.mediaKey) why.push('same_media');
  if (a.textKey && a.textKey === b.textKey) why.push('same_text');
  const same = (k: 'product' | 'family' | 'format' | 'hookType') => {
    const x = tagValue(a.tags, k);
    return x !== null && x === tagValue(b.tags, k);
  };
  if ((same('product') || same('family')) && same('format') && same('hookType'))
    why.push('same_product_format_hook');
  return why;
}

/**
 * Near-duplicates inside one ad set, and what kind of different creative is missing. Flagged when
 * two or more creatives run and at least half of the pairs look alike. `elsewhere` holds the
 * verdict of each attribute across all ads ("format:video" → leaning_better), used to order the
 * suggestions (better first, never a worse one).
 */
export function readVariety(
  adsetId: string,
  adsetName: string | null,
  creatives: VarietyCreative[],
  opts: {
    elsewhere?: Record<string, Verdict>;
    sellingFamilies?: string[];
  } = {},
): VarietyRead {
  const pairs: VarietyRead['duplicatePairs'] = [];
  let total = 0;
  const parent = new Map<string, string>(
    creatives.map((c) => [c.adId, c.adId]),
  );
  const find = (x: string): string =>
    parent.get(x) === x ? x : find(parent.get(x)!);
  for (let i = 0; i < creatives.length; i++) {
    for (let j = i + 1; j < creatives.length; j++) {
      total += 1;
      const why = duplicateWhy(creatives[i], creatives[j]);
      if (why.length) {
        pairs.push({ a: creatives[i].adId, b: creatives[j].adId, why });
        parent.set(find(creatives[j].adId), find(creatives[i].adId));
      }
    }
  }
  const groups = new Map<string, string[]>();
  for (const c of creatives) {
    const root = find(c.adId);
    groups.set(root, [...(groups.get(root) ?? []), c.adId]);
  }
  const lookAlikeGroups = [...groups.values()].filter((g) => g.length > 1);
  const values = (k: 'format' | 'hookType' | 'family') => [
    ...new Set(
      creatives
        .map((c) => tagValue(c.tags, k))
        .filter((v): v is string => Boolean(v)),
    ),
  ];
  const formats = values('format');
  const hookTypes = values('hookType');
  const families = values('family');
  const elsewhere = opts.elsewhere ?? {};
  const rank: Record<string, number> = {
    clearly_better: 0,
    leaning_better: 1,
    about_the_same: 2,
    not_enough_data: 3,
  };
  const suggestions: VarietySuggestion[] = [];
  const consider = (
    kind: VarietySuggestion['kind'],
    value: string,
    why: string,
  ) => {
    const v = elsewhere[`${kind}:${value}`] ?? null;
    if (v === 'leaning_worse' || v === 'clearly_worse') return;
    suggestions.push({ kind, value, why, verdictElsewhere: v });
  };
  for (const f of CREATIVE_FORMATS) {
    if (f === 'catalog' || formats.includes(f)) continue;
    consider('format', f, `No ${f} ad in this ad set.`);
  }
  for (const h of PROVEN_HOOKS) {
    if (hookTypes.includes(h)) continue;
    consider(
      'hookType',
      h,
      `No ad here opens with a ${h.replace('_', ' ')} line.`,
    );
  }
  if (families.length <= 1) {
    for (const fam of opts.sellingFamilies ?? []) {
      if (families.includes(fam)) continue;
      consider(
        'family',
        fam,
        `Every ad here shows ${families[0] ?? 'the same product'}; ${fam} also sells.`,
      );
    }
  }
  suggestions.sort(
    (a, b) =>
      (rank[a.verdictElsewhere ?? 'not_enough_data'] ?? 3) -
      (rank[b.verdictElsewhere ?? 'not_enough_data'] ?? 3),
  );
  const duplicateShare = total ? pairs.length / total : 0;
  return {
    adsetId,
    adsetName,
    creatives: creatives.length,
    pairs: total,
    duplicatePairs: pairs,
    duplicateShare: Math.round(duplicateShare * 100) / 100,
    lookAlikeGroups,
    flagged: creatives.length >= 2 && duplicateShare >= 0.5,
    formats,
    hookTypes,
    families,
    // At most two of each kind, so a missing family is not crowded out by format and hook gaps.
    suggestions: (['format', 'hookType', 'family'] as const)
      .flatMap((k) => suggestions.filter((x) => x.kind === k).slice(0, 2))
      .sort(
        (a, b) =>
          (rank[a.verdictElsewhere ?? 'not_enough_data'] ?? 3) -
          (rank[b.verdictElsewhere ?? 'not_enough_data'] ?? 3),
      ),
  };
}
