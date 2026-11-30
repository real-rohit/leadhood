import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import {
  clearOrgModulesCache,
  orgSettingsCached,
} from '../../shared/utils/org-modules-gate.util.js';
import {
  REPEAT_GAP_MAX,
  REPEAT_GAP_MIN,
  SALES_MODULE_KEY,
  WON_NOTICE_CHANNELS,
  WON_NOTICE_TO,
  resolveSalesSettings,
  type SalesSettings,
} from './contracts.js';
import {
  SALES_VALUE_SETTINGS_KEY,
  resolveSalesValueSettings,
  type SalesValueSettings,
} from './value/contracts.js';

export type SalesSettingsPatch = Partial<SalesSettings> & {
  moduleOn?: boolean;
};

const ADMIN_ROLES = ['owner', 'admin', 'super_admin'];

/**
 * organizations.settings.sales (auto-Won, repeat-sale gap, currency) and the org module switch
 * `salesLedger`. Readable by everyone; owner / admin change it (owner question 12: auto-Won is off).
 */
@Injectable()
export class SalesSettingsService {
  constructor(private readonly database: DatabaseService) {}

  /** Module on for this org? Unlike orgModuleOn, a failed read counts as OFF (the module is default off). */
  async moduleOn(organizationId: string): Promise<boolean> {
    try {
      return isModuleOn(
        await orgSettingsCached(this.database.db, organizationId),
        SALES_MODULE_KEY,
      );
    } catch {
      return false;
    }
  }

  async get(
    organizationId: string,
  ): Promise<SalesSettings & { moduleOn: boolean }> {
    let raw: unknown;
    try {
      raw = (await orgSettingsCached(this.database.db, organizationId))?.sales;
    } catch {
      raw = undefined;
    }
    return {
      ...resolveSalesSettings(raw),
      moduleOn: await this.moduleOn(organizationId),
    };
  }

  /** S3 sale-value settings (`settings.salesValue`): estimates, group question, reminder, currency. */
  async valueSettings(organizationId: string): Promise<SalesValueSettings> {
    try {
      return resolveSalesValueSettings(
        (await orgSettingsCached(this.database.db, organizationId))?.[
          SALES_VALUE_SETTINGS_KEY
        ],
      );
    } catch {
      return resolveSalesValueSettings(undefined);
    }
  }

  async update(
    organizationId: string,
    role: string,
    patch: SalesSettingsPatch,
  ) {
    if (!ADMIN_ROLES.includes(role))
      throw new ForbiddenException(
        'Only the owner or an admin can change sales settings',
      );
    const given = definedOnly(patch);
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    if (
      given.repeatSaleGapDays !== undefined &&
      (!Number.isInteger(given.repeatSaleGapDays) ||
        given.repeatSaleGapDays < REPEAT_GAP_MIN ||
        given.repeatSaleGapDays > REPEAT_GAP_MAX)
    )
      throw new BadRequestException(
        'The repeat sale gap must be a whole number of days from 1 to 365',
      );
    if (
      given.defaultCurrency !== undefined &&
      !/^[A-Z]{3}$/.test(String(given.defaultCurrency))
    )
      throw new BadRequestException(
        'Currency must be a three-letter code such as INR',
      );
    if (
      given.wonNoticeTo !== undefined &&
      !(WON_NOTICE_TO as readonly string[]).includes(given.wonNoticeTo)
    )
      throw new BadRequestException(
        'Won notice recipients must be owner or owner_admins',
      );
    if (
      given.wonNoticeChannel !== undefined &&
      !(WON_NOTICE_CHANNELS as readonly string[]).includes(
        given.wonNoticeChannel,
      )
    )
      throw new BadRequestException(
        'Won notice channel must be inapp or inapp_whatsapp',
      );
    const { moduleOn, ...rest } = given;
    const current = await this.get(organizationId);
    const nextStored: Record<string, unknown> = {
      ...resolveSalesSettings({ ...current, ...rest }),
    };
    // When the switch goes on: writers and the reconcile job start from here, not from old records.
    if (moduleOn === true && !current.moduleOn)
      nextStored.enabledAt = new Date().toISOString();
    await this.database.db
      .update(organizations)
      .set({
        settings:
          moduleOn === undefined
            ? sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{sales}', coalesce(${organizations.settings}->'sales', '{}'::jsonb) || ${JSON.stringify(nextStored)}::jsonb)`
            : sql`jsonb_set(jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{sales}', coalesce(${organizations.settings}->'sales', '{}'::jsonb) || ${JSON.stringify(nextStored)}::jsonb), '{enabledModules}', coalesce(${organizations.settings}->'enabledModules', '{}'::jsonb) || ${JSON.stringify({ [SALES_MODULE_KEY]: moduleOn })}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.get(organizationId);
  }
}
