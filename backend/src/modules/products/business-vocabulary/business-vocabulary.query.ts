/**
 * Loads one org's business vocabulary (business-vocabulary.util.ts) from its own rows: product
 * categories and their aliases, catalog-knowledge names, aliases and fit-rule uses, and the units its
 * products use. Plain function over a drizzle handle (or DatabaseService) with a short per-org cache,
 * so hot paths (follow-up context, episodes) can call it per chat. Fails open to the empty vocabulary.
 */
import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import type { DatabaseService } from '../../../core/database/database.service.js';
import { productCategories, products } from '../../../core/database/schema/products.js';
import {
  catalogFitRules,
  catalogKnowledgeAliases,
  catalogKnowledgeEntries,
} from '../../../core/database/schema/catalog_knowledge.js';
import {
  EMPTY_BUSINESS_VOCABULARY,
  buildBusinessVocabulary,
  type BusinessVocabulary,
} from './business-vocabulary.util.js';

type Db = DatabaseService['db'];
type DbLike = Pick<DatabaseService, 'db'> | Db | null | undefined;

const CACHE_TTL_MS = 5 * 60_000;
const cache = new Map<string, { vocab: BusinessVocabulary; at: number }>();
const inflight = new Map<string, Promise<BusinessVocabulary>>();

function resolveDb(dbLike: DbLike): Db | null {
  if (!dbLike) return null;
  if (typeof (dbLike as Db).select === 'function') return dbLike as Db;
  const inner = (dbLike as Pick<DatabaseService, 'db'>).db;
  return inner && typeof (inner as Db).select === 'function' ? (inner as Db) : null;
}

/** Drop the cached vocabulary (after categories or catalog knowledge change). */
export function invalidateBusinessVocabulary(organizationId?: string) {
  if (organizationId) cache.delete(organizationId);
  else cache.clear();
}

interface CatalogKnowledgeWords {
  aliases: Array<{ alias: string; categoryId: string | null }>;
  entries: Array<{ name: string }>;
  rules: Array<{ useCase: string }>;
}

async function readCatalogKnowledge(db: Db, org: string): Promise<CatalogKnowledgeWords> {
  try {
    return await (db as any).transaction(async (tx: Db) => {
      await tx.execute(sql`select set_config('app.current_org_id', ${org}, true)`);
      const aliases = await tx
        .select({ alias: catalogKnowledgeAliases.alias, categoryId: catalogKnowledgeAliases.targetCategoryId })
        .from(catalogKnowledgeAliases)
        .where(and(eq(catalogKnowledgeAliases.organizationId, org), ne(catalogKnowledgeAliases.status, 'rejected')));
      const entries = await tx
        .select({ name: catalogKnowledgeEntries.name })
        .from(catalogKnowledgeEntries)
        .where(and(eq(catalogKnowledgeEntries.organizationId, org), ne(catalogKnowledgeEntries.status, 'rejected')));
      const rules = await tx
        .select({ useCase: catalogFitRules.useCase })
        .from(catalogFitRules)
        .where(and(eq(catalogFitRules.organizationId, org), ne(catalogFitRules.status, 'rejected')));
      return { aliases, entries, rules };
    });
  } catch {
    // No catalog-knowledge tables yet (older database): categories and units still count.
    return { aliases: [], entries: [], rules: [] };
  }
}

export async function loadBusinessVocabulary(
  dbLike: DbLike,
  organizationId: string | null | undefined,
): Promise<BusinessVocabulary> {
  if (!organizationId) return EMPTY_BUSINESS_VOCABULARY;
  const hit = cache.get(organizationId);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.vocab;
  const running = inflight.get(organizationId);
  if (running) return running;
  const db = resolveDb(dbLike);
  if (!db) return EMPTY_BUSINESS_VOCABULARY;
  const p = (async () => {
    try {
      const org = organizationId;
      // Catalog-knowledge tables have row-level security: read them with this org's setting.
      const [cats, units, ck] = await Promise.all([
        db
          .select({ id: productCategories.id, name: productCategories.name, aliases: productCategories.aliases })
          .from(productCategories)
          .where(and(eq(productCategories.organizationId, org), isNull(productCategories.deletedAt))),
        db
          .select({ unit: products.unit })
          .from(products)
          .where(and(eq(products.organizationId, org), isNull(products.deletedAt), sql`${products.unit} is not null`))
          .groupBy(products.unit),
        readCatalogKnowledge(db, org),
      ]);
      const { aliases, entries, rules } = ck;
      const catName = new Map(cats.map((c) => [c.id, c.name]));
      const vocab = buildBusinessVocabulary({
        categories: cats,
        categoryAliases: aliases
          .filter((a) => a.categoryId && catName.has(a.categoryId))
          .map((a) => ({ alias: a.alias, categoryName: catName.get(a.categoryId!) })),
        otherNames: [
          ...entries.map((e) => e.name),
          ...aliases.filter((a) => !a.categoryId).map((a) => a.alias),
        ],
        useCases: rules.map((r) => r.useCase),
        units: units.map((u) => u.unit),
      });
      cache.set(organizationId, { vocab, at: Date.now() });
      return vocab;
    } catch {
      return EMPTY_BUSINESS_VOCABULARY;
    } finally {
      inflight.delete(organizationId);
    }
  })();
  inflight.set(organizationId, p);
  return p;
}
