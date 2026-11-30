import { eq } from 'drizzle-orm';
import type { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import {
  mergeRuleImprovementPatch,
  resolveRuleImprovementSettings,
  type RuleImprovementPatch,
  type RuleImprovementSettings,
} from './rule-improvement.util.js';

type Db = DatabaseService['db'];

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

/** Rule budget + auto-approve (organizations.settings.aiSettings.maxCoreRules / .ruleAutoApprove). */
export async function loadRuleImprovementSettings(
  db: Db,
  organizationId: string,
): Promise<RuleImprovementSettings> {
  return resolveRuleImprovementSettings((await orgSettings(db, organizationId)).aiSettings);
}

/** Merge a patch (only the fields sent change) and return the resolved settings. */
export async function saveRuleImprovementSettings(
  db: Db,
  organizationId: string,
  patch: RuleImprovementPatch,
): Promise<RuleImprovementSettings> {
  const { settings, aiSettings } = await orgSettings(db, organizationId);
  const merged = mergeRuleImprovementPatch(aiSettings, patch);
  await db
    .update(organizations)
    .set({
      settings: { ...settings, aiSettings: { ...aiSettings, ...merged } } as any,
      updatedAt: new Date(),
    })
    .where(eq(organizations.id, organizationId));
  return merged;
}
