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
import {
  DQ_ADMIN_ROLES,
  LOOKBACK_MAX,
  LOOKBACK_MIN,
  MAX_ITEMS_MAX,
  MAX_ITEMS_MIN,
  resolveDqSettings,
  type DataQualitySettings,
} from './contracts.js';

export type DqSettingsPatch = Partial<
  Omit<DataQualitySettings, 'structuringSources'>
> & {
  structuringSources?: Partial<DataQualitySettings['structuringSources']>;
};

/** organizations.settings.dataQuality. Everything is off by default; owner / admin change it. */
@Injectable()
export class DqSettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(organizationId: string): Promise<DataQualitySettings> {
    let raw: unknown;
    try {
      raw = (await orgSettingsCached(this.database.db, organizationId))
        ?.dataQuality;
    } catch {
      raw = undefined;
    }
    return resolveDqSettings(raw);
  }

  async update(
    organizationId: string,
    role: string,
    patch: DqSettingsPatch,
  ): Promise<DataQualitySettings> {
    if (!DQ_ADMIN_ROLES.includes(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change data health settings',
      );
    const given = definedOnly(
      patch as Record<string, unknown>,
    ) as DqSettingsPatch;
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    const days = given.structuringLookbackDays;
    if (
      days !== undefined &&
      (!Number.isInteger(days) || days < LOOKBACK_MIN || days > LOOKBACK_MAX)
    )
      throw new BadRequestException(
        'The look-back must be a whole number of days from 1 to 30',
      );
    const max = given.structuringMaxItems;
    if (
      max !== undefined &&
      (!Number.isInteger(max) || max < MAX_ITEMS_MIN || max > MAX_ITEMS_MAX)
    )
      throw new BadRequestException(
        'The most texts per run must be a whole number from 10 to 2000',
      );
    const current = await this.get(organizationId);
    const next = resolveDqSettings({
      ...current,
      ...given,
      structuringSources: {
        ...current.structuringSources,
        ...definedOnly(
          (given.structuringSources ?? {}) as Record<string, unknown>,
        ),
      },
    });
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{dataQuality}', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.get(organizationId);
  }

  /** Orgs that switched a nightly job on (for the scheduler). */
  async orgsWith(
    flag: 'structuringJob' | 'resolverNightly',
  ): Promise<string[]> {
    const rows = await this.database.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(
        sql`(${organizations.settings}->'dataQuality'->>${flag})::boolean IS TRUE`,
      );
    return rows.map((r) => r.id);
  }
}
