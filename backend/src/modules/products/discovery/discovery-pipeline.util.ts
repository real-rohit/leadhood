/**
 * The search pipeline without any I/O: the live search and the replay of labelled searches both
 * run these, so a replay shows exactly what the live search would do with other settings.
 */
import { varietyKey } from '../product-share.util.js';
import type { PriceFilter } from '../product-search-filter.util.js';
import { GENERIC_QUERY_WORDS } from '../similar-product-query.util.js';
import {
  applyFieldFilters,
  applyPinRules,
  applyStockAndPrice,
  readFieldFilters,
  rulesForQuery,
  type FieldFilter,
} from './discovery-controls.util.js';
import {
  understandQuery,
  type CatalogLexicon,
  type SearchIntent,
} from './discovery-intent.util.js';
import {
  limitLotsPerVariety,
  rankCandidates,
  type DiscoveryCandidate,
  type RankResult,
  type ScoredCandidate,
} from './discovery-rank.util.js';
import {
  PHOTO_MAX_DISTANCE,
  settingsForCategories,
  type ProductDiscoverySettings,
} from './product-discovery-settings.util.js';

export const LOTS_PER_VARIETY_IN_POOL = 2;

export type TextSearchInput = {
  query: string;
  category: string;
  color: string;
  memoryHints: string[];
  preferredProductIds: string[];
  price: PriceFilter | null;
  exclude: string[];
  hasImages: boolean;
};

export type TextSearchResult = {
  intent: SearchIntent;
  ranked: RankResult;
  /** Pool after merchant controls and the lots-per-variety limit, best first. */
  pool: ScoredCandidate[];
  askedNothing: boolean;
  namedText: boolean;
  /** Settings in force (per-category overrides applied). */
  settings: ProductDiscoverySettings;
  fieldFilters: FieldFilter[];
  pinned: string[];
  /** Words the catalog did not know, for the spelling help (empty when not needed). */
  spellingWords: string[];
  spelledAs: { asked: string; names: string[] } | null;
};

function read(
  input: TextSearchInput,
  query: string,
  lexicon: CatalogLexicon,
  s: ProductDiscoverySettings,
) {
  return understandQuery(
    {
      query,
      category: input.category,
      color: input.color,
      memoryHints: input.memoryHints,
    },
    lexicon,
    {
      synonyms: s.synonyms,
      colorPolicy: s.colorPolicy,
      genericWords: GENERIC_QUERY_WORDS,
    },
  );
}

/**
 * Text path of one search. `spelledNames` = item names the spelling help read for the unknown
 * words (null = not asked yet); with names the search is retried as those names.
 */
export function runTextSearch(input: {
  search: TextSearchInput;
  rows: DiscoveryCandidate[];
  lexicon: CatalogLexicon;
  settings: ProductDiscoverySettings;
  meaningById: Map<string, number>;
  spelledNames?: string[] | null;
  now?: Date;
}): TextSearchResult {
  const { search, rows, lexicon } = input;
  let intent = read(search, search.query, lexicon, input.settings);
  const settings = settingsForCategories(input.settings, intent.categories);

  const askedNothing =
    !intent.categories.length &&
    !intent.colors.length &&
    !intent.varietyKeys.length &&
    !intent.codeTerms.length &&
    !intent.textWords.length;
  // Nothing asked this turn: what we know about the lead is the search. Never dump the catalog.
  if (askedNothing && !search.price && !search.hasImages) {
    intent = {
      ...intent,
      categories: intent.memoryCategories,
      colors: settings.colorPolicy === 'ignore' ? [] : intent.memoryColors,
      textWords: intent.memoryCategories.length ? [] : intent.memoryWords,
    };
  }
  const fieldFilters = readFieldFilters(
    search.query,
    rows,
    settings.searchableFields,
  );
  const nothingToSearch =
    askedNothing &&
    !search.price &&
    !search.hasImages &&
    !fieldFilters.length &&
    !intent.categories.length &&
    !intent.colors.length &&
    !intent.textWords.length;
  const controlled = applyStockAndPrice(rows, settings);
  const filtered = fieldFilters.length
    ? applyFieldFilters(controlled, fieldFilters)
    : controlled;
  // A field value nobody has in this choice ("25mm") must not empty the search: show the rest, unfiltered.
  const base = filtered.length ? filtered : controlled;
  const catalog =
    nothingToSearch && search.preferredProductIds.length
      ? base.filter((r) => search.preferredProductIds.includes(r.id))
      : nothingToSearch
        ? []
        : base;

  const rank = (i: SearchIntent, meaning: Map<string, number>) =>
    rankCandidates({
      catalog,
      intent: i,
      meaningById: meaning,
      price: search.price,
      exclude: search.exclude,
      preferredIds: search.preferredProductIds,
      settings,
      knownColors: lexicon.colors,
      clusterOf: lexicon.clusterOf,
    });
  let ranked = rank(intent, input.meaningById);

  const needsSpelling =
    settings.aiSpellingHelp &&
    ['closest', 'no_match'].includes(ranked.outcome) &&
    intent.textWords.length > 0 &&
    !search.hasImages;
  let spelledAs: TextSearchResult['spelledAs'] = null;
  if (needsSpelling && input.spelledNames?.length) {
    const retry = read(
      search,
      input.spelledNames.join(' and '),
      lexicon,
      settings,
    );
    if (retry.varietyKeys.length > 0) {
      const again = rank(retry, new Map());
      if (again.items.length > 0) {
        spelledAs = {
          asked: intent.textWords.join(' '),
          names: input.spelledNames,
        };
        intent = retry;
        ranked = again;
      }
    }
  }

  const namedText =
    ranked.outcome === 'exact_name' || ranked.outcome === 'exact_code';
  const focusKeys = namedText ? intent.varietyKeys : [];
  const rules = rulesForQuery(search.query, settings.pinRules, input.now);
  const pinnedResult = applyPinRules(
    ranked.items,
    rules,
    new Map(catalog.map((c) => [c.id, c])),
  );
  const pool = limitLotsPerVariety(
    pinnedResult.items,
    LOTS_PER_VARIETY_IN_POOL,
    [
      ...focusKeys,
      ...pinnedResult.pinned.map((id) =>
        varietyKey(catalog.find((c) => c.id === id)?.name),
      ),
    ],
    lexicon.clusterOf,
  );

  return {
    intent,
    ranked: { ...ranked, items: pinnedResult.items },
    pool,
    askedNothing,
    namedText,
    settings,
    fieldFilters,
    pinned: pinnedResult.pinned,
    spellingWords: needsSpelling && !spelledAs ? intent.textWords : [],
    spelledAs,
  };
}

export type PhotoHit = { productId: string; distance: number };
export type PhotoMatch = { id: string; distance: number; visualScore?: number };

/**
 * Vector hits → the products a photo search may show: allowed catalog only, the named category,
 * not hidden, stock / price rules, within the photo strictness distance.
 */
export function photoCandidates(input: {
  hits: PhotoHit[];
  rows: DiscoveryCandidate[];
  categories: string[];
  settings: ProductDiscoverySettings;
}): PhotoMatch[] {
  const s = settingsForCategories(input.settings, input.categories);
  const allowed = new Map(
    applyStockAndPrice(input.rows, s).map((r) => [r.id, r]),
  );
  const wanted = new Set(input.categories.map((c) => c.toLowerCase()));
  const hidden = new Set(s.hiddenCategories.map((c) => c.toLowerCase()));
  const maxDistance = PHOTO_MAX_DISTANCE[s.photoStrictness];
  return input.hits
    .filter((h) => {
      const row = allowed.get(h.productId);
      if (!row || Number(h.distance) >= maxDistance) return false;
      const category = (row.categoryName || '').toLowerCase();
      if (hidden.has(category)) return false;
      return wanted.size === 0 || wanted.has(category);
    })
    .map((h) => ({ id: h.productId, distance: Number(h.distance) }));
}

/** Lots of one item look alike: give the AI different items to choose between. */
export function distinctVarietiesFirst(
  matches: PhotoMatch[],
  count: number,
  nameOf: Map<string, string>,
): PhotoMatch[] {
  const seen = new Set<string>();
  const first: PhotoMatch[] = [];
  const rest: PhotoMatch[] = [];
  for (const m of matches) {
    const key = varietyKey(nameOf.get(m.id)) || m.id;
    if (seen.has(key)) rest.push(m);
    else {
      seen.add(key);
      first.push(m);
    }
  }
  return [...first, ...rest].slice(0, count);
}

/** The AI photo verdict applied: below the minimum score is dropped, best verdict first. */
export function applyAiVerdict(
  top: PhotoMatch[],
  scores: Map<string, number>,
  minScore: number,
): PhotoMatch[] {
  return top
    .map((m) => ({ ...m, visualScore: scores.get(m.id) }))
    .filter((m) => (m.visualScore ?? -1) >= minScore)
    .sort((a, b) => b.visualScore! - a.visualScore! || a.distance - b.distance);
}
