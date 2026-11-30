/**
 * Catalog health for search: what makes items hard to find (no price, no photo, no colour, no
 * text vector, no profile), names written several ways (Fandi / Fendi, Bulgari / Bulgariya) and
 * items whose name points at another category. Pure; the service loads the rows.
 */
import { productPrice } from '../product-search-filter.util.js';
import { varietyKey, varietyName } from '../product-share.util.js';
import {
  matchCategories,
  tokenize,
  type CatalogLexicon,
} from './discovery-intent.util.js';

export type HealthRow = {
  id: string;
  name: string;
  categoryName: string | null;
  basePrice: unknown;
  color: string | null;
  hasPhoto: boolean;
  hasTextVector: boolean;
  hasPhotoVector: boolean;
  hasProfile: boolean;
  type?: string | null;
};

export type HealthIssueKey =
  | 'no_price'
  | 'no_photo'
  | 'no_colour'
  | 'no_text_vector'
  | 'no_photo_vector'
  | 'no_profile';

export type SpellingCluster = {
  /** The spelling most items use: the one to keep. */
  keep: string;
  /** Other spellings of the same item, with how many items use each. */
  others: Array<{ name: string; count: number }>;
  count: number;
};

export type CategorySuspect = {
  id: string;
  name: string;
  categoryName: string | null;
  suggested: string;
};

export type CatalogHealth = {
  items: number;
  issues: Array<{
    key: HealthIssueKey;
    count: number;
    sample: Array<{ id: string; name: string }>;
  }>;
  spelling: SpellingCluster[];
  wrongCategory: CategorySuspect[];
};

const SAMPLE = 8;

export function catalogHealth(
  rows: HealthRow[],
  lexicon: CatalogLexicon,
): CatalogHealth {
  const checks: Array<[HealthIssueKey, (r: HealthRow) => boolean]> = [
    ['no_price', (r) => productPrice(r) === null],
    [
      'no_photo',
      (r) => !r.hasPhoto && String(r.type || '').toLowerCase() !== 'service',
    ],
    [
      'no_colour',
      (r) =>
        !r.color?.trim() && String(r.type || '').toLowerCase() !== 'service',
    ],
    ['no_text_vector', (r) => !r.hasTextVector],
    ['no_photo_vector', (r) => r.hasPhoto && !r.hasPhotoVector],
    ['no_profile', (r) => !r.hasProfile],
  ];
  const issues = checks.map(([key, bad]) => {
    const hit = rows.filter(bad);
    return {
      key,
      count: hit.length,
      sample: hit.slice(0, SAMPLE).map((r) => ({ id: r.id, name: r.name })),
    };
  });

  // Same item, several spellings: varieties whose keys fall in one cluster but whose names differ.
  const byCluster = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const key = varietyKey(r.name);
    if (!key) continue;
    const cluster = lexicon.clusterOf(key);
    const names = byCluster.get(cluster) || new Map<string, number>();
    const name = varietyName(r.name);
    names.set(name, (names.get(name) || 0) + 1);
    byCluster.set(cluster, names);
  }
  const spelling: SpellingCluster[] = [];
  for (const names of byCluster.values()) {
    const distinct = [...names.entries()].filter(
      ([n], i, all) =>
        all.findIndex(([m]) => m.toLowerCase() === n.toLowerCase()) === i,
    );
    if (distinct.length < 2) continue;
    const sorted = distinct.sort(
      (a, b) => b[1] - a[1] || a[0].length - b[0].length,
    );
    spelling.push({
      keep: sorted[0][0],
      others: sorted.slice(1).map(([name, count]) => ({ name, count })),
      count: sorted.reduce((n, [, c]) => n + c, 0),
    });
  }
  spelling.sort((a, b) => b.count - a.count);

  // A name that names another category by a word only that category has ("Italian" filed under Indian).
  const wrongCategory: CategorySuspect[] = [];
  if (lexicon.categories.length > 1) {
    for (const r of rows) {
      const words = tokenize(varietyName(r.name));
      const named = matchCategories(words, lexicon.categories);
      if (named.names.length !== 1) continue;
      const own = (r.categoryName || '').toLowerCase();
      const suggested = named.names[0];
      if (own && suggested.toLowerCase() !== own) {
        wrongCategory.push({
          id: r.id,
          name: r.name,
          categoryName: r.categoryName,
          suggested,
        });
      }
    }
  }

  return {
    items: rows.length,
    issues,
    spelling: spelling.slice(0, 30),
    wrongCategory: wrongCategory.slice(0, 30),
  };
}

/** A product name with one spelling of its item name replaced by the kept one ("Fandi Blue (L1)" → "Fendi Blue (L1)"). */
export function renameSpelling(
  productName: string,
  from: string,
  to: string,
): string {
  const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(escaped, 'i');
  return re.test(productName) ? productName.replace(re, to) : productName;
}
