/**
 * Soft relevance: preferred products are boosted only when they match the
 * customer's request. If they don't (e.g. preferred = white, asked = black),
 * they are skipped so the full catalog can fill the results.
 */
export function isProductRelevantToSearch(
  product: {
    name?: string | null;
    description?: string | null;
    categoryName?: string | null;
    metadata?: Record<string, any> | null;
  },
  query?: string,
  categoryName?: string,
  color?: string,
): boolean {
  const q = (query || '').trim().toLowerCase();
  const cat = (categoryName || '').trim().toLowerCase();
  const col = (color || '').trim().toLowerCase();
  if (!q && !cat && !col) return true;

  const haystack = [
    product.name,
    product.description,
    product.categoryName,
    product.metadata?.color,
    product.metadata?.category_name,
    product.metadata?.product_name,
    typeof product.metadata === 'object'
      ? JSON.stringify(product.metadata)
      : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (col && !haystack.includes(col)) return false;
  if (cat && !haystack.includes(cat)) return false;

  if (q) {
    // A named query must match the product itself. Passing the category is not enough: with the
    // ad's category set, the ad's preferred Alaska White used to lead an "absolute black" search.
    const tokens = q.split(/\s+/).filter((t) => t.length >= 3);
    if (tokens.length > 0 && !tokens.some((t) => haystack.includes(t))) return false;
  }

  return true;
}

export function mergePreferredProducts<T extends { id: string | number }>(
  preferred: T[],
  catalogHits: T[],
  query?: string,
  categoryName?: string,
  color?: string,
): Array<T & { isPreferred: boolean }> {
  const preferredIdSet = new Set(preferred.map((p) => String(p.id)));
  const relevantPreferred = preferred.filter((p) =>
    isProductRelevantToSearch(p as any, query, categoryName, color),
  );

  const seen = new Set<string>();
  const merged: Array<T & { isPreferred: boolean }> = [];

  for (const p of relevantPreferred) {
    const id = String(p.id);
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push({ ...p, isPreferred: true });
  }

  for (const p of catalogHits) {
    const id = String(p.id);
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push({ ...p, isPreferred: preferredIdSet.has(id) });
  }

  return merged;
}
