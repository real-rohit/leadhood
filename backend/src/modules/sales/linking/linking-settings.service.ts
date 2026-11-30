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
import { SalesSettingsService } from '../sales-settings.service.js';
import {
  resolveLinkingSettings,
  type SaleLinkingSettings,
} from './linking.contracts.js';

const ADMIN_ROLES = ['owner', 'admin', 'super_admin'];

/**
 * organizations.settings.salesLinking: confidence thresholds, AI tie-break, group questions.
 * Everyone reads; owner / admin change. Linking runs only while the sales ledger module is on.
 */
@Injectable()
export class SaleLinkingSettingsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly sales: SalesSettingsService,
  ) {}

  moduleOn(organizationId: string) {
    return this.sales.moduleOn(organizationId);
  }

  async get(
    organizationId: string,
  ): Promise<SaleLinkingSettings & { moduleOn: boolean }> {
    let raw: unknown;
    try {
      raw = (await orgSettingsCached(this.database.db, organizationId))
        ?.salesLinking;
    } catch {
      raw = undefined;
    }
    return {
      ...resolveLinkingSettings(raw),
      moduleOn: await this.moduleOn(organizationId),
    };
  }

  async update(
    organizationId: string,
    role: string,
    patch: Partial<SaleLinkingSettings>,
  ) {
    if (!ADMIN_ROLES.includes(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change sales settings',
      );
    const given = definedOnly(patch);
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    for (const k of ['autoLinkAt', 'suggestAt', 'autoLinkMargin'] as const) {
      const v = given[k];
      if (v !== undefined && (typeof v !== 'number' || v < 0 || v > 1))
        throw new BadRequestException(
          'Confidence settings must be numbers from 0 to 1',
        );
    }
    const current = await this.get(organizationId);
    const { moduleOn: _ignored, ...cur } = current;
    const next = resolveLinkingSettings({ ...cur, ...given });
    if (next.suggestAt > next.autoLinkAt)
      throw new BadRequestException(
        'The "likely match" level cannot be above the "link by itself" level',
      );
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{salesLinking}', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.get(organizationId);
  }
}
