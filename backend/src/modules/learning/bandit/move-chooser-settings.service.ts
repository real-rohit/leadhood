import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/index.js';
import { definedOnly } from '../../../shared/utils/defined-only.util.js';
import {
  clearOrgModulesCache,
  orgModuleOn,
  orgSettingsCached,
} from '../../../shared/utils/org-modules-gate.util.js';
import { LEARNING_MODULE_KEY } from '../contracts.js';
import {
  MOVE_CHOOSER_LIMITS,
  resolveMoveChooserSettings,
  type MoveChooserActor,
  type MoveChooserNumericKey,
  type MoveChooserSettings,
} from './move-chooser.types.js';

export type MoveChooserSettingsPatch = Partial<
  Omit<MoveChooserSettings, 'enabledById'>
>;

export function isOwnerOrAdmin(role: string): boolean {
  const r = String(role || '').toLowerCase();
  return r === 'owner' || r === 'admin' || r === 'super_admin';
}

/** Only a person who is the owner or an admin (never an AI caller, never the job). */
export function assertPersonOwnerOrAdmin(actor: MoveChooserActor) {
  if (actor.kind === 'ai' || actor.kind === 'system' || !actor.userId)
    throw new ForbiddenException(
      'Only a person can change how the AI chooses between approaches.',
    );
  if (!isOwnerOrAdmin(actor.role))
    throw new ForbiddenException(
      'Only an owner or admin can change how the AI chooses between approaches.',
    );
}

/** One fixed English sentence per setting (scanned for translation; no ${…} inside). */
function throwRangeError(key: MoveChooserNumericKey): never {
  switch (key) {
    case 'explorationCapPercent':
      throw new BadRequestException(
        'The exploration limit must be a whole number from 0 to 50 percent',
      );
    case 'halfLifeDays':
      throw new BadRequestException(
        'The half-life must be a whole number of days from 7 to 365',
      );
    case 'minPerArm':
      throw new BadRequestException(
        'The minimum chats per approach must be a whole number from 5 to 500',
      );
    case 'pauseAfterHarms':
      throw new BadRequestException(
        'The pause threshold must be a whole number from 1 to 50',
      );
    case 'fastWindowHours':
      throw new BadRequestException(
        'The fast result window must be a whole number of hours from 6 to 168',
      );
    case 'slowWindowDays':
      throw new BadRequestException(
        'The slow result window must be a whole number of days from 3 to 120',
      );
  }
}

/**
 * organizations.settings.moveChooser: the chooser's own switch (off by default) and its numbers.
 * Readable always; changed by an owner or admin, a person only. The chooser works only while the
 * learning switch (learningV3) is also on.
 */
@Injectable()
export class MoveChooserSettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(
    organizationId: string,
  ): Promise<MoveChooserSettings & { learningOn: boolean; active: boolean }> {
    const settings = await orgSettingsCached(this.database.db, organizationId);
    const s = resolveMoveChooserSettings(settings?.moveChooser);
    const learningOn = await orgModuleOn(
      this.database.db,
      organizationId,
      LEARNING_MODULE_KEY,
    );
    return { ...s, learningOn, active: learningOn && s.enabled };
  }

  async update(actor: MoveChooserActor, patch: MoveChooserSettingsPatch) {
    assertPersonOwnerOrAdmin(actor);
    const given = definedOnly(patch as Record<string, unknown>);
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    if (given.enabled !== undefined && typeof given.enabled !== 'boolean')
      throw new BadRequestException('enabled must be true or false');
    for (const key of Object.keys(
      MOVE_CHOOSER_LIMITS,
    ) as MoveChooserNumericKey[]) {
      if (given[key] === undefined) continue;
      const n = Number(given[key]);
      const [lo, hi] = MOVE_CHOOSER_LIMITS[key];
      if (!Number.isInteger(n) || n < lo || n > hi) throwRangeError(key);
    }
    if (given.enabled === true) {
      const learningOn = await orgModuleOn(
        this.database.db,
        actor.organizationId,
        LEARNING_MODULE_KEY,
      );
      if (!learningOn)
        throw new ForbiddenException(
          'AI training is not switched on for this business yet. A Leadhood admin can switch it on.',
        );
    }
    const current = await this.get(actor.organizationId);
    const base: Record<string, unknown> = { ...current };
    delete base.learningOn;
    delete base.active;
    const next = resolveMoveChooserSettings({ ...base, ...given });
    if (given.enabled === true && !current.enabled)
      next.enabledById = actor.userId;
    if (given.enabled === false) next.enabledById = null;
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{moveChooser}', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, actor.organizationId));
    clearOrgModulesCache(actor.organizationId);
    return this.get(actor.organizationId);
  }
}
