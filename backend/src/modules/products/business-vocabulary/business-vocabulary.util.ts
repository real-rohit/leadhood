/**
 * A business's own product words (fix package F1, owner rule 2026-11-24: nothing about one business is
 * hard-coded in shared code). Built from the org's data only:
 *  - product families = the org's product categories (name + aliases + catalog-knowledge other names
 *    that point at the category);
 *  - kind words ("generic" words such as the trade's material word) = a word that names two or more
 *    categories, or a one-word category name;
 *  - product terms = every family term plus the catalog-knowledge names customers use (stocked or not);
 *  - use words = the uses in the org's catalog-knowledge fit rules;
 *  - units = the units the org's products are priced in.
 * With no data every list is empty and every matcher returns nothing: features degrade to neutral
 * behaviour, never to one trade's behaviour. Pure (no Nest, no db); the loader is business-vocabulary.query.ts.
 */
import { normalizeUnit } from '../../sales/value/value-estimate.util.js';

export interface BusinessVocabularyInput {
  categories?: Array<{ name: string | null | undefined; aliases?: unknown }>;
  /** Catalog-knowledge aliases that point at a category: alias text + the category's name. */
  categoryAliases?: Array<{ alias: string | null | undefined; categoryName: string | null | undefined }>;
  /** Other names customers use: catalog-knowledge entry names and product / variety aliases. */
  otherNames?: Array<string | null | undefined>;
  /** Catalog-knowledge fit-rule uses ("Kitchen counter", "Outdoor flooring, parking"). */
  useCases?: Array<string | null | undefined>;
  /** Units the org's products are priced in ("sqft", "pcs", "kg"). */
  units?: Array<string | null | undefined>;
}

export interface BusinessFamily {
  /** The category name as the org wrote it (also the segment label). */
  name: string;
  /** Normalised phrases that point at this family only. */
  terms: string[];
}

export interface BusinessVocabulary {
  families: BusinessFamily[];
  /** Normalised phrases customers use for products (family terms + other names), longest first. */
  productTerms: string[];
  /** Words that say what kind of thing the business sells but not which one (normalised, singular). */
  kindWords: string[];
  /** Words for what the product is used for (normalised, 4+ letters). */
  useWords: string[];
  /** Units the products are priced in (normalised). */
  units: string[];
  /** True when the org has no categories, names, uses or units yet. */
  empty: boolean;
}

export const EMPTY_BUSINESS_VOCABULARY: BusinessVocabulary = Object.freeze({
  families: [],
  productTerms: [],
  kindWords: [],
  useWords: [],
  units: [],
  empty: true,
}) as BusinessVocabulary;

/** Lower case, letters / digits / combining marks only, single spaces. */
export function normalizeVocabText(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** "sofas" → "sofa", "tiles" → "tile", "boxes" → "box"; short words and "-ss" words are kept. */
export function singularWord(w: string): string {
  if (w.length > 4 && /(ch|sh|x|z)es$/.test(w)) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

const singularPhrase = (p: string) => p.split(' ').map(singularWord).join(' ');

/** Language words that never name a product or a use (English + Hinglish), not trade words. */
const LANGUAGE_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'other', 'type', 'kind', 'only', 'all', 'any', 'new', 'normal',
  'ka', 'ki', 'ke', 'aur', 'ya', 'wala', 'wali', 'wale', 'feature', 'area', 'use', 'top',
]);

function aliasList(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.filter((a): a is string => typeof a === 'string') : [];
}

/** Build the vocabulary from the org's rows. Deterministic for the same input. */
export function buildBusinessVocabulary(input: BusinessVocabularyInput): BusinessVocabulary {
  // Families: one per normalised category name (duplicate category rows merge).
  const fam = new Map<string, { name: string; aliases: Set<string> }>();
  for (const c of input.categories ?? []) {
    const key = normalizeVocabText(c?.name);
    if (!key) continue;
    if (!fam.has(key)) fam.set(key, { name: String(c.name).trim(), aliases: new Set() });
    for (const a of aliasList(c.aliases)) {
      const n = normalizeVocabText(a);
      if (n.length >= 2 && n !== key) fam.get(key)!.aliases.add(singularPhrase(n));
    }
  }
  for (const a of input.categoryAliases ?? []) {
    const f = fam.get(normalizeVocabText(a?.categoryName));
    const n = normalizeVocabText(a?.alias);
    if (f && n.length >= 2) f.aliases.add(singularPhrase(n));
  }

  const isWord = (w: string) => w.length >= 3 && !LANGUAGE_WORDS.has(w) && !/^\d+$/.test(w);
  // How many families use each word of their NAME, and each alias.
  const nameWordFamilies = new Map<string, Set<string>>();
  const aliasFamilies = new Map<string, Set<string>>();
  const bump = (m: Map<string, Set<string>>, k: string, fk: string) => {
    if (!m.has(k)) m.set(k, new Set());
    m.get(k)!.add(fk);
  };
  for (const [key, f] of fam) {
    for (const w of key.split(' ').map(singularWord)) if (isWord(w)) bump(nameWordFamilies, w, key);
    for (const a of f.aliases) bump(aliasFamilies, a, key);
  }
  // Kind words: a word in two or more category names, a one-word category name, an alias given to two
  // or more categories ("pathar" on every category of a stone business, "fabric" on every sofa range).
  const kind = new Set<string>();
  for (const [w, keys] of nameWordFamilies) if (keys.size >= 2) kind.add(w);
  for (const key of fam.keys()) if (!key.includes(' ') && isWord(singularWord(key))) kind.add(singularWord(key));
  for (const [a, keys] of aliasFamilies) if (keys.size >= 2 && !a.includes(' ')) kind.add(a);

  const families: BusinessFamily[] = [];
  for (const [key, f] of fam) {
    const terms = new Set<string>([singularPhrase(key)]);
    // An alias points at this family unless another family has it too.
    for (const a of f.aliases) if ((aliasFamilies.get(a)?.size ?? 0) === 1) terms.add(a);
    // A word of the name that no other family uses points at this family ("italian" → Italian Marble).
    for (const w of key.split(' ').map(singularWord))
      if (isWord(w) && !kind.has(w) && (nameWordFamilies.get(w)?.size ?? 0) === 1) terms.add(w);
    families.push({ name: f.name, terms: [...terms].sort((x, y) => y.length - x.length || x.localeCompare(y)) });
  }

  const product = new Set<string>();
  for (const f of families) for (const t of f.terms) product.add(t);
  for (const w of kind) product.add(w);
  for (const n of input.otherNames ?? []) {
    const s = singularPhrase(normalizeVocabText(n));
    if (s.length >= 3 && !/^\d+$/.test(s.replace(/ /g, ''))) product.add(s);
  }

  const uses = new Set<string>();
  for (const u of input.useCases ?? [])
    for (const w of normalizeVocabText(u).split(' ')) {
      const s = singularWord(w);
      if (s.length < 4 || LANGUAGE_WORDS.has(s) || kind.has(s) || /^\d+$/.test(s)) continue;
      uses.add(s);
      if (s.endsWith('ing') && s.length > 6) uses.add(s.slice(0, -3)); // flooring → floor
    }

  const units = new Set<string>();
  for (const u of input.units ?? []) {
    const n = normalizeUnit(typeof u === 'string' ? u : '');
    if (n && n.length <= 16) units.add(n);
  }

  const byLen = (a: string, b: string) => b.length - a.length || a.localeCompare(b);
  const out: BusinessVocabulary = {
    families,
    productTerms: [...product].sort(byLen),
    kindWords: [...kind].sort(byLen),
    useWords: [...uses].sort(byLen),
    units: [...units].sort(byLen),
    empty: false,
  };
  out.empty = !families.length && !out.productTerms.length && !out.useWords.length && !out.units.length;
  return out;
}

// ───────────────────────────── Matching ─────────────────────────────

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One regex for a list of normalised phrases: word bounded, spaces flexible, plural allowed. */
export function phrasesRegex(phrases: readonly string[], flags = 'giu'): RegExp | null {
  const list = phrases.filter(Boolean);
  if (!list.length) return null;
  const body = list
    .map((p) => p.split(' ').map((w) => `${escapeRe(w)}(?:e?s)?`).join('[\\s\\-_/]+'))
    .join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])(?:${body})(?![\\p{L}\\p{N}\\p{M}])`, flags);
}

const regexCache = new WeakMap<object, Map<string, RegExp | null>>();
function cachedRegex(owner: object, key: string, phrases: readonly string[]): RegExp | null {
  let m = regexCache.get(owner);
  if (!m) regexCache.set(owner, (m = new Map()));
  if (!m.has(key)) m.set(key, phrasesRegex(phrases));
  const re = m.get(key) ?? null;
  if (re) re.lastIndex = 0;
  return re;
}

interface Hit {
  start: number;
  end: number;
  text: string;
}

function hits(re: RegExp | null, text: string): Hit[] {
  if (!re || !text) return [];
  const out: Hit[] = [];
  for (const m of text.matchAll(re)) out.push({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, text: m[0] });
  return out;
}

/**
 * Which of the org's families the text talks about most, or null. A match inside a longer match of
 * another family does not count ("italian marble" is Italian Marble, not also a bare "marble").
 */
export function guessFamilyFromText(text: string, vocab: BusinessVocabulary): string | null {
  if (!text || !vocab.families.length) return null;
  const all: Array<Hit & { fam: number }> = [];
  vocab.families.forEach((f, i) => {
    for (const h of hits(cachedRegex(f, 'terms', f.terms), text)) all.push({ ...h, fam: i });
  });
  if (!all.length) return null;
  const kept = all.filter(
    (h) => !all.some((o) => o.fam !== h.fam && o.end - o.start > h.end - h.start && o.start <= h.start && o.end >= h.end),
  );
  // Most matches wins; on a tie the longer (more specific) matched text, then the first category.
  const score = new Map<number, { n: number; chars: number }>();
  for (const h of kept) {
    const e = score.get(h.fam) ?? { n: 0, chars: 0 };
    e.n++;
    e.chars += h.end - h.start;
    score.set(h.fam, e);
  }
  let best = -1;
  let bs = { n: 0, chars: 0 };
  for (const [i, e] of score)
    if (e.n > bs.n || (e.n === bs.n && (e.chars > bs.chars || (e.chars === bs.chars && i < best)))) {
      best = i;
      bs = e;
    }
  return best >= 0 ? vocab.families[best].name : null;
}

/** The product terms the text names (normalised, longest match first, no overlaps). */
export function productTermsInText(text: string, vocab: BusinessVocabulary): string[] {
  const re = cachedRegex(vocab, 'product', vocab.productTerms);
  const found: Hit[] = [];
  for (const h of hits(re, text)) if (!found.some((o) => h.start < o.end && h.end > o.start)) found.push(h);
  return found.map((h) => singularPhrase(normalizeVocabText(h.text)));
}

/** Regex source fragment (no groups) for the org's kind words, or null when it has none. */
export function kindWordsPattern(vocab: BusinessVocabulary): string | null {
  return vocab.kindWords.length ? vocab.kindWords.map((w) => `${escapeRe(w)}(?:e?s)?`).join('|') : null;
}

/** Does the text name one of the org's uses (kitchen, staircase… for a business whose fit rules say so)? */
export function mentionsUse(text: string, vocab: BusinessVocabulary): boolean {
  if (!vocab.useWords.length || !text) return false;
  const re = cachedRegex(vocab, 'use', vocab.useWords);
  return !!re && re.test(text);
}

const PER_UNIT_RE = /(?:\bper|\/|@)\s*([\p{L}.²]+)(?:\s+([\p{L}.]+))?/giu;

/** Does the text price something per one of the org's units ("per sq ft", "/kg", "@ pcs")? */
export function mentionsUnit(text: string, vocab: BusinessVocabulary): boolean {
  if (!vocab.units.length || !text) return false;
  const units = new Set(vocab.units);
  for (const m of text.matchAll(PER_UNIT_RE)) {
    const one = normalizeUnit(m[1]);
    const two = m[2] ? normalizeUnit(`${m[1]} ${m[2]}`) : null;
    if ((one && units.has(one)) || (two && units.has(two))) return true;
  }
  return false;
}

/** Does the text name one of the org's units as a word ("kitne sqft?", "how many kg", "2 sq ft")? */
export function namesUnit(text: string, vocab: BusinessVocabulary): boolean {
  if (!vocab.units.length || !text) return false;
  const units = new Set(vocab.units);
  const words = text
    .toLowerCase()
    .replace(/(\d)([\p{L}])/gu, '$1 $2')
    .split(/[^\p{L}\p{N}.²]+/u)
    .filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const one = normalizeUnit(words[i]);
    if (one && units.has(one)) return true;
    if (i + 1 < words.length) {
      const two = normalizeUnit(`${words[i]} ${words[i + 1]}`);
      if (two && units.has(two)) return true;
    }
  }
  return false;
}
