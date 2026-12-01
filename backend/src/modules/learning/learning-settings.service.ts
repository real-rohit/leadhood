import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import {
  clearOrgModulesCache,
  orgModuleOn,
  orgSettingsCached,
} from '../../shared/utils/org-modules-gate.util.js';
import {
  LEARNING_MODULE_KEY,
  PLAYBOOK_CAP_MAX,
  PLAYBOOK_CAP_MIN,
  resolveLearningSettings,
  type LearningActor,
  type LearningSettings,
} from './contracts.js';
import { logLearningChange } from './learning-db.util.js';
import { isOwner } from './learning-rules.util.js';

export type LearningSettingsPatch = {
  tier2Approvers?: 'owner' | 'owner_admin';
  tier1AutoApply?: boolean;
  playbookCap?: number;
  crossBusinessLearning?: boolean;
};

/**
 * organizations.settings.learning: who approves tier 2, tier 1 auto-apply, playbook cap, cross-business
 * learning. The owner changes them (they decide who approves what). Readable while the module is off.
 */
@Injectable()
export class LearningSettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(
    organizationId: string,
  ): Promise<LearningSettings & { moduleOn: boolean }> {
    const settings = await orgSettingsCached(this.database.db, organizationId);
    return {
      ...resolveLearningSettings(settings?.learning),
      moduleOn: await orgModuleOn(
        this.database.db,
        organizationId,
        LEARNING_MODULE_KEY,
      ),
    };
  }

  async update(actor: LearningActor, patch: LearningSettingsPatch) {
    if (actor.kind === 'ai' || !isOwner(actor.role))
      throw new ForbiddenException(
        'Only the owner can change who approves what the AI learns',
      );
    const given = definedOnly(patch);
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    if (given.crossBusinessLearning === true)
      throw new BadRequestException(
        'Learning from other businesses is not available. Each business learns only from its own chats.',
      );
    if (
      given.tier2Approvers !== undefined &&
      given.tier2Approvers !== 'owner' &&
      given.tier2Approvers !== 'owner_admin'
    )
      throw new BadRequestException('Approvers must be owner or owner_admin');
    if (
      given.playbookCap !== undefined &&
      (!Number.isInteger(given.playbookCap) ||
        given.playbookCap < PLAYBOOK_CAP_MIN ||
        given.playbookCap > PLAYBOOK_CAP_MAX)
    )
      throw new BadRequestException(
        'The playbook limit must be a whole number from 5 to 200',
      );
    const current = await this.get(actor.organizationId);
    const base: Partial<typeof current> = { ...current };
    delete base.moduleOn;
    const next = resolveLearningSettings({ ...base, ...given });
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{learning}', coalesce(${organizations.settings}->'learning', '{}'::jsonb) || ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, actor.organizationId));
    clearOrgModulesCache(actor.organizationId);
    await logLearningChange(this.database.db, actor, {
      action: 'settings_updated',
      resource: 'learning_settings',
      resourceId: actor.organizationId,
      details: { ...next },
    });
    return this.get(actor.organizationId);
  }
}
