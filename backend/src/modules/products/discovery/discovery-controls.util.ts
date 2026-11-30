/**
 * Merchant controls on top of the ranking: pin / hide rules per query term, unpriced and
 * out-of-stock items, and "searchable fields" (metadata keys such as slab_thickness, finish, size
 * or brand that a customer can name in words: "18mm polished"). Pure functions, any industry.
 */
import { productPrice } from '../product-search-filter.util.js';
import { tokenize } from './discovery-intent.util.js';
import type {
  DiscoveryCandidate,
  ScoredCandidate,
  WhyCode,
} from './discovery-rank.util.js';
import {
  activePinRules,
  type DiscoveryPinRule,
  type ProductDiscoverySettings,
} from './product-discovery-settings.util.js';

/** A field value compared without case, spaces or punctuation: "18 MM" = "18mm". */
export function normalizeFieldValue(v: unknown): string {
  return scalarText(v)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.]+/gu, '')
    .replace(/\.0+$/, '');
}

/** A metadata value as text: scalars only (objects never become "[object Object]"). */
function scalarText(v: unknown): string {
  return typeof v === 'string' ||
    typeof v === 'number' ||
    typeof v === 'boolean'
    ? String(v)
    : '';
}

const IN_STOCK =
  /^(in[ _-]?stock|available|yes|ready|instock|true|limited|low[ _-]?stock)$/i;
const OUT_OF_STOCK =
  /^(out[ _-]?of[ _-]?stock|sold[ _-]?out|sold|unavailable|no|false|outofstock|discontinued)$/i;

/** true = in stock, false = out of stock, null = the item does not say. */
export function stockState(raw: unknown): boolean | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return raw > 0;
  if (typeof raw === 'boolean') return raw;
  const s = scalarText(raw).trim();
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s) > 0;
  if (IN_STOCK.test(s)) return true;
  if (OUT_OF_STOCK.test(s)) return false;
  return null;
}

export type FieldFilter = { field: string; value: string; label: string };

/**
 * Which searchable-field values the customer named. Values come from the catalog itself, so
 * "18mm" filters slab_thickness only when some item has 18mm. One or two adjacent words may form a
 * value ("18 mm" → 18mm, "high gloss").
 */
export function readFieldFilters(
  query: string,
  catalog: DiscoveryCandidate[],
  fields: string[],
): FieldFilter[] {
  if (!fields.length || !query.trim()) return [];
  const words = tokenize(query);
  const grams = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    grams.add(normalizeFieldValue(words[i]));
    if (i + 1 < words.length)
      grams.add(normalizeFieldValue(words[i] + words[i + 1]));
  }
  const out: FieldFilter[] = [];
  for (const field of fields) {
    const values = new Map<string, string>();
    for (const c of catalog) {
      const raw = c.fields?.[field];
      const v = normalizeFieldValue(raw);
      if (v && v.length >= 2 && !values.has(v))
        values.set(v, scalarText(raw).trim());
    }
    for (const [v, label] of values) {
      if (grams.has(v)) out.push({ field, value: v, label });
    }
  }
  return out;
}

/** Items that carry every named value. Items without the field never pass a filter on it. */
export function applyFieldFilters<T extends DiscoveryCandidate>(
  items: T[],
  filters: FieldFilter[],
): T[] {
  if (!filters.length) return items;
  const byField = new Map<string, Set<string>>();
  for (const f of filters)
    byField.set(f.field, new Set([...(byField.get(f.field) || []), f.value]));
  return items.filter((c) =>
    [...byField.entries()].every(([field, wanted]) =>
      wanted.has(normalizeFieldValue(c.fields?.[field])),
    ),
  );
}

/** Unpriced items hidden when the owner says so; out-of-stock items hidden with inStockOnly. */
export function applyStockAndPrice<T extends DiscoveryCandidate>(
  items: T[],
  s: Pick<ProductDiscoverySettings, 'unpricedItems' | 'inStockOnly'>,
): T[] {
  return items.filter((c) => {
    if (s.unpricedItems === 'hide' && productPrice(c) === null) return false;
    if (s.inStockOnly && stockState(c.stockStatus) === false) return false;
    return true;
  });
}

/** Rules whose term the customer used (every word of the term, in order). */
export function rulesForQuery(
  query: string,
  rules: DiscoveryPinRule[],
  now = new Date(),
): DiscoveryPinRule[] {
  const asked = ` ${tokenize(query).join(' ')} `;
  if (!asked.trim()) return [];
  return activePinRules(rules, now).filter((r) => {
    const term = tokenize(r.term).join(' ');
    return !!term && asked.includes(` ${term} `);
  });
}

/**
 * Hide rules take the product out; pin rules put it first (in rule order), pulled from the catalog
 * when the ranking had not found it. A pinned item is still subject to hidden categories, stock
 * and price rules (the caller passes the allowed catalog).
 */
export function applyPinRules(
  items: ScoredCandidate[],
  rules: DiscoveryPinRule[],
  allowed: Map<string, DiscoveryCandidate>,
): { items: ScoredCandidate[]; pinned: string[]; hidden: string[] } {
  if (!rules.length) return { items, pinned: [], hidden: [] };
  const hide = new Set(
    rules.filter((r) => r.action === 'hide').map((r) => r.productId),
  );
  const pinIds = [
    ...new Set(
      rules
        .filter((r) => r.action === 'pin' && !hide.has(r.productId))
        .map((r) => r.productId),
    ),
  ];
  const kept = items.filter((c) => !hide.has(c.id));
  const byId = new Map(kept.map((c) => [c.id, c]));
  const top = Math.max(100, ...kept.map((c) => c.score));
  const pinned: ScoredCandidate[] = [];
  pinIds.forEach((id, i) => {
    const found = byId.get(id);
    const base =
      found ??
      (allowed.get(id)
        ? {
            ...allowed.get(id)!,
            keyword: 0,
            meaning: 0,
            score: 0,
            why: [] as WhyCode[],
          }
        : null);
    if (!base) return;
    pinned.push({
      ...base,
      score: top + pinIds.length - i,
      why: [...base.why, 'pinned'],
    });
  });
  const pinnedSet = new Set(pinned.map((c) => c.id));
  return {
    items: [...pinned, ...kept.filter((c) => !pinnedSet.has(c.id))],
    pinned: pinned.map((c) => c.id),
    hidden: items.filter((c) => hide.has(c.id)).map((c) => c.id),
  };
}
