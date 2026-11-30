import type { DatabaseService } from '../../core/database/database.service.js';
import {
  leadStages,
  stageProgressionRules,
} from '../../core/database/schema/leads.js';
import { DEFAULT_PIPELINE_STAGES } from '../../modules/leads/utils/stage-slug.util.js';
import { buildDefaultProgressionRules } from '../../modules/leads/utils/stage-progression-seed.util.js';
import { seedStarterNurtureVocab } from '../../modules/nurture/starter-templates/seed-starter-nurture.util.js';
import { saveBusinessProfile } from './business-profile.util.js';

type Tx = Parameters<Parameters<DatabaseService['db']['transaction']>[0]>[0];

/**
 * Everything a brand-new org starts with: business profile (company name),
 * default pipeline stages + auto-move rules, starter nurture vocabulary.
 * Shared by self-registration and super-admin onboarding.
 */
export async function seedNewOrganization(
  tx: Tx,
  organizationId: string,
  companyName: string,
): Promise<void> {
  await saveBusinessProfile(tx, organizationId, { companyName });

  await tx.insert(leadStages).values(
    DEFAULT_PIPELINE_STAGES.map((stage) => ({
      ...stage,
      organizationId,
    })),
  );

  const slugSet = new Set(DEFAULT_PIPELINE_STAGES.map((s) => s.slug));
  const progressionRules = buildDefaultProgressionRules(slugSet);
  if (progressionRules.length > 0) {
    await tx.insert(stageProgressionRules).values(
      progressionRules.map((rule) => ({
        organizationId,
        toStageSlug: rule.toStageSlug,
        fromStageSlug: rule.fromStageSlug ?? null,
        trigger: rule.trigger,
        config: rule.config || {},
        minConfidence: rule.minConfidence ?? '0.75',
        priority: rule.priority,
        enabled: true,
        forwardOnly: true,
      })),
    );
  }

  await seedStarterNurtureVocab(tx, organizationId, {
    templateId: 'generic_retail',
  });
}
