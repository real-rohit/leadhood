/**
 * S4 normalised values, the shared list mechanism (pure). Any list (`kind`) uses it: city, customer type,
 * lead source, and lists other packages add (P14 lost reasons can pass its own items).
 *
 * Deterministic first:
 *   1. exact match of the cleaned text on an item's key, label or any spelling variant → standing `said`;
 *   2. one close spelling (edit distance 1 for 5–7 letters, 2 for 8+) to exactly one item → `inferred`;
 * what is left goes to one cheap model call (value-lists.service) or stays unresolved.
 */
import type {
  DqMethod,
  DqStanding,
} from '../../../core/database/schema/data_quality.js';

export interface ListItem {
  key: string;
  label: string;
  aliases?: string[];
  region?: string | null;
  country?: string | null;
  isOther?: boolean;
  status?: 'active' | 'proposed' | 'retired';
}

export interface Resolution {
  itemKey: string;
  standing: DqStanding;
  method: DqMethod;
  confidence: number;
}

/** Values that mean "nothing said". */
const EMPTY_WORDS = new Set([
  'unknown',
  'na',
  'n a',
  'none',
  'nil',
  'null',
  'not mentioned',
  'not provided',
  'not known',
  'not specified',
  'no',
  'yes',
  'tbd',
  'declined',
  'not relevant',
  'unclassified',
  'other',
  'others',
  'any',
  'all',
  'india',
]);

/** Words that add nothing to a city name. */
const CITY_FILLER =
  /\b(city|district|dist|distt|town|tehsil|taluka|nagar nigam|municipal corporation|urban|rural)\b/g;

/** Lower-case, accents off, punctuation to spaces, collapsed. */
export function foldText(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** The comparable form of a free-text value for one list, or '' when it says nothing. */
export function cleanValueText(raw: unknown, kind: string): string {
  if (raw === null || raw === undefined) return '';
  let text = (typeof raw === 'string' ? raw : typeof raw === 'number' ? String(raw) : '').trim();
  if (!text || text.startsWith('__') || EMPTY_WORDS.has(foldText(text)))
    return '';
  if (kind === 'city') {
    // "Jaipur, Rajasthan" / "Jaipur - 302001" / "Near Bus Stand, Kota": keep the most name-like part.
    text = text.replace(/\b\d{5,6}\b/g, ' ');
    const parts = text
      .split(/[,/|;]| - /)
      .map((p) => p.trim())
      .filter(Boolean);
    if (
      parts.length > 1 &&
      /\b(near|opp|opposite|road|rd|street|st|sector|plot|house|no)\b/i.test(
        parts[0],
      )
    )
      parts.shift();
    text = parts[0] ?? '';
  }
  let folded = foldText(text);
  if (kind === 'city')
    folded = folded.replace(CITY_FILLER, ' ').replace(/\s+/g, ' ').trim();
  if (
    !folded ||
    folded.length < 2 ||
    EMPTY_WORDS.has(folded) ||
    /^\d+$/.test(folded)
  )
    return '';
  return folded;
}

/** Damerau–Levenshtein (optimal string alignment), capped: returns cap + 1 once over. */
export function editDistance(a: string, b: string, cap = 3): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...Array<number>(b.length).fill(0),
  ]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowMin = Math.min(rowMin, d[i][j]);
    }
    if (rowMin > cap) return cap + 1;
  }
  return d[a.length][b.length];
}

/** Allowed spelling distance for a cleaned value of this length. */
export function fuzzyBudget(len: number): number {
  // Short names are often different real places one letter apart (Nagaur / Nagpur, Raipur / Jaipur):
  // under 7 letters only exact names and listed spellings count; the model handles the rest.
  if (len < 7) return 0;
  if (len < 10) return 1;
  return 2;
}

/** A spelling slip keeps the start of the word: the first two letters must agree. */
export function sameStart(a: string, b: string): boolean {
  return a.slice(0, 2) === b.slice(0, 2);
}

/** Index of an item list: every cleaned name → item key. Items marked retired are left out. */
export function buildIndex(
  items: ListItem[],
  kind: string,
): Map<string, string> {
  const index = new Map<string, string>();
  for (const item of items) {
    if (item.status === 'retired' || item.isOther) continue;
    for (const name of [item.key, item.label, ...(item.aliases ?? [])]) {
      const clean = cleanValueText(name.replace(/_/g, ' '), kind);
      if (clean && !index.has(clean)) index.set(clean, item.key);
    }
  }
  return index;
}

/** Code-only resolution of one value, or null (left for the model or a person). */
export function resolveDeterministic(
  raw: unknown,
  kind: string,
  index: Map<string, string>,
): Resolution | null {
  const clean = cleanValueText(raw, kind);
  if (!clean) return null;
  const exact = index.get(clean);
  if (exact)
    return { itemKey: exact, standing: 'said', method: 'code', confidence: 1 };
  // "Jaipur Rajasthan" → "jaipur": a known name followed by more words.
  const words = clean.split(' ');
  for (let n = words.length - 1; n >= 1; n--) {
    const head = index.get(words.slice(0, n).join(' '));
    if (head)
      return {
        itemKey: head,
        standing: 'inferred',
        method: 'code',
        confidence: 0.85,
      };
  }
  const budget = fuzzyBudget(clean.length);
  if (budget === 0) return null;
  let best: { key: string; d: number } | null = null;
  let tie = false;
  for (const [name, key] of index) {
    if (Math.abs(name.length - clean.length) > budget || !sameStart(name, clean)) continue;
    const d = editDistance(clean, name, budget);
    if (d > budget) continue;
    if (!best || d < best.d) {
      best = { key, d };
      tie = false;
    } else if (d === best.d && key !== best.key) tie = true;
  }
  if (!best || tie) return null;
  return {
    itemKey: best.key,
    standing: 'inferred',
    method: 'fuzzy',
    confidence: best.d === 1 ? 0.8 : 0.7,
  };
}

/** A stable key for a new item from its label ("Abu Road" → "abu_road"). */
export function itemKeyFromLabel(label: string): string {
  const key = foldText(label).replace(/ /g, '_').slice(0, 120);
  return key || 'item';
}

/** Title case for a label made from data ("abu road" → "Abu Road"). */
export function labelFromText(text: string): string {
  return text
    .split(' ')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ')
    .slice(0, 200);
}

/**
 * Group raw values that clean to the same text or sit one spelling apart (for "propose a list from my
 * data"): the most used spelling becomes the label, the others its variants.
 */
export function clusterValues(
  counts: Array<{ text: string; count: number }>,
  kind: string,
  minCount = 3,
): Array<{ label: string; key: string; aliases: string[]; count: number }> {
  const byClean = new Map<
    string,
    { count: number; spellings: Map<string, number> }
  >();
  for (const { text, count } of counts) {
    const clean = cleanValueText(text, kind);
    if (!clean) continue;
    const entry = byClean.get(clean) ?? {
      count: 0,
      spellings: new Map<string, number>(),
    };
    entry.count += count;
    entry.spellings.set(
      text.trim(),
      (entry.spellings.get(text.trim()) ?? 0) + count,
    );
    byClean.set(clean, entry);
  }
  const groups = [...byClean.entries()].sort((a, b) => b[1].count - a[1].count);
  const out: Array<{
    label: string;
    key: string;
    aliases: string[];
    count: number;
    clean: string;
  }> = [];
  for (const [clean, entry] of groups) {
    // Only a much rarer spelling folds into a common one (two common names are two places).
    const near = out.find((g) => {
      const budget = fuzzyBudget(Math.min(g.clean.length, clean.length));
      return budget > 0 && sameStart(g.clean, clean) && entry.count * 10 <= g.count && editDistance(g.clean, clean, budget) <= budget;
    });
    if (near) {
      near.count += entry.count;
      near.aliases.push(clean, ...entry.spellings.keys());
      continue;
    }
    out.push({
      clean,
      key: itemKeyFromLabel(clean),
      label: labelFromText(clean),
      aliases: [...entry.spellings.keys()],
      count: entry.count,
    });
  }
  return out
    .filter((g) => g.count >= minCount)
    .map(({ clean: _clean, ...g }) => ({
      ...g,
      aliases: [
        ...new Set(g.aliases.filter((a) => foldText(a) !== foldText(g.label))),
      ].slice(0, 30),
    }));
}

/** JSON schema for the one model call over leftovers. */
export const LEFTOVER_SCHEMA = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: {
            type: 'integer',
            description: 'The number of the value in the list',
          },
          itemKey: {
            type: 'string',
            description:
              'Key of the matching list item, or empty when none fits',
          },
          newLabel: {
            type: 'string',
            description:
              'Only when no item fits and the value is a real one: its proper English name, else empty',
          },
          region: {
            type: 'string',
            description: 'State / province for a new city, else empty',
          },
          country: {
            type: 'string',
            description:
              'ISO 3166-1 alpha-2 country code for a new city, else empty',
          },
          sure: { type: 'boolean' },
        },
        required: ['n', 'itemKey', 'newLabel', 'region', 'country', 'sure'],
        additionalProperties: false,
      },
    },
  },
  required: ['answers'],
  additionalProperties: false,
} as const;

export interface LeftoverAnswer {
  n: number;
  itemKey: string;
  newLabel: string;
  region: string;
  country: string;
  sure: boolean;
}

export function leftoverSystemPrompt(kind: string): string {
  const what =
    kind === 'city'
      ? 'a city or town name typed by a customer or staff (any country, any spelling, Hindi words in Latin letters)'
      : kind === 'customer_type'
        ? 'a type of customer (who is buying)'
        : kind === 'lead_source'
          ? 'where a sales lead came from'
          : `a value of the list "${kind}"`;
  return `Each line below is ${what}. Map each one to the list item it means. Use only the item keys given. If none fits and the value is a real ${kind === 'city' ? 'place' : 'value'}, leave itemKey empty and give its proper English name in newLabel${kind === 'city' ? ' with its state and country code' : ''}. If the value is not a ${kind === 'city' ? 'place' : 'real value'} (a sentence, a product, a person, junk), leave both empty. Set sure=false when unsure. Never invent.`;
}

export function leftoverPrompt(items: ListItem[], values: string[]): string {
  const list = items
    .filter((i) => i.status !== 'retired' && !i.isOther)
    .slice(0, 400)
    .map((i) => `${i.key}: ${i.label}${i.region ? ` (${i.region})` : ''}`)
    .join('\n');
  return `LIST ITEMS (key: label):\n${list || '(empty)'}\n\nVALUES:\n${values.map((v, n) => `${n + 1}. ${v.slice(0, 120)}`).join('\n')}`;
}
