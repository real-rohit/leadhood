/**
 * The org's demand vocabulary (missing-demand.util.ts): the words that say WHAT a product is, read
 * from the org's own product categories and their aliases — never from a built-in list. Plain
 * function over a drizzle handle (or DatabaseService) with a short in-memory cache; fails open to the
 * default (language fillers + colours only).
 */
import { and, eq, isNull } from 'drizzle-orm';
import type { DatabaseService } from '../../core/database/database.service.js';
import { productCategories } from '../../core/database/schema/products.js';
import {
  DEFAULT_DEMAND_VOCABULARY,
  buildDemandVocabulary,
  type DemandVocabulary,
} from './missing-demand.util.js';

type Db = DatabaseService['db'];
type DbLike = Pick<DatabaseService, 'db'> | Db | null | undefined;

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, { vocab: DemandVocabulary; at: number }>();

function resolveDb(dbLike: DbLike): Db | null {
  if (!dbLike) return null;
  if (typeof (dbLike as Db).select === 'function') return dbLike as Db;
  const inner = (dbLike as Pick<DatabaseService, 'db'>).db;
  return inner && typeof (inner as Db).select === 'function' ? (inner as Db) : null;
}

/** Drop the cached vocabulary (after categories or aliases change). */
export function invalidateDemandVocabulary(organizationId?: string) {
  if (organizationId) cache.delete(organizationId);
  else cache.clear();
}

export async function loadDemandVocabulary(dbLike: DbLike, organizationId: string): Promise<DemandVocabulary> {
  const hit = cache.get(organizationId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.vocab;
  const db = resolveDb(dbLike);
  if (!db) return DEFAULT_DEMAND_VOCABULARY;
  try {
    const cats = await db
      .select({ name: productCategories.name, aliases: productCategories.aliases })
      .from(productCategories)
      .where(and(eq(productCategories.organizationId, organizationId), isNull(productCategories.deletedAt)));
    const categoryNames: unknown[] = [];
    for (const c of Array.isArray(cats) ? cats : []) {
      categoryNames.push(c.name);
      if (Array.isArray(c.aliases)) categoryNames.push(...c.aliases);
    }
    const vocab = buildDemandVocabulary({ categoryNames });
    cache.set(organizationId, { vocab, at: Date.now() });
    return vocab;
  } catch {
    return DEFAULT_DEMAND_VOCABULARY;
  }
}
