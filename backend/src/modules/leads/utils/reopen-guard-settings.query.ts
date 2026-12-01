import { and, eq, isNull } from 'drizzle-orm';
import type { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import {
  productCategories,
  products,
} from '../../../core/database/schema/products.js';
import {
  buildRequirementWordSeed,
  mergeReopenGuardPatch,
  resolveReopenGuardSettings,
  type ReopenGuardSettings,
} from './closed-deal-reopen-guard.util.js';

type Db = DatabaseService['db'];

/** Most product names read for the requirement seed (catalog words, not a full scan). */
const SEED_PRODUCT_LIMIT = 3000;

async function aiSettingsOf(
  db: Db,
  organizationId: string,
): Promise<Record<string, unknown>> {
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const settings = (org?.settings as Record<string, unknown> | null) || {};
  return (settings.aiSettings as Record<string, unknown> | null) || {};
}

/** The org's own words for the starting requirement list: business industry, categories, products. */
async function requirementSeed(
  db: Db,
  organizationId: string,
): Promise<string[]> {
  const [profile] = await db
    .select({ industry: businessProfiles.industry })
    .from(businessProfiles)
    .where(eq(businessProfiles.organizationId, organizationId))
    .limit(1);
  const categories = await db
    .select({ name: productCategories.name })
    .from(productCategories)
    .where(
      and(
        eq(productCategories.organizationId, organizationId),
        isNull(productCategories.deletedAt),
      ),
    );
  const productRows = await db
    .select({ name: products.name })
    .from(products)
    .where(
      and(
        eq(products.organizationId, organizationId),
        eq(products.isActive, true),
        isNull(products.deletedAt),
      ),
    )
    .limit(SEED_PRODUCT_LIMIT);
  return buildRequirementWordSeed({
    industry: profile?.industry,
    categoryNames: categories.map((c) => c.name),
    productNames: productRows.map((p) => p.name),
  });
}

/**
 * Reopen-guard settings (organizations.settings.aiSettings.reopenGuard). An org that never saved
 * its own requirement list gets one built from its catalog each time (so new products count).
 */
export async function loadReopenGuardSettings(
  db: Db,
  organizationId: string,
): Promise<ReopenGuardSettings> {
  const raw = (await aiSettingsOf(db, organizationId)).reopenGuard as
    Record<string, unknown> | undefined;
  const needsSeed =
    !Array.isArray(raw?.requirementWords) && raw?.enabled !== false;
  const seed = needsSeed
    ? await requirementSeed(db, organizationId)
    : undefined;
  return resolveReopenGuardSettings(raw, seed);
}

/** Merge a patch into aiSettings.reopenGuard and return the resolved settings. */
export async function saveReopenGuardSettings(
  db: Db,
  organizationId: string,
  patch: Parameters<typeof mergeReopenGuardPatch>[1],
): Promise<ReopenGuardSettings> {
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const settings = (org?.settings as Record<string, unknown> | null) || {};
  const aiSettings =
    (settings.aiSettings as Record<string, unknown> | null) || {};
  const reopenGuard = mergeReopenGuardPatch(aiSettings.reopenGuard, patch);
  await db
    .update(organizations)
    .set({
      settings: {
        ...settings,
        aiSettings: { ...aiSettings, reopenGuard },
      } as any,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, organizationId));
  return loadReopenGuardSettings(db, organizationId);
}
