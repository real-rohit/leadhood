import { sql, type SQL } from 'drizzle-orm';
import { products } from '../../core/database/schema';
import type { ProductFieldSettings, ProductFieldTemplate } from './product-fields-settings.util.js';

/**
 * "What is missing" filters for product management (web, mobile, MCP). A product "needs" something
 * when it has no photo, no video, no photo of one of the org's photo types, no category, no price,
 * an empty required product detail, or is inactive.
 */
export const FIXED_PRODUCT_NEEDS = [
  'no_photo',
  'no_video',
  'no_category',
  'no_price',
  'missing_details',
  'inactive',
] as const;
export type FixedProductNeed = (typeof FIXED_PRODUCT_NEEDS)[number];

/** missing_kind:<photo type key> — no photo of that photo type. */
export const MISSING_KIND_PREFIX = 'missing_kind:';

const VIDEO_RE = '\\.(mp4|mov|webm|m4v)(\\?|$)';

/** Clean list of needs: known fixed ones + missing_kind:<key> for the org's photo types. */
export function parseProductNeeds(raw: unknown, kindKeys: Iterable<string>): string[] {
  const list = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [])
    .map((v) => String(v).trim().toLowerCase())
    .filter(Boolean);
  const kinds = new Set(kindKeys);
  const out: string[] = [];
  for (const need of list) {
    const ok =
      (FIXED_PRODUCT_NEEDS as readonly string[]).includes(need) ||
      (need.startsWith(MISSING_KIND_PREFIX) && kinds.has(need.slice(MISSING_KIND_PREFIX.length)));
    if (ok && !out.includes(need)) out.push(need);
  }
  return out;
}

/** Required detail keys of a field list (name and price are their own columns, not details). */
export function requiredDetailKeys(template: ProductFieldTemplate): string[] {
  return template.fields
    .filter((f) => f.required && f.role !== 'name' && f.role !== 'price')
    .map((f) => f.key);
}

const anyDetailEmpty = (keys: string[]): SQL =>
  keys.length
    ? sql`(${sql.join(
        keys.map((k) => sql`coalesce(trim(${products.metadata}->>${k}), '') = ''`),
        sql` OR `,
      )})`
    : sql`false`;

/** SQL condition (on the products table) for one need. */
export function productNeedCondition(need: string, fields: ProductFieldSettings): SQL {
  if (need.startsWith(MISSING_KIND_PREFIX)) {
    const kind = need.slice(MISSING_KIND_PREFIX.length);
    return sql`NOT EXISTS (SELECT 1 FROM product_media pm WHERE pm.product_id = ${products.id} AND pm.kind = ${kind})`;
  }
  switch (need as FixedProductNeed) {
    case 'no_photo':
      return sql`NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(${products.images}, '[]'::jsonb)) u WHERE u !~* ${VIDEO_RE})`;
    case 'no_video':
      return sql`(jsonb_array_length(coalesce(${products.videos}, '[]'::jsonb)) = 0
        AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(${products.images}, '[]'::jsonb)) u WHERE u ~* ${VIDEO_RE}))`;
    case 'no_category':
      return sql`${products.categoryId} IS NULL`;
    case 'no_price':
      return sql`coalesce(${products.basePrice}, 0) <= 0`;
    case 'inactive':
      return sql`${products.isActive} = false`;
    case 'missing_details': {
      const own = Object.entries(fields.byCategory);
      const branches: SQL[] = own.map(
        ([categoryId, tpl]) => sql`(${products.categoryId} = ${categoryId} AND ${anyDetailEmpty(requiredDetailKeys(tpl))})`,
      );
      const ownIds = own.map(([id]) => id);
      const usesDefault = ownIds.length
        ? sql`(${products.categoryId} IS NULL OR ${products.categoryId} NOT IN (${sql.join(
            ownIds.map((id) => sql`${id}`),
            sql`, `,
          )}))`
        : sql`true`;
      branches.push(sql`(${usesDefault} AND ${anyDetailEmpty(requiredDetailKeys(fields.default))})`);
      return sql`(${sql.join(branches, sql` OR `)})`;
    }
    default:
      return sql`false`;
  }
}
