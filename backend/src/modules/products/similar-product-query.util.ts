export type AiProductMatchMode = 'exact' | 'similar' | 'pitch' | 'empty';

const MAX_CATALOG_WORDS = 3;
const MAX_CANDIDATES = 12;

function normalizeSpaces(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function wordCount(value: string): number {
  return value.split(/\s+/).filter(Boolean).length;
}

/** True when the string looks like a chat sentence, not a catalog term (any language). */
export function isChattyCatalogQuery(raw?: string | null): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = normalizeSpaces(raw);
  if (!trimmed) return false;
  return wordCount(trimmed) > MAX_CATALOG_WORDS || trimmed.length > 48;
}

/**
 * Sliding 2–3 word windows, rightmost first (product names often sit at the end
 * of a request in any language). No stopword lists — language agnostic.
 */
export function slidingCatalogWindows(
  raw: string,
  maxWords = MAX_CATALOG_WORDS,
): string[] {
  const words = normalizeSpaces(raw).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  if (words.length <= maxWords) return [words.join(' ')];

  const out: string[] = [];
  const seen = new Set<string>();
  const add = (parts: string[]) => {
    const s = parts.join(' ');
    const key = s.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(s);
  };

  // Prefer windows anchored at the end, then scan leftward
  for (let n = maxWords; n >= 2; n--) {
    for (let start = words.length - n; start >= 0; start--) {
      add(words.slice(start, start + n));
    }
  }
  // Single last token as last resort (e.g. "Breccia")
  add([words[words.length - 1]]);

  return out;
}

/**
 * Words that name no particular stone: material, colour, use, size and "price / show me" asks.
 * Only decides whether the AI's short query outranks lead memory (buildCatalogQueryCandidates) —
 * it never removes a candidate.
 */
export const GENERIC_QUERY_WORDS = new Set([
  'marble', 'marbles', 'granite', 'granites', 'stone', 'stones', 'tile', 'tiles', 'slab', 'slabs',
  'italian', 'indian', 'imported', 'natural', 'normal',
  'white', 'black', 'grey', 'gray', 'beige', 'brown', 'green', 'blue', 'gold', 'cream', 'red',
  'pink', 'yellow', 'colour', 'color', 'colours', 'colors',
  'flooring', 'floor', 'floors', 'kitchen', 'wall', 'walls', 'cladding', 'countertop', 'counter',
  'top', 'stairs', 'steps', 'staircase', 'bathroom', 'elevation', 'exterior', 'interior',
  'sqft', 'sq', 'ft', 'feet', 'square', 'sqm', 'size',
  'rate', 'rates', 'price', 'prices', 'cost', 'design', 'designs', 'sample', 'samples', 'photo',
  'photos', 'pic', 'pics', 'catalog', 'catalogue', 'best', 'cheap', 'new', 'latest', 'quality',
  'batao', 'dikhao', 'bhejo', 'chahiye', 'kya', 'hai', 'ka', 'ki', 'ke', 'me', 'mein', 'wala',
  'wali', 'sasta', 'achha', 'accha',
]);

/**
 * True when a short query names no stone: every word is generic (above) or a number ("flooring",
 * "granite", "rate batao", "4000 sqft"). The lead's category is not treated as generic: a category
 * can be a stone name ("Alaska").
 */
export function isGenericCatalogQuery(raw: string | null | undefined): boolean {
  const words = normalizeSpaces(String(raw || '').toLowerCase())
    .split(/[\s,./()\-]+/)
    .filter(Boolean);
  if (words.length === 0) return true;
  return words.every((w) => GENERIC_QUERY_WORDS.has(w) || /^\d+$/.test(w));
}

/**
 * The names the AI itself asked for THIS turn — its short query, or the windows of a chatty one.
 * Never memory hints or the category: those say what the lead wanted before, not what this search
 * is for (aiLookup uses this to decide whether a text hit beats the customer's photo).
 */
export function askedNameQueries(raw: string | null | undefined): string[] {
  const q = typeof raw === 'string' ? normalizeSpaces(raw) : '';
  if (!q) return [];
  return isChattyCatalogQuery(q) ? slidingCatalogWindows(q) : [q];
}

/**
 * Ordered Meilisearch query candidates — no language-specific stopwords.
 *
 * Priority:
 * 1) Short LLM query as-is (≤3 words) — the name the customer asked for THIS turn
 * 2) Structured memory hints (materialName / property already extracted)
 * 3) Sliding windows from chatty LLM query (rightmost first)
 * 4) category / color filters as text fallbacks
 *
 * The short query goes before memory hints: aiLookup stops at the first candidate that returns
 * anything, and the hybrid search almost always returns something. With hints first, a lead whose
 * memory said "Flooring" or "Alaska granite" got that searched instead of the "Absolute Black" or
 * "Makrana" the customer just asked for (prod logs 2026-11-04).
 * A generic short query ("flooring", "granite", "rate batao") names no stone, so it keeps its old
 * place after the memory hints — else a lead whose memory holds "Absolute Black" gets generic hits.
 */
export function buildCatalogQueryCandidates(opts: {
  query?: string | null;
  categoryName?: string | null;
  color?: string | null;
  memoryHints?: Array<string | null | undefined>;
}): string[] {
  const out: string[] = [];
  const seen = new Set<string>();

  const add = (value?: string | null) => {
    if (typeof value !== 'string') return;
    const trimmed = normalizeSpaces(value);
    if (!trimmed || trimmed.length < 2) return;
    // Never use a full chat sentence as a single candidate
    if (isChattyCatalogQuery(trimmed)) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  const q = typeof opts.query === 'string' ? normalizeSpaces(opts.query) : '';
  const shortQuery = !!q && !isChattyCatalogQuery(q);
  const namesStone = shortQuery && !isGenericCatalogQuery(q);
  if (namesStone) add(q);

  for (const hint of opts.memoryHints || []) {
    add(hint);
    // Also allow 2–3 word prefix of a long memory value
    if (typeof hint === 'string' && isChattyCatalogQuery(hint)) {
      for (const w of slidingCatalogWindows(hint).slice(0, 3)) add(w);
    }
  }

  if (shortQuery && !namesStone) add(q);

  if (q && !shortQuery) {
    for (const w of slidingCatalogWindows(q)) add(w);
  }

  add(opts.categoryName);
  add(opts.color);

  return out.slice(0, MAX_CANDIDATES);
}

/**
 * @deprecated Prefer buildCatalogQueryCandidates — kept for callers that only
 * need a single primary string. Returns first candidate or ''.
 */
export function sanitizeCatalogSearchQuery(
  raw?: string | null,
  _maxWords = MAX_CATALOG_WORDS,
): string {
  const candidates = buildCatalogQueryCandidates({ query: raw });
  return candidates[0] || '';
}

/**
 * Extra catalog search strings when the primary AI query returns 0.
 */
export function buildCatalogFallbackQueries(opts: {
  query?: string | null;
  categoryName?: string | null;
  color?: string | null;
  memoryHints?: Array<string | null | undefined>;
}): string[] {
  return buildCatalogQueryCandidates(opts);
}
