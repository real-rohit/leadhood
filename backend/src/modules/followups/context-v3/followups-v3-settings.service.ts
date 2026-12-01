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
  orgSettingsCached,
} from '../../../shared/utils/org-modules-gate.util.js';
import {
  DEFAULT_FOLLOWUPS_V3_SETTINGS,
  FOLLOWUPS_V3_LIMITS,
  featureOn,
  type FollowupsV3Feature,
  type FollowupsV3Settings,
} from './contracts.js';

/** Stored JSON → full settings (unknown keys dropped, numbers clamped). */
export function resolveFollowupsV3Settings(raw: unknown): FollowupsV3Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<
    string,
    unknown
  >;
  const out: FollowupsV3Settings = { ...DEFAULT_FOLLOWUPS_V3_SETTINGS };
  for (const k of Object.keys(
    DEFAULT_FOLLOWUPS_V3_SETTINGS,
  ) as (keyof FollowupsV3Settings)[]) {
    const v = r[k];
    if (typeof DEFAULT_FOLLOWUPS_V3_SETTINGS[k] === 'boolean') {
      if (typeof v === 'boolean') (out as any)[k] = v;
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      const lim = (
        FOLLOWUPS_V3_LIMITS as Record<string, readonly [number, number]>
      )[k];
      (out as any)[k] = lim
        ? Math.min(lim[1], Math.max(lim[0], Math.round(v)))
        : Math.round(v);
    }
  }
  return out;
}

export function assertOwnerOrAdmin(role: string | null | undefined) {
  if (!['owner', 'admin', 'super_admin'].includes(String(role || ''))) {
    throw new ForbiddenException(
      'Only an owner or admin can change these settings',
    );
  }
}

/** organizations.settings.followupsV3. Off by default: with it off, follow-ups and hand-overs run as today. */
@Injectable()
export class FollowupsV3SettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(organizationId: string): Promise<FollowupsV3Settings> {
    try {
      const s = await orgSettingsCached(this.database.db, organizationId);
      return resolveFollowupsV3Settings((s as any)?.followupsV3);
    } catch {
      // A read failure counts as off: nothing new may run by mistake.
      return { ...DEFAULT_FOLLOWUPS_V3_SETTINGS };
    }
  }

  async on(
    organizationId: string,
    feature: FollowupsV3Feature,
  ): Promise<boolean> {
    return featureOn(await this.get(organizationId), feature);
  }

  /** Partial update (definedOnly, never a spread of the DTO). */
  async update(
    organizationId: string,
    role: string,
    patch: Partial<FollowupsV3Settings>,
  ) {
    assertOwnerOrAdmin(role);
    const given = definedOnly(patch) as Partial<FollowupsV3Settings>;
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    for (const [k, v] of Object.entries(given)) {
      if (!(k in DEFAULT_FOLLOWUPS_V3_SETTINGS))
        throw new BadRequestException('Unknown setting');
      const lim = (
        FOLLOWUPS_V3_LIMITS as Record<string, readonly [number, number]>
      )[k];
      if (
        lim &&
        (!Number.isInteger(v) ||
          (v as number) < lim[0] ||
          (v as number) > lim[1])
      ) {
        throw new BadRequestException('A setting is outside its allowed range');
      }
      if (!lim && typeof v !== 'boolean')
        throw new BadRequestException('A setting is outside its allowed range');
    }
    const next = resolveFollowupsV3Settings({
      ...(await this.get(organizationId)),
      ...given,
    });
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{followupsV3}', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.get(organizationId);
  }
}
