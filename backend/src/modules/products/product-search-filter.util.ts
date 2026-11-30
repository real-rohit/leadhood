/**
 * Price, rejected-name and name-match rules for the AI's product search (aiLookup). Pure functions —
 * no DB — so behaviour is unit-tested.
 */
import { normalizeName, varietyMatchesQuery, varietyKey } from './product-share.util.js';

/** Budget asks ("under 150", "usse kam range", "sabse sasta") from the search_products tool. */
export type PriceFilter = {
  minPrice?: number;
  maxPrice?: number;
  /** Cheapest first instead of "closest to the budget" first. */
  cheapest?: boolean;
  /**
   * The unit the budget is in (set by aiLookup to the catalog's main unit, never from the tool):
   * "under 150" per sqft must not list a ₹120 per-piece or per-slab item.
   */
  unit?: string;
};

const toPrice = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v.replace(/[^0-9.]/g, '')) : Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Tool args → a filter, or null when the ask has no price part. Swapped bounds are fixed. */
export function normalizePriceFilter(args: {
  minPrice?: unknown;
  maxPrice?: unknown;
  cheapest?: unknown;
}): PriceFilter | null {
  let minPrice = toPrice(args?.minPrice);
  let maxPrice = toPrice(args?.maxPrice);
  const cheapest = args?.cheapest === true;
  if (minPrice !== undefined && maxPrice !== undefined && minPrice > maxPrice) {
    [minPrice, maxPrice] = [maxPrice, minPrice];
  }
  if (minPrice === undefined && maxPrice === undefined && !cheapest) return null;
  return {
    ...(minPrice !== undefined ? { minPrice } : {}),
    ...(maxPrice !== undefined ? { maxPrice } : {}),
    ...(cheapest ? { cheapest } : {}),
  };
}

export function productPrice(p: { basePrice?: unknown }): number | null {
  const n = Number(p?.basePrice);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const unitKey = (u: unknown): string => String(u ?? '').trim().toLowerCase();

/**
 * Keeps products whose price is inside the filter and, when the filter has a unit, priced in that
 * unit. "Price on Request" (no price) never fits a budget ask. Order: cheapest first when asked, otherwise the caller's (relevance) order.
 */
export function applyPriceFilter<T extends { basePrice?: unknown; unit?: unknown }>(
  items: T[],
  filter: PriceFilter | null | undefined,
): T[] {
  if (!filter) return items;
  const unit = unitKey(filter.unit);
  const kept = items.filter((p) => {
    const price = productPrice(p);
    if (price === null) return false;
    // Another unit's price is not comparable with the budget (a product with no unit is kept).
    if (unit && unitKey(p.unit) && unitKey(p.unit) !== unit) return false;
    if (filter.minPrice !== undefined && price < filter.minPrice) return false;
    if (filter.maxPrice !== undefined && price > filter.maxPrice) return false;
    return true;
  });
  if (!filter.cheapest) return kept;
  return [...kept].sort((a, b) => (productPrice(a) ?? 0) - (productPrice(b) ?? 0));
}

/** Drops products of a variety the customer turned down ("Alaska White nahi chahiye"). */
export function excludeRejectedProducts<T extends { name?: string | null }>(
  items: T[],
  rejected: string[] | null | undefined,
): T[] {
  const names = (rejected || []).map((r) => String(r || '').trim()).filter((r) => r.length >= 3);
  if (names.length === 0) return items;
  return items.filter((p) => {
    const name = String(p?.name || '');
    return !names.some(
      (r) => varietyMatchesQuery(name, r) || varietyKey(name) === normalizeName(r),
    );
  });
}

/** Cleans the tool's exclude list: strings only, at most 10. */
export function normalizeExcludeList(v: unknown): string[] {
  if (!Array.isArray(v)) return typeof v === 'string' && v.trim() ? [v.trim()] : [];
  return v
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim())
    .slice(0, 10);
}

/** True when a text result IS a product the customer named (typo-tolerant variety match). */
export function hasExactNameMatch(
  items: Array<{ name?: string | null }>,
  queries: string[],
): boolean {
  const names = queries.filter((q) => q && q.trim());
  if (names.length === 0) return false;
  return items.some((p) => names.some((q) => varietyMatchesQuery(String(p?.name || ''), q)));
}

/**
 * Hindi / Hinglish words customers use for colours and materials, mapped to the English words the
 * catalog is written in. Only the keyword side uses these (the embedding gets the customer's own
 * words): "kala granite" used to rank K RED GRANITE first because only "granite" matched.
 */
const KEYWORD_SYNONYMS: Record<string, string> = {
  kala: 'black', kaala: 'black', kali: 'black', काला: 'black', काली: 'black',
  safed: 'white', safaid: 'white', sufaid: 'white', सफेद: 'white', सफ़ेद: 'white',
  lal: 'red', laal: 'red', लाल: 'red',
  hara: 'green', hari: 'green', हरा: 'green', हरी: 'green',
  peela: 'yellow', pila: 'yellow', पीला: 'yellow',
  bhura: 'brown', भूरा: 'brown',
  gulabi: 'pink', गुलाबी: 'pink',
  neela: 'blue', नीला: 'blue',
  sunehra: 'gold', sunehri: 'gold', सुनहरा: 'gold',
  sleti: 'grey', सलेटी: 'grey', स्लेटी: 'grey',
  sangmarmar: 'marble', संगमरमर: 'marble', मार्बल: 'marble', marbal: 'marble', marbel: 'marble',
  ग्रेनाइट: 'granite', grenite: 'granite', granait: 'granite',
  tails: 'tiles', tile: 'tiles', tyles: 'tiles', टाइल: 'tiles', टाइल्स: 'tiles',
  gray: 'grey', golden: 'gold',
  kadappa: 'kadapa', cuddapah: 'kadapa', kadpa: 'kadapa',
};

/** The English catalog word for a Hindi / Hinglish colour or material word, if it is one. */
export function keywordSynonym(word: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(KEYWORD_SYNONYMS, word) ? KEYWORD_SYNONYMS[word] : undefined;
}

/** The query plus the English word for each Hindi/Hinglish colour/material word in it. */
export function expandKeywordQuery(query: string): string {
  const q = (query || '').trim();
  if (!q) return q;
  const extra = new Set<string>();
  for (const w of q.toLowerCase().split(/[\s,./]+/)) {
    const en = KEYWORD_SYNONYMS[w];
    if (en && !q.toLowerCase().includes(en)) extra.add(en);
  }
  return extra.size ? `${q} ${[...extra].join(' ')}` : q;
}

/**
 * Search hits, then the price list, without repeats. With a preferred category (the ad's, say) the
 * result alternates that category with the others — search order kept inside each — so a budget
 * reply offers more than one kind of stone.
 */
export function mergeDistinctProducts<T extends { id?: unknown; categoryName?: string | null }>(
  hits: T[],
  listing: T[],
  preferredCategory?: string | null,
): T[] {
  const seen = new Set<string>();
  const all = [...hits, ...listing].filter((p) => {
    const id = String(p.id);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const cat = (preferredCategory || '').trim().toLowerCase();
  if (!cat) return all;
  const isCat = (p: T) => (p.categoryName || '').trim().toLowerCase() === cat;
  const inCat = all.filter(isCat);
  const other = all.filter((p) => !isCat(p));
  const mixed: T[] = [];
  for (let i = 0; i < Math.max(inCat.length, other.length); i++) {
    if (inCat[i]) mixed.push(inCat[i]);
    if (other[i]) mixed.push(other[i]);
  }
  return mixed;
}
