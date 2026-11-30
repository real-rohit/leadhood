/**
 * "Asked for but not in catalog" (product-discovery #8): turn the AI's search query into a product
 * name worth counting, or null for generic/descriptive asks. Pure.
 *
 * Industry-neutral: the words that say WHAT a product is (marble, granite, bearing, saree…) are not
 * hard-coded here. They come from the org's own product categories and their aliases
 * (demand-vocabulary.query.ts). Only language fillers and colours are built in.
 */

/** Filler (English + Hinglish) that never forms a product name — language, not industry. */
const FILLER_WORDS = new Set([
  'the', 'a', 'an', 'of', 'for', 'and', 'with', 'in', 'on', 'to', 'is', 'it', 'me', 'my', 'we', 'you',
  'ka', 'ki', 'ke', 'ko', 'hai', 'h', 'hain', 'ho', 'chahiye', 'wala', 'wali', 'wale', 'bhi', 'kya', 'ye',
  'yeh', 'woh', 'mein', 'mai', 'main', 'aur', 'ya', 'se', 'par', 'pe', 'kuch', 'koi',
  'price', 'prices', 'rate', 'rates', 'cost', 'quote', 'quotation', 'sample', 'samples', 'photo', 'photos',
  'pic', 'pics', 'picture', 'pictures', 'image', 'images', 'video', 'videos', 'catalog', 'catalogue',
  'design', 'designs', 'colour', 'color', 'colours', 'colors', 'available', 'availability', 'stock',
  'please', 'pls', 'plz', 'show', 'send', 'share', 'bhejo', 'bhej', 'dikhao', 'batao', 'do', 'some', 'any',
  'more', 'want', 'need', 'looking', 'require', 'required', 'requirement', 'option', 'options', 'type',
  'types', 'kind', 'variety', 'varieties', 'range', 'list', 'details', 'detail', 'info', 'information',
]);

/** Words that alone are never a product name — colours and universal qualifiers. */
const UNIVERSAL_GENERIC_WORDS = new Set([
  'white', 'black', 'grey', 'gray', 'beige', 'brown', 'green', 'blue', 'gold', 'golden', 'cream', 'red',
  'pink', 'yellow', 'orange', 'purple', 'silver', 'ivory', 'dark', 'light', 'bright', 'matte', 'matt',
  'glossy', 'plain', 'natural', 'premium', 'best', 'new', 'latest', 'old', 'cheap', 'cheapest', 'budget',
  'good', 'quality', 'original', 'imported', 'local', 'small', 'big', 'large', 'medium', 'standard',
  'regular', 'normal', 'special', 'top', 'first', 'second', 'grade', 'size', 'sizes', 'piece', 'pieces',
]);

export interface DemandVocabulary {
  /** Words naming what the product IS (org categories / aliases) — dropped from the counted name. */
  categoryWords: Set<string>;
  /** Words that alone never form a product name (colours, qualifiers). */
  genericWords: Set<string>;
}

/** No org knowledge: only language fillers and colours are recognised. */
export const DEFAULT_DEMAND_VOCABULARY: DemandVocabulary = {
  categoryWords: new Set(),
  genericWords: new Set(UNIVERSAL_GENERIC_WORDS),
};

const normalizeWord = (w: unknown) =>
  String(w ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** "Indian Marble", "bearings" → ["indian", "marble", "bearings", "bearing"] (singular + plural forms). */
function wordForms(text: unknown): string[] {
  const out: string[] = [];
  for (const w of normalizeWord(text).split(' ')) {
    if (w.length < 3 || FILLER_WORDS.has(w) || /^\d+$/.test(w)) continue;
    out.push(w);
    if (w.endsWith('ies') && w.length > 4) out.push(`${w.slice(0, -3)}y`);
    else if (w.endsWith('es') && w.length > 4) out.push(w.slice(0, -2), w.slice(0, -1));
    else if (w.endsWith('s') && w.length > 3) out.push(w.slice(0, -1));
    else out.push(`${w}s`);
  }
  return out;
}

/** Every word of every org category name and alias becomes a category word. Pure. */
export function buildDemandVocabulary(input: { categoryNames?: Iterable<unknown> }): DemandVocabulary {
  const categoryWords = new Set<string>();
  for (const name of input.categoryNames ?? []) for (const w of wordForms(name)) categoryWords.add(w);
  return { categoryWords, genericWords: new Set(UNIVERSAL_GENERIC_WORDS) };
}

export type MissingDemandName = { key: string; name: string; words: string[] };

export function missingDemandName(
  query: string | null | undefined,
  vocab: DemandVocabulary = DEFAULT_DEMAND_VOCABULARY,
): MissingDemandName | null {
  const words = normalizeWord(query)
    .split(/\s+/)
    .filter((w) => w && !vocab.categoryWords.has(w) && !FILLER_WORDS.has(w));
  if (words.length === 0 || words.length > 4) return null;
  if (words.every((w) => vocab.genericWords.has(w) || /^\d+$/.test(w))) return null;
  const key = words.join(' ');
  if (key.replace(/\s/g, '').length < 4) return null;
  const name = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return { key, name, words };
}

/** Words to check against the catalog: the non-generic ones, 4+ letters. */
export function wordsToCheck(
  n: MissingDemandName,
  vocab: DemandVocabulary = DEFAULT_DEMAND_VOCABULARY,
): string[] {
  return n.words.filter((w) => w.length >= 4 && !vocab.genericWords.has(w) && !/^\d+$/.test(w));
}
