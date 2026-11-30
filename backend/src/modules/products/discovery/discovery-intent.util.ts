/**
 * Step 1 of the product search: read what the customer asked for and separate it into hard facts
 * (the material, the colour, the exact product name, the budget) and free words ("flooring").
 * Pure functions — the catalog's own categories and names are the vocabulary, so it works for any
 * business, not only stone.
 */
import { keywordSynonym } from '../product-search-filter.util.js';
import { normalizeName, varietyKey, varietyName } from '../product-share.util.js';
import type { PriceFilter } from '../product-search-filter.util.js';
import type { ColorPolicy, DiscoverySynonym } from './product-discovery-settings.util.js';

export type LexiconCategory = { name: string; aliases: string[] };
export type LexiconVariety = { key: string; name: string };
export type CatalogLexicon = {
  categories: LexiconCategory[];
  varieties: LexiconVariety[];
  /** Colours written on the catalog (lowercase). */
  colors: string[];
  /** Same product under different spellings → one shared key. */
  clusterOf: (key: string) => string;
};

export type SearchInput = {
  query?: string;
  category?: string;
  color?: string;
  price?: PriceFilter | null;
  exclude?: string[];
  memoryHints?: string[];
};

export type SearchIntent = {
  /** Customer's words after synonyms. */
  normalizedQuery: string;
  /** Categories the customer named (empty = any). */
  categories: string[];
  /** Colours the customer named (empty = any). */
  colors: string[];
  /** Exact product names the customer named (every spelling of them). */
  varietyKeys: string[];
  varietyName: string | null;
  /** The name is made of category and colour words ("Alaska White"): similar products may follow it. */
  varietyIsGeneric: boolean;
  /** Block / lot style terms ("3/1371", "682"). */
  codeTerms: string[];
  /** "490 wala": the product at this price. */
  priceEquals: number | null;
  /** Words left to search by keyword and meaning ("flooring"). */
  textWords: string[];
  /** Categories and colours known from the lead, used only as a lift. */
  memoryCategories: string[];
  memoryColors: string[];
  memoryWords: string[];
};

/** Words that say nothing about which product: requests, filler, quality words and units. */
const FILLER_WORDS = new Set([
  'need', 'needed', 'want', 'wanted', 'required', 'require', 'looking', 'please', 'pls', 'plz', 'pl',
  'send', 'share', 'show', 'give', 'option', 'options', 'stock', 'available', 'availability',
  'product', 'products', 'item', 'items', 'details', 'detail', 'for', 'the', 'and', 'with', 'any',
  'some', 'of', 'in', 'a', 'an', 'to', 'me', 'my', 'is', 'are', 'do', 'you', 'have', 'we', 'can',
  'see', 'or', 'from', 'home', 'rate', 'rates', 'ret', 'price', 'prices', 'pricing', 'cost', 'photo',
  'photos', 'pic', 'pics', 'picture', 'pictures', 'image', 'images', 'catalog', 'catalogue', 'design',
  'designs', 'sample', 'samples', 'best', 'good', 'new', 'latest', 'all', 'lot', 'block', 'material',
  'stone', 'stones', 'slab', 'slabs', 'colour', 'color', 'colours', 'colors', 'shade', 'shades',
  'batao', 'bataye', 'bataiye', 'dikhao', 'dikhaye', 'dikhaiye', 'bhejo', 'bhejiye', 'chahiye',
  'chaiye', 'kya', 'hai', 'hain', 'hoga', 'pass', 'apne', 'appke', 'aapke', 'bhaiya', 'bhi', 'kitne',
  'rupe', 'ka', 'ki', 'ke', 'ko', 'mein', 'wala', 'wali', 'wale', 'vala', 'vali', 'aur', 'koi', 'kuch',
  'sir', 'ji', 'bhai', 'sqft', 'sq', 'ft', 'feet', 'sqfeet', 'square', 'sqm', 'size', 'mm', 'cm',
  'under', 'below', 'upto', 'above', 'around', 'budget', 'range', 'rs', 'rupees', 'tak', 'se', 'kam',
  'cheap', 'cheaper', 'cheapest', 'lowest', 'sasta', 'sasti', 'saste',
  'pure', 'plain', 'light', 'dark', 'premium', 'natural', 'imported', 'quality', 'polish', 'polished',
  'thickness', 'thick', 'finish', 'finishing', 'mirror', 'wholesale', 'retail', 'fitting', 'iska', 'yeh', 'ye',
]);

/** Not colours, even when a catalog files them under colour. */
const NOT_COLORS = new Set(['exotic', 'multi', 'multicolor', 'multicolour', 'mixed', 'assorted', 'other', 'na', 'none']);

const BASIC_COLORS = [
  'white', 'black', 'grey', 'beige', 'brown', 'green', 'blue', 'gold', 'cream', 'red', 'pink',
  'yellow', 'orange', 'purple',
];

const stem = (w: string): string => (w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w);

function editRatio(a: string, b: string): number {
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return 1 - dp[b.length] / max;
}

/**
 * Word pairs repeat across a catalog (the same name words in every lot), so similarity is
 * remembered: a free-word search on 5,000 items went from seconds to milliseconds. Bounded.
 */
const SIMILARITY_CACHE = new Map<string, number>();
const SIMILARITY_CACHE_MAX = 500_000;

/** How alike two words are, 0–1. A prefix counts only when it is most of the longer word. */
export function wordSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  const key = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
  const hit = SIMILARITY_CACHE.get(key);
  if (hit !== undefined) return hit;
  const value = computeWordSimilarity(a, b);
  if (SIMILARITY_CACHE.size >= SIMILARITY_CACHE_MAX) SIMILARITY_CACHE.clear();
  SIMILARITY_CACHE.set(key, value);
  return value;
}

function computeWordSimilarity(a: string, b: string): number {
  const short = Math.min(a.length, b.length);
  const long = Math.max(a.length, b.length);
  if (short >= 4 && short / long >= 0.6 && (b.startsWith(a) || a.startsWith(b))) return 0.85;
  if (long < 5) return 0;
  const s = editRatio(a, b);
  return s >= 0.75 ? s : 0;
}

/** Spelling-neutral form for romanised names: cheema / chima, marquina / markina, gray / grey. */
export function soundKey(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/qu/g, 'k')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/c(?!h)/g, 'k')
    .replace(/sh/g, 's')
    .replace(/gh/g, 'g')
    .replace(/ee|ea|y/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/aa/g, 'a')
    .replace(/v/g, 'w')
    .replace(/(.)\1+/g, '$1');
}

function nameWordsAlike(a: string, b: string): boolean {
  if (a === b) return true;
  const sa = soundKey(a);
  const sb = soundKey(b);
  if (sa === sb) return true;
  if (Math.max(sa.length, sb.length) < 5) return false;
  return editRatio(sa, sb) >= 0.72;
}

export function tokenize(text: string | null | undefined): string[] {
  return (text || '')
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}/-]+/u)
    .map((w) => w.replace(/^[-/]+|[-/]+$/g, ''))
    .filter(Boolean);
}

/** The customer's words with org synonyms (phrases too) and built-in language words replaced. */
export function applySynonyms(text: string, synonyms: DiscoverySynonym[]): string {
  let out = ` ${tokenize(text).join(' ')} `;
  // Longest phrase first, so "kala patthar" wins over "kala".
  for (const s of [...synonyms].sort((a, b) => b.term.length - a.term.length)) {
    const term = tokenize(s.term).join(' ');
    if (term) out = out.split(` ${term} `).join(` ${tokenize(s.means).join(' ')} `);
  }
  return tokenize(out)
    .map((w) => keywordSynonym(w) ?? w)
    .join(' ');
}

function categoryTokens(c: LexiconCategory): string[] {
  return [...new Set(tokenize(c.name).map(stem))];
}

/**
 * The search vocabulary of one catalog: categories, stone names grouped across spellings, colours.
 * Names group only when every word matches and any colour words are identical, so "Fandi Blue" and
 * "Fendi Blue" are one stone but "P White" and "K White", or "Azul White" and "Azul Grey", are not.
 */
export function buildLexicon(
  rows: Array<{ name: string; color?: string | null; tags?: string[] }>,
  categories: LexiconCategory[],
): CatalogLexicon {
  const varieties = new Map<string, string>();
  const colors = new Set<string>();
  const seenText: string[] = [];
  for (const r of rows) {
    const key = varietyKey(r.name);
    if (key && !varieties.has(key)) varieties.set(key, varietyName(r.name));
    const field = r.color?.trim().toLowerCase();
    if (field && !NOT_COLORS.has(field)) colors.add(field);
    seenText.push(r.name.toLowerCase(), (r.tags?.[0] || '').toLowerCase());
  }
  const haystack = seenText.join(' ');
  for (const c of BASIC_COLORS) if (haystack.includes(c)) colors.add(c);

  const materials = new Set(categories.flatMap(categoryTokens));
  const wordsOf = (name: string) => {
    const words = tokenize(name).map((w) => keywordSynonym(w) ?? w);
    const core = words.filter((w) => !materials.has(stem(w)));
    return core.length ? core : words;
  };
  const list = [...varieties.entries()].map(([key, name]) => ({ key, words: wordsOf(name) }));
  const parent = new Map(list.map((v) => [v.key, v.key]));
  const find = (k: string): string => {
    let cur = k;
    while (parent.get(cur) !== cur) cur = parent.get(cur)!;
    return cur;
  };
  const same = (a: string[], b: string[]) =>
    a.length === b.length &&
    a.every((w, i) => (colors.has(w) || colors.has(b[i]) ? w === b[i] : nameWordsAlike(w, b[i])));
  const buckets = new Map<string, typeof list>();
  for (const v of list) {
    const bucket = `${v.words.length}:${soundKey(v.words[0] || '').slice(0, 1)}`;
    buckets.set(bucket, [...(buckets.get(bucket) || []), v]);
  }
  for (const group of buckets.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        if (same(group[i].words, group[j].words)) parent.set(find(group[j].key), find(group[i].key));
      }
    }
  }
  const clusterOf = (key: string) => (parent.has(key) ? find(key) : key);

  return {
    categories,
    varieties: [...varieties.entries()].map(([key, name]) => ({ key, name })),
    colors: [...colors],
    clusterOf,
  };
}

/**
 * Which categories a set of words names, and the words used up doing so.
 * - an alias → that category
 * - a word only one category has ("italian", "alaska") → that category
 * - a word several share ("marble") → all of them, only when nothing more specific was named
 */
export function matchCategories(
  words: string[],
  categories: LexiconCategory[],
): { names: string[]; used: Set<string> } {
  const stems = new Set(words.map(stem));
  const joined = ` ${words.join(' ')} `;
  const tokensOf = categories.map(categoryTokens);
  const frequency = new Map<string, number>();
  for (const tokens of tokensOf) {
    for (const t of tokens) frequency.set(t, (frequency.get(t) || 0) + 1);
  }

  const used = new Set<string>();
  const strong: string[] = [];
  const shared: string[] = [];
  categories.forEach((c, i) => {
    const tokens = tokensOf[i];
    const alias = c.aliases.find((a) => {
      const t = tokenize(a).join(' ');
      return t && joined.includes(` ${t} `);
    });
    const distinctive = tokens.filter((t) => frequency.get(t) === 1 && stems.has(t));
    if (alias || distinctive.length > 0) {
      strong.push(c.name);
      for (const t of tokens) if (stems.has(t)) used.add(t);
      if (alias) for (const t of tokenize(alias)) used.add(stem(t));
    } else if (tokens.some((t) => stems.has(t))) {
      shared.push(c.name);
    }
  });
  if (strong.length > 0) return { names: strong, used };
  categories.forEach((c, i) => {
    if (shared.includes(c.name)) {
      for (const t of tokensOf[i]) if (stems.has(t)) used.add(t);
    }
  });
  return { names: shared, used };
}

function matchColors(words: string[], colors: string[]): string[] {
  const known = new Set(colors);
  return [...new Set(words.filter((w) => known.has(w)))];
}

type VarietyMatch = {
  keys: string[];
  name: string | null;
  isGeneric: boolean;
  usedIndexes: Set<number>;
};

/**
 * Every product name in the words, longest run first. A partial match ("galaxy" for Black Galaxy)
 * counts only when nothing else asked contradicts it: "golden galaxy" and "armani brown" are other
 * stones, and must not come back as an exact match.
 */
function matchVarieties(
  words: string[],
  lexicon: CatalogLexicon,
  genericWords: Set<string>,
  colorSet: Set<string>,
): VarietyMatch {
  const varieties = lexicon.varieties.map((v) => ({
    ...v,
    words: tokenize(v.name).map((w) => keywordSynonym(w) ?? w),
  }));
  const isGeneric = (w: string) => genericWords.has(stem(w)) || FILLER_WORDS.has(w) || /\d/.test(w);
  const used = new Set<number>();
  const keys = new Set<string>();
  let firstName: string | null = null;
  let allGeneric = true;

  for (let size = Math.min(words.length, 4); size >= 1; size--) {
    for (let start = 0; start + size <= words.length; start++) {
      const indexes = Array.from({ length: size }, (_, i) => start + i);
      if (indexes.some((i) => used.has(i))) continue;
      const window = indexes.map((i) => words[i]);
      if (FILLER_WORDS.has(window[0]) || FILLER_WORDS.has(window[size - 1])) continue;
      const key = normalizeName(window.join(''));
      const generic = window.every(isGeneric);

      let hits = varieties.filter((v) => v.key === key);
      if (hits.length === 0 && !generic && key.length >= 4) {
        hits = varieties.filter(
          (v) =>
            (v.words.length === size && v.words.every((w, i) => nameWordsAlike(w, window[i]))) ||
            (key.length >= 6 && editRatio(soundKey(key), soundKey(v.key)) >= 0.78),
        );
      }
      if (hits.length === 0 && !generic) {
        const rest = words.filter((w, i) => !indexes.includes(i) && !used.has(i));
        const restColors = rest.filter((w) => colorSet.has(w));
        const partial = varieties.filter(
          (v) =>
            v.words.length > size &&
            window.every((w) => (colorSet.has(w) ? v.words.includes(w) : isGeneric(w) || v.words.some((x) => nameWordsAlike(w, x)))) &&
            restColors.every((c) => v.words.includes(c)),
        );
        // A word inside many names is a family; a contradicting colour above already dropped others.
        if (partial.length > 0 && partial.length <= 8) hits = partial;
      }
      if (hits.length === 0) continue;
      for (const v of hits) keys.add(v.key);
      firstName = firstName ?? hits[0].name;
      allGeneric = allGeneric && generic;
      for (const i of indexes) used.add(i);
    }
  }
  const expanded = new Set<string>();
  const clusters = new Set([...keys].map(lexicon.clusterOf));
  for (const v of lexicon.varieties) {
    if (clusters.has(lexicon.clusterOf(v.key))) expanded.add(v.key);
  }
  return {
    keys: [...expanded],
    name: firstName,
    isGeneric: keys.size > 0 && allGeneric,
    usedIndexes: used,
  };
}

const UNIT_SUFFIX = /(mm|cm|ft|sqft|sqm|inch|in|x|k|lakh)$/i;

function codeTermsOf(words: string[]): string[] {
  const out = new Set<string>();
  words.forEach((w, i) => {
    if (!/\d/.test(w)) return;
    const afterLabel = i > 0 && ['block', 'lot'].includes(words[i - 1]);
    const slashed = w.includes('/');
    const mixed = /[a-z]/i.test(w) && !UNIT_SUFFIX.test(w) && w.length >= 3;
    if (afterLabel || slashed || mixed) out.add(w);
  });
  return [...out];
}

export function understandQuery(
  input: SearchInput,
  lexicon: CatalogLexicon,
  opts: { synonyms: DiscoverySynonym[]; colorPolicy: ColorPolicy; genericWords: Set<string> },
): SearchIntent {
  const normalizedQuery = applySynonyms(input.query || '', opts.synonyms);
  const words = tokenize(normalizedQuery);
  const askedColor = applySynonyms(input.color || '', opts.synonyms);
  const askedCategory = applySynonyms(input.category || '', opts.synonyms);

  const generic = new Set(opts.genericWords);
  for (const c of lexicon.categories) for (const t of categoryTokens(c)) generic.add(t);
  for (const c of lexicon.colors) generic.add(c);
  const colorSet = new Set(lexicon.colors);

  const variety = matchVarieties(words, lexicon, generic, colorSet);
  const usedByName = (w: string) => words.some((x, i) => x === w && variety.usedIndexes.has(i));
  const exclusiveName = variety.keys.length > 0 && !variety.isGeneric;

  const fromArg = askedCategory ? matchCategories(tokenize(askedCategory), lexicon.categories) : null;
  const fromQuery = matchCategories(words, lexicon.categories);
  const categories = fromArg?.names.length ? fromArg.names : exclusiveName ? [] : fromQuery.names;

  const colors =
    opts.colorPolicy === 'ignore' || exclusiveName
      ? []
      : [...new Set([...tokenize(askedColor), ...matchColors(words, lexicon.colors)])];

  const codeTerms = codeTermsOf(words);
  const priceMatch = /(\d{2,5})\s*(?:\/\s*\S+\s*)?(?:wala|wali|wale|vala|vali|वाला|वाली)/iu.exec(input.query || '');
  const textWords = words.filter((w) => {
    const s = stem(w);
    if (usedByName(w) || fromQuery.used.has(s) || FILLER_WORDS.has(w)) return false;
    if (colorSet.has(w) || /\d/.test(w) || w.length < 3) return false;
    return !codeTerms.includes(w);
  });

  const memory = (input.memoryHints || []).join(' ');
  const memoryNorm = tokenize(applySynonyms(memory, opts.synonyms));
  const memoryCat = matchCategories(memoryNorm, lexicon.categories);
  const memoryColors = matchColors(memoryNorm, lexicon.colors);

  return {
    normalizedQuery,
    categories,
    colors,
    varietyKeys: variety.keys,
    varietyName: variety.name,
    varietyIsGeneric: variety.isGeneric,
    codeTerms,
    priceEquals: priceMatch ? Number(priceMatch[1]) : null,
    textWords: [...new Set(textWords)],
    memoryCategories: memoryCat.names,
    memoryColors,
    memoryWords: [...new Set(memoryNorm.filter((w) => !FILLER_WORDS.has(w) && w.length >= 3))],
  };
}
