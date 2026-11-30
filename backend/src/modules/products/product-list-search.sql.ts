import { inArray, or, sql, type SQL } from 'drizzle-orm';
import { products } from '../../core/database/schema/index.js';

/**
 * Every product text field the list search reads, joined into one string. Migration
 * 0352_slow_endpoint_indexes builds products_search_text_trgm_idx on this exact expression
 * (pinned by product-list-search.sql.spec.ts), so keep the two in step.
 */
export function productSearchTextSql(): SQL {
  return sql`(coalesce(${products.name}, '') || ' ' || coalesce(${products.description}, '') || ' ' || coalesce(${products.slug}, '') || ' ' || coalesce(${products.metadata}->>'product_name', '') || ' ' || coalesce(${products.metadata}->>'block_name', '') || ' ' || coalesce(${products.metadata}->>'color', '') || ' ' || coalesce(${products.metadata}->>'category_name', ''))`;
}

/**
 * A necessary condition for the list search's OR of ILIKEs, which the trigram index can answer:
 * a field matching `%q%` means the joined text contains that field, so it matches too. The
 * category-name arm becomes the ids of the categories whose name matches (looked up first).
 * The caller keeps the original OR as the exact check, so results do not change.
 */
export function productSearchPrefilter(
  pattern: string,
  matchingCategoryIds: string[],
): SQL {
  const text = sql`${productSearchTextSql()} ILIKE ${pattern}`;
  if (!matchingCategoryIds.length) return text;
  return or(text, inArray(products.categoryId, matchingCategoryIds))!;
}
