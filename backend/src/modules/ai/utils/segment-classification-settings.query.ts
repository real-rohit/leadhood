import { eq } from 'drizzle-orm';
import type { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  effectiveThresholds,
  mergeSegmentClassificationSettings,
  resolveSegmentClassificationSettings,
  type EffectiveThresholds,
  type SegmentClassificationPatch,
  type SegmentClassificationSettings,
} from './segment-classification-settings.util.js';

type Db = DatabaseService['db'];

export type SegmentClassificationSettingsView = SegmentClassificationSettings & {
  effective: EffectiveThresholds;
};

async function orgSettings(db: Db, organizationId: string) {
  const [org] = await db
    .select({ settings: organizations.settings })
    .from(organizations)
    .where(eq(organizations.id, organizationId))
    .limit(1);
  const settings = (org?.settings as Record<string, unknown> | null) || {};
  const aiSettings = (settings.aiSettings as Record<string, unknown> | null) || {};
  return { settings, aiSettings };
}

/** Customer type classification settings + the thresholds in force (aiSettings.segmentClassification). */
export async function loadSegmentClassificationSettings(
  db: Db,
  organizationId: string,
): Promise<SegmentClassificationSettingsView> {
  const { aiSettings } = await orgSettings(db, organizationId);
  return { ...resolveSegmentClassificationSettings(aiSettings), effective: effectiveThresholds(aiSettings) };
}

/** Merge a patch (only the fields sent change) and return the same shape as load. */
export async function saveSegmentClassificationSettings(
  db: Db,
  organizationId: string,
  patch: SegmentClassificationPatch,
): Promise<SegmentClassificationSettingsView> {
  const { settings, aiSettings } = await orgSettings(db, organizationId);
  const merged = mergeSegmentClassificationSettings(
    (aiSettings.segmentClassification as Record<string, unknown> | null) ?? null,
    patch,
  );
  const nextAi = { ...aiSettings, segmentClassification: merged };
  await db
    .update(organizations)
    .set({ settings: { ...settings, aiSettings: nextAi } as any, updatedAt: new Date() })
    .where(eq(organizations.id, organizationId));
  return { ...merged, effective: effectiveThresholds(nextAi) };
}
