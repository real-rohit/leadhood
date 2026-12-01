/**
 * Steps 2–4 of the product search: keep only what the customer asked for, score it, handle the
 * budget, and say honestly how good the result is. Pure functions so every rule is unit-tested and
 * the Test search screen can show why a product was chosen.
 */
import { normalizeName, varietyKey, varietyMatchesQuery } from '../product-share.util.js';
import { keywordSynonym, productPrice, type PriceFilter } from '../product-search-filter.util.js';
import type { SearchIntent } from './discovery-intent.util.js';
import { tokenize, wordSimilarity } from './discovery-intent.util.js';
import {
  TEXT_MIN_MEANING,
  type ProductDiscoverySettings,
} from './product-discovery-settings.util.js';

export type DiscoveryCandidate = {
  id: string;
  name: string;
  categoryName: string | null;
  basePrice: unknown;
  unit: string | null;
  color: string | null;
  description: string | null;
  profileText: string;
  tags: string[];
  hasPhoto: boolean;
  /** metadata.stock_status (any form: "in stock", 0, true…), when the item has it. */
  stockStatus?: unknown;
  /** Short scalar metadata values (slab_thickness, finish, brand…) for searchable fields. */
  fields?: Record<string, string>;
};

export type WhyCode =
  | 'exact_name'
  | 'code'
  | 'category'
  | 'color'
  | 'words'
  | 'meaning'
  | 'lead_memory'
  | 'in_budget'
  | 'over_budget'
  | 'other_category'
  | 'promoted'
  | 'cheapest'
  | 'other_color'
  | 'pinned'
  | 'field';

export type ScoredCandidate = DiscoveryCandidate & {
  score: number;
  keyword: number;
  meaning: number;
  why: WhyCode[];
  overBudget?: boolean;
};

export type DiscoveryOutcome =
  | 'exact_name'
  | 'exact_code'
  | 'choice_met'
  | 'relevant'
  | 'closest'
  | 'choice_relaxed'
  | 'budget_nearest'
  | 'budget_other_category'
  | 'budget_none'
  | 'no_match';

export type RankResult = {
  items: ScoredCandidate[];
  outcome: DiscoveryOutcome;
  /** Cheapest price in the customer's material when the budget did not fit. */
  nearestPrice?: number;
  stages: { catalog: number; afterChoice: number; afterRelevance: number; afterBudget: number };
};

const lower = (s: string | null | undefined): string => (s || '').trim().toLowerCase();

const COLOR_FAMILY: Record<string, string[]> = { beige: ['cream'], cream: ['beige'] };

/** Colours of a product, by where they come from. */
function colorSources(c: DiscoveryCandidate, known: string[]) {
  const pick = (words: string[]) => new Set(known.filter((k) => words.includes(k)));
  return {
    name: pick(tokenize(c.name.split(' (')[0]).map((w) => keywordSynonym(w) ?? w)),
    field: c.color?.trim() ? new Set([lower(c.color)]) : new Set<string>(),
    tag: pick(tokenize(c.tags[0] || '').map((w) => keywordSynonym(w) ?? w)),
  };
}

/**
 * 2 = this is the product's colour. 1 = it may be (name and catalog field disagree, or a close
 * family such as cream for beige). 0 = no. Catalog colour fields are often wrong: "Fendi blue" filed
 * as White and Golden Spider (a white marble) must each stay findable without leading the wrong search.
 */
export function colorMatchLevel(c: DiscoveryCandidate, wanted: string, known: string[]): 0 | 1 | 2 {
  const { name, field, tag } = colorSources(c, known);
  const primary = name.size ? name : field.size ? field : tag;
  if (primary.has(wanted)) return 2;
  const secondary = new Set([...name, ...field, ...tag]);
  if (secondary.has(wanted)) return 1;
  if ((COLOR_FAMILY[wanted] || []).some((x) => primary.has(x) || secondary.has(x))) return 1;
  return 0;
}

type Field = { words: string[]; weight: number };

/** Tokens of one item, kept per candidate object (the catalog cache reuses the same objects). */
const FIELDS_CACHE = new WeakMap<DiscoveryCandidate, Field[]>();

function fieldsOf(c: DiscoveryCandidate): Field[] {
  const hit = FIELDS_CACHE.get(c);
  if (hit) return hit;
  const fields = buildFields(c);
  FIELDS_CACHE.set(c, fields);
  return fields;
}

function buildFields(c: DiscoveryCandidate): Field[] {
  return [
    { words: tokenize(c.name.split(' (')[0]), weight: 1 },
    { words: tokenize(`${c.color || ''} ${c.tags.join(' ')}`), weight: 0.7 },
    { words: tokenize(c.categoryName), weight: 0.5 },
    { words: tokenize(`${c.profileText} ${c.description || ''}`), weight: 0.35 },
  ];
}

/** Share of the query (rare words count more) found in the product, 0–1. */
export function keywordScore(
  words: string[],
  c: DiscoveryCandidate,
  idf: Map<string, number>,
): number {
  if (words.length === 0) return 0;
  const fields = fieldsOf(c);
  let got = 0;
  let total = 0;
  for (const w of words) {
    const weight = idf.get(w) ?? 1;
    total += weight;
    let best = 0;
    for (const f of fields) {
      for (const fw of f.words) {
        const s = wordSimilarity(w, fw) * f.weight;
        if (s > best) best = s;
      }
    }
    got += best * weight;
  }
  return total > 0 ? got / total : 0;
}

/** Same score against the product's own name only. */
export function nameScore(words: string[], c: DiscoveryCandidate, idf: Map<string, number>): number {
  if (words.length === 0) return 0;
  const nameWords = fieldsOf(c)[0].words;
  let got = 0;
  let total = 0;
  for (const w of words) {
    const weight = idf.get(w) ?? 1;
    total += weight;
    let best = 0;
    for (const fw of nameWords) {
      const s = wordSimilarity(w, fw);
      if (s > best) best = s;
    }
    got += best * weight;
  }
  return total > 0 ? got / total : 0;
}

/** Rare words count more: "patagonia" says more than "flooring". */
export function inverseDocumentFrequency(
  words: string[],
  catalog: DiscoveryCandidate[],
): Map<string, number> {
  const out = new Map<string, number>();
  const n = catalog.length || 1;
  const haystacks = catalog.map((c) => [...new Set(fieldsOf(c).flatMap((f) => f.words))]);
  for (const w of words) {
    const df = haystacks.filter((h) => h.some((x) => wordSimilarity(w, x) > 0)).length;
    out.set(w, Math.log(1 + (n - df + 0.5) / (df + 0.5)));
  }
  return out;
}

function matchesCode(c: DiscoveryCandidate, codes: string[]): boolean {
  const words = tokenize(c.name);
  const compact = normalizeName(c.name);
  return codes.some((t) => words.includes(t) || (t.length >= 4 && compact.includes(normalizeName(t))));
}

function withinBudget(c: DiscoveryCandidate, f: PriceFilter): boolean {
  const price = productPrice(c);
  if (price === null) return false;
  if (f.unit && lower(c.unit) && lower(c.unit) !== lower(f.unit)) return false;
  if (f.minPrice !== undefined && price < f.minPrice) return false;
  if (f.maxPrice !== undefined && price > f.maxPrice) return false;
  return true;
}

const byPriceAsc = (a: ScoredCandidate, b: ScoredCandidate): number =>
  (productPrice(a) ?? Infinity) - (productPrice(b) ?? Infinity);

/** One stone from each part of the price range, so a browse shows the range instead of one end. */
export function balanceAcrossPrices(items: ScoredCandidate[]): ScoredCandidate[] {
  const priced = items.filter((c) => productPrice(c) !== null).sort(byPriceAsc);
  const noPrice = items.filter((c) => productPrice(c) === null);
  if (priced.length < 3) return [...priced, ...noPrice];
  const bands = 3;
  const buckets: ScoredCandidate[][] = Array.from({ length: bands }, () => []);
  priced.forEach((c, i) => buckets[Math.min(bands - 1, Math.floor((i * bands) / priced.length))].push(c));
  const out: ScoredCandidate[] = [];
  for (let i = 0; out.length < priced.length; i++) {
    for (const b of buckets) if (b[i]) out.push(b[i]);
  }
  return [...out, ...noPrice];
}

/** At most `perVariety` lots of one stone, so the pool holds different stones. */
export function limitLotsPerVariety(
  items: ScoredCandidate[],
  perVariety: number,
  focusKeys: string[] = [],
  clusterOf: (key: string) => string = (k) => k,
): ScoredCandidate[] {
  const seen = new Map<string, number>();
  return items.filter((c) => {
    const raw = varietyKey(c.name) || c.id;
    if (focusKeys.includes(raw)) return true;
    const key = clusterOf(raw);
    const n = seen.get(key) || 0;
    seen.set(key, n + 1);
    return n < perVariety;
  });
}

/** "Volakas and Statuario": each named product gets a place before more lots of the first. */
function namedProductsInTurn(
  items: ScoredCandidate[],
  namedIds: Set<string>,
  clusterOf: (key: string) => string = (k) => k,
): ScoredCandidate[] {
  const groups = new Map<string, ScoredCandidate[]>();
  const others: ScoredCandidate[] = [];
  for (const c of items) {
    if (!namedIds.has(c.id)) {
      others.push(c);
      continue;
    }
    const key = clusterOf(varietyKey(c.name));
    groups.set(key, [...(groups.get(key) || []), c]);
  }
  const lists = [...groups.values()];
  const out: ScoredCandidate[] = [];
  for (let i = 0; out.length < namedIds.size && lists.some((l) => l[i]); i++) {
    for (const l of lists) if (l[i]) out.push(l[i]);
  }
  return [...out, ...others];
}

export function rankCandidates(input: {
  catalog: DiscoveryCandidate[];
  intent: SearchIntent;
  meaningById: Map<string, number>;
  price: PriceFilter | null;
  exclude: string[];
  preferredIds: string[];
  settings: ProductDiscoverySettings;
  knownColors: string[];
  clusterOf?: (key: string) => string;
}): RankResult {
  const { intent, settings: s, knownColors } = input;
  const price: PriceFilter | null =
    input.price ?? (intent.priceEquals ? { minPrice: intent.priceEquals, maxPrice: intent.priceEquals } : null);
  const hidden = new Set(s.hiddenCategories.map(lower));
  const promoted = new Set(s.promotedCategories.map(lower));
  const preferred = new Set(input.preferredIds.map(String));
  const rejected = input.exclude.map((r) => r.trim()).filter((r) => r.length >= 3);

  const live = input.catalog.filter(
    (c) =>
      !hidden.has(lower(c.categoryName)) &&
      !rejected.some((r) => varietyMatchesQuery(c.name, r) || varietyKey(c.name) === normalizeName(r)),
  );
  const stages = { catalog: live.length, afterChoice: 0, afterRelevance: 0, afterBudget: 0 };

  // A product name or lot code decides by itself.
  const named = intent.varietyKeys.length
    ? live.filter((c) => intent.varietyKeys.includes(varietyKey(c.name)))
    : [];
  const coded = intent.codeTerms.length ? live.filter((c) => matchesCode(c, intent.codeTerms)) : [];

  const wantedCats = new Set(intent.categories.map(lower));
  const inCategory = (c: DiscoveryCandidate) => wantedCats.size === 0 || wantedCats.has(lower(c.categoryName));
  const colorLevel = (c: DiscoveryCandidate): number =>
    intent.colors.length === 0
      ? 2
      : Math.max(...intent.colors.map((x) => colorMatchLevel(c, x, knownColors)));
  const inColor = (c: DiscoveryCandidate) => colorLevel(c) > 0;
  const hasMemoryColor = (c: DiscoveryCandidate) =>
    intent.memoryColors.some((x) => colorMatchLevel(c, x, knownColors) > 0);

  const namedIds = new Set(named.map((c) => c.id));
  const choicePool = (): DiscoveryCandidate[] => {
    const categoryOk = s.categoryPolicy === 'strict' ? live.filter(inCategory) : live;
    if (s.colorPolicy !== 'strict' || intent.colors.length === 0) return categoryOk;
    const sure = categoryOk.filter((c) => colorLevel(c) === 2);
    if (sure.length >= 3) return sure;
    const maybe = categoryOk.filter(inColor);
    if (maybe.length > 0) return maybe;
    // Nothing in that colour: stay in the material, and say so.
    relaxed = true;
    return categoryOk;
  };
  let pool: DiscoveryCandidate[];
  let relaxed = false;
  if (named.length > 0 && !intent.varietyIsGeneric) pool = named;
  else if (coded.length > 0) pool = coded;
  else if (named.length > 0) pool = [...named, ...choicePool().filter((c) => !namedIds.has(c.id))];
  else pool = choicePool();
  stages.afterChoice = pool.length;

  const hasText = intent.textWords.length > 0 && named.length === 0 && coded.length === 0;
  const idf = hasText ? inverseDocumentFrequency(intent.textWords, live) : new Map<string, number>();
  const weights = s.nameWeight + s.keywordWeight + s.meaningWeight || 1;
  const memoryCats = new Set(intent.memoryCategories.map(lower));

  const scored: ScoredCandidate[] = pool.map((c) => {
    const keyword = hasText ? keywordScore(intent.textWords, c, idf) : 0;
    const meaning = input.meaningById.get(c.id) ?? 0;
    const why: WhyCode[] = [];
    let score = 0;
    if (namedIds.has(c.id)) {
      score = 100;
      why.push('exact_name');
    } else if (coded.length > 0) {
      score = 100;
      why.push('code');
    } else {
      if (wantedCats.size && inCategory(c)) why.push('category');
      if (intent.colors.length && inColor(c)) why.push('color');
      if (relaxed) why.push('other_color');
      if (hasText) {
        const name = nameScore(intent.textWords, c, idf);
        score = (100 * (s.nameWeight * name + s.keywordWeight * keyword + s.meaningWeight * meaning)) / weights;
        if (keyword >= 0.3) why.push('words');
        if (meaning >= TEXT_MIN_MEANING[s.textStrictness]) why.push('meaning');
      }
      if (s.colorPolicy === 'prefer' && intent.colors.length && inColor(c)) score += 25;
      if (s.categoryPolicy === 'prefer' && wantedCats.size && inCategory(c)) score += 40;
    }
    let lift = 0;
    if (memoryCats.has(lower(c.categoryName))) lift += 1;
    if (hasMemoryColor(c)) lift += 0.5;
    if (preferred.has(String(c.id))) lift += 1;
    if (lift > 0) {
      score += (lift * s.memoryWeight) / 5;
      why.push('lead_memory');
    }
    if (promoted.has(lower(c.categoryName))) {
      score += 2;
      why.push('promoted');
    }
    if (c.hasPhoto) score += 0.5;
    return { ...c, keyword, meaning, score, why };
  });

  // With free words, a product must really relate to them.
  const floor = TEXT_MIN_MEANING[s.textStrictness];
  let relevant = hasText ? scored.filter((c) => c.keyword >= 0.3 || c.meaning >= floor) : scored;
  // A word nothing in this choice carries ("white makrana marble") is a product we do not have. The
  // meaning score cannot prove it exists, so only the words decide; the material still gives options.
  const missingName = hasText && scored.every((c) => c.keyword < 0.3);
  if (relevant.length === 0 && (wantedCats.size > 0 || intent.colors.length > 0)) relevant = scored;
  stages.afterRelevance = relevant.length;
  relevant = [...relevant].sort((a, b) => b.score - a.score || byPriceAsc(a, b));

  const finish = (raw: ScoredCandidate[], outcome: DiscoveryOutcome, nearestPrice?: number): RankResult => {
    const items = named.length > 0 ? namedProductsInTurn(raw, namedIds, input.clusterOf) : raw;
    stages.afterBudget = items.length;
    return { items, outcome, stages, ...(nearestPrice !== undefined ? { nearestPrice } : {}) };
  };
  const onTarget: DiscoveryOutcome =
    named.length > 0
      ? 'exact_name'
      : coded.length > 0
        ? 'exact_code'
        : relaxed
          ? 'choice_relaxed'
          : missingName
            ? 'closest'
            : wantedCats.size || intent.colors.length
              ? 'choice_met'
              : 'relevant';

  if (relevant.length === 0) return finish([], 'no_match');
  if (onTarget === 'closest' && s.noMatchAction === 'say_not_available') return finish([], 'no_match');

  // A use word nearly every product has ("flooring") ranks nothing: treat it as a browse.
  const flatText = hasText && relevant.length > 3 && relevant[0].score - relevant[relevant.length - 1].score <= 3;
  const browsing = flatText || (!hasText && named.length === 0 && coded.length === 0);
  const sameLift = relevant.length > 0 && relevant[0].score - relevant[relevant.length - 1].score <= 3;
  if (!price) {
    if (browsing && s.browseOrder === 'cheapest') return finish(cheapestFirst(relevant), onTarget);
    if (browsing && s.browseOrder === 'premium') {
      return finish([...relevant].sort((a, b) => byPriceAsc(b, a)), onTarget);
    }
    if (browsing && sameLift) return finish(balanceAcrossPrices(relevant), onTarget);
    return finish(relevant, onTarget);
  }

  // "Cheapest" alone: cheapest of what was asked. It never widens the search.
  if (price.cheapest && price.maxPrice === undefined && price.minPrice === undefined) {
    const cheapest = cheapestFirst(relevant);
    return finish(cheapest.length ? cheapest : relevant, onTarget);
  }

  // A budget on a named stone is about that stone, not about whatever else is white.
  const budgetPool = named.length > 0 ? relevant.filter((c) => namedIds.has(c.id)) : relevant;
  const fits = budgetPool.filter((c) => withinBudget(c, price));
  const budgetSort = (a: ScoredCandidate, b: ScoredCandidate) => {
    if (price.cheapest) return byPriceAsc(a, b);
    if (hasText && Math.abs(a.score - b.score) > 1) return b.score - a.score;
    // Nearest the top of the budget first: ₹100–150 sees ₹150 stones before ₹60 ones.
    return byPriceAsc(b, a);
  };
  if (fits.length > 0) {
    return finish(
      [...fits].sort(budgetSort).map((c) => ({ ...c, why: [...c.why, 'in_budget' as const] })),
      onTarget,
    );
  }

  const namedSomething = wantedCats.size > 0 || named.length > 0 || coded.length > 0;
  const priced = budgetPool.filter((c) => productPrice(c) !== null);
  const nearest = priced.length ? Math.min(...priced.map((c) => productPrice(c)!)) : undefined;

  if (namedSomething && s.budgetFallback === 'cheaper_category' && wantedCats.size > 0) {
    const others = live
      .filter((c) => !inCategory(c) && inColor(c) && withinBudget(c, price))
      .map<ScoredCandidate>((c) => ({ ...c, keyword: 0, meaning: 0, score: 0, why: ['other_category', 'in_budget'] }));
    if (others.length > 0) return finish(others.sort(budgetSort), 'budget_other_category', nearest);
  }
  if (s.budgetFallback === 'none') return finish([], 'budget_none', nearest);

  const target = price.maxPrice ?? price.minPrice ?? 0;
  const closest = [...priced]
    .sort((a, b) => Math.abs(productPrice(a)! - target) - Math.abs(productPrice(b)! - target))
    .map((c) => ({
      ...c,
      overBudget: true,
      why: [...c.why, 'over_budget' as const],
    }));
  return finish(closest, closest.length ? 'budget_nearest' : 'budget_none', nearest);
}

function cheapestFirst(items: ScoredCandidate[]): ScoredCandidate[] {
  const priced = items.filter((c) => productPrice(c) !== null);
  return [...priced]
    .sort(byPriceAsc)
    .map((c) => ({ ...c, why: [...c.why, 'cheapest' as const] }));
}

/** The instruction the sales AI gets with the result, so its sentence matches what was found. */
export function describeOutcome(input: {
  outcome: DiscoveryOutcome;
  intent: SearchIntent;
  count: number;
  nearestPrice?: number;
  unit?: string | null;
  noMatchAction: ProductDiscoverySettings['noMatchAction'];
}): string {
  const { outcome, intent, count, nearestPrice } = input;
  const asked = [intent.colors.join('/'), intent.categories.join(' / ')].filter(Boolean).join(' ');
  const unit = input.unit ? `/${input.unit}` : '';
  switch (outcome) {
    case 'exact_name':
      return `EXACT match — we HAVE "${intent.varietyName}" (${count} shown). Confirm it is available and present it; do not call it an alternative.`;
    case 'exact_code':
      return `EXACT match — this is the block / lot the customer asked for (${count} shown). Present it.`;
    case 'choice_met':
      return `We HAVE ${asked || 'this'} (${count} shown, best first). Every product here is what the customer asked for. Never say it is unavailable and never call these alternatives.`;
    case 'relevant':
      return `These ${count} products fit the request, best first. Present them as options for it.`;
    case 'closest':
      return `We do NOT have "${intent.textWords.join(' ')}" by that name. These ${count} are only the closest in look or use: say so in one line, then offer them. Never present them as that product.`;
    case 'choice_relaxed':
      return `We have ${intent.categories.join(' / ') || 'this material'} but nothing in ${intent.colors.join('/')}. Say that in one line, then show these as the closest options from the same material.`;
    case 'budget_nearest':
      return `Nothing in ${asked || 'this choice'} fits the budget. Do NOT switch to another material. These are the nearest prices in what the customer asked for (lowest is ${nearestPrice}${unit}): state the gap in one line using these real prices and ask if that works.`;
    case 'budget_other_category':
      return `Nothing in ${asked || 'this choice'} fits the budget (lowest there is ${nearestPrice}${unit}). These are from another material within the budget: say clearly they are a different material and why you are showing them.`;
    case 'budget_none':
      return `Nothing in ${asked || 'this choice'} fits the budget${nearestPrice ? ` (lowest there is ${nearestPrice}${unit})` : ''}. Say so honestly and ask what budget works. Do not offer another material unless the customer asks.`;
    default:
      return input.noMatchAction === 'say_not_available'
        ? 'This is not in the catalog. Say so honestly in one line and ask one short question. Do not invent products or attach unrelated photos.'
        : 'No close match in the catalog. Do not invent products or attach unrelated photos. Say you will confirm with the team, or ask one short question about the exact product.';
  }
}
