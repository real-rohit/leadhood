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
  orgSettingsCached,
} from '../../shared/utils/org-modules-gate.util.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import {
  DEFAULT_EPISODE_SETTINGS,
  EPISODE_SETTING_LIMITS,
  EPISODES_FLAG,
  type EpisodeSettings,
} from './contracts.js';

/** Stored JSON → full settings (unknown keys dropped, numbers clamped to their limits). */
export function resolveEpisodeSettings(raw: unknown): EpisodeSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const out: EpisodeSettings = { ...DEFAULT_EPISODE_SETTINGS };
  for (const k of Object.keys(
    DEFAULT_EPISODE_SETTINGS,
  ) as (keyof EpisodeSettings)[]) {
    const v = r[k];
    if (typeof DEFAULT_EPISODE_SETTINGS[k] === 'boolean') {
      if (typeof v === 'boolean') (out as any)[k] = v;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      const lim = (
        EPISODE_SETTING_LIMITS as Record<string, readonly [number, number]>
      )[k];
      (out as any)[k] = lim
        ? Math.min(lim[1], Math.max(lim[0], Math.round(v)))
        : Math.round(v);
    }
  }
  return out;
}

export function assertCanManageEpisodes(role: string | null | undefined) {
  if (!['owner', 'admin', 'super_admin'].includes(String(role || ''))) {
    throw new ForbiddenException(
      'Only an owner or admin can change these settings',
    );
  }
}

/**
 * organizations.settings.episodes (job switches, hours, quiet threshold, sample size) plus the org
 * module switch episodesV3. Nothing in this package runs while the module is off.
 */
@Injectable()
export class EpisodeSettingsService {
  constructor(private readonly database: DatabaseService) {}

  /** Module on for this org. A read failure counts as off (background jobs must not run by mistake). */
  async moduleOn(organizationId: string): Promise<boolean> {
    try {
      return isModuleOn(
        await orgSettingsCached(this.database.db, organizationId),
        EPISODES_FLAG,
      );
    } catch {
      return false;
    }
  }

  async get(
    organizationId: string,
  ): Promise<EpisodeSettings & { moduleOn: boolean }> {
    const settings = await orgSettingsCached(this.database.db, organizationId);
    return {
      ...resolveEpisodeSettings(settings?.episodes),
      moduleOn: isModuleOn(settings, EPISODES_FLAG),
    };
  }

  /** Partial update: only the keys given change (definedOnly, never a spread of the DTO). */
  async update(
    organizationId: string,
    role: string,
    patch: Partial<EpisodeSettings>,
  ) {
    assertCanManageEpisodes(role);
    const given = definedOnly(patch) as Partial<EpisodeSettings>;
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    for (const [k, lim] of Object.entries(EPISODE_SETTING_LIMITS)) {
      const v = (given as Record<string, unknown>)[k];
      if (
        v !== undefined &&
        (!Number.isInteger(v) ||
          (v as number) < lim[0] ||
          (v as number) > lim[1])
      ) {
        throw new BadRequestException('A setting is outside its allowed range');
      }
    }
    const current: Partial<EpisodeSettings> & { moduleOn?: boolean } =
      await this.get(organizationId);
    delete current.moduleOn;
    const next = resolveEpisodeSettings({ ...current, ...given });
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{episodes}', coalesce(${organizations.settings}->'episodes', '{}'::jsonb) || ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.get(organizationId);
  }
}
