/**
 * Category clean-up (product-discovery #7): a CRM category can have alias names ("Indian",
 * "indian marble" → "Indian Marble"), used at catalog sync and in search filters. Pure functions.
 */

/** "  Indian   Marble " → "indian marble" */
export function normalizeCategoryKey(name: string | null | undefined): string {
  return (name || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Target's alias list after merging `source` into it: source name + its aliases, no duplicates. */
export function mergeAliases(
  target: { name: string; aliases?: string[] | null },
  source: { name: string; aliases?: string[] | null },
): string[] {
  const targetKey = normalizeCategoryKey(target.name);
  const out: string[] = [];
  for (const a of [...(target.aliases || []), source.name, ...(source.aliases || [])]) {
    const key = normalizeCategoryKey(a);
    if (key && key !== targetKey && !out.includes(key)) out.push(key);
  }
  return out;
}

export function normalizeAliasList(aliases: unknown, ownName: string): string[] {
  if (!Array.isArray(aliases)) return [];
  const own = normalizeCategoryKey(ownName);
  const out: string[] = [];
  for (const a of aliases) {
    if (typeof a !== 'string') continue;
    const key = normalizeCategoryKey(a).slice(0, 100);
    if (key && key !== own && !out.includes(key)) out.push(key);
    if (out.length >= 30) break;
  }
  return out;
}

type CategoryForSuggest = { id: string; name: string; productCount?: number | null };

/**
 * Likely duplicates to offer as one-click merges: same name ignoring case/spaces ("Normal granite " /
 * "Normal Granite"), or one name's words all inside the other's ("Indian" / "indian marble").
 * The category with fewer products is merged into the one with more.
 */
export function suggestCategoryMerges(
  categories: CategoryForSuggest[],
): Array<{ sourceId: string; sourceName: string; targetId: string; targetName: string }> {
  const words = (n: string) => normalizeCategoryKey(n).split(' ').filter(Boolean);
  const out: Array<{ sourceId: string; sourceName: string; targetId: string; targetName: string }> = [];
  const used = new Set<string>();
  for (let i = 0; i < categories.length; i++) {
    for (let j = i + 1; j < categories.length; j++) {
      const a = categories[i];
      const b = categories[j];
      const wa = words(a.name);
      const wb = words(b.name);
      if (!wa.length || !wb.length) continue;
      const same = wa.join(' ') === wb.join(' ');
      const aInB = wa.every((w) => wb.includes(w));
      const bInA = wb.every((w) => wa.includes(w));
      if (!same && !aInB && !bInA) continue;
      const aBigger = (a.productCount || 0) >= (b.productCount || 0);
      const [target, source] = aBigger ? [a, b] : [b, a];
      if (used.has(source.id)) continue;
      used.add(source.id);
      out.push({ sourceId: source.id, sourceName: source.name, targetId: target.id, targetName: target.name });
    }
  }
  return out;
}

/** Text that is not a real definition (sync placeholder / empty). */
export function isPlaceholderCategoryDescription(d: string | null | undefined): boolean {
  const t = (d || '').trim().toLowerCase();
  return !t || t === 'synced from external catalog';
}

const PRICE_RE =
  /(?:₹|\brs\.?|\binr)\s*[\d,.]+(?:\s*(?:-|–|to)\s*(?:₹|rs\.?|inr)?\s*[\d,.]+)?(?:\s*(?:\/|per)\s*(?:sq\.?\s*ft|sqft|sft|sq\.?\s*m))?|[\d,.]+\s*(?:-|–|to)?\s*[\d,.]*\s*(?:\/|per)\s*(?:sq\.?\s*ft|sqft|sft)/gi;

/**
 * The definition to show the AI, or '' when there is none. Price figures are taken out here — the
 * owner's ranges reach the AI separately, labelled indicative (`categoryPriceRange`). What is left
 * must still say something.
 */
export function categoryDefinition(d: string | null | undefined): string {
  if (isPlaceholderCategoryDescription(d)) return '';
  const text = (d || '')
    .replace(PRICE_RE, '')
    .replace(/\s+([,.;:])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return text.split(/\s+/).filter((w) => /[a-z]/i.test(w)).length >= 5 ? text : '';
}

/**
 * Price range(s) the owner wrote in a category description ("₹150–2000/sqft"), joined, or ''.
 * Owner decision 2026-10-04: the AI may quote these as indicative category ranges.
 */
export function categoryPriceRange(d: string | null | undefined): string {
  if (isPlaceholderCategoryDescription(d)) return '';
  const found = (d || '').match(PRICE_RE) || [];
  return [...new Set(found.map((p) => p.replace(/\s+/g, ' ').trim()))].join(', ');
}

/** Description without its price figures + the price range — what a merged category keeps. */
export function combineCategoryDescriptions(
  target: string | null | undefined,
  source: string | null | undefined,
): string | null {
  const parts: string[] = [];
  for (const d of [target, source]) {
    if (isPlaceholderCategoryDescription(d)) continue;
    const t = (d || '').trim();
    if (!parts.some((p) => p.toLowerCase() === t.toLowerCase())) parts.push(t);
  }
  return parts.length ? parts.join(' ') : (target ?? null);
}
