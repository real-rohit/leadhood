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
  LEDGER_RETENTION_MAX,
  LEDGER_RETENTION_MIN,
  resolveLedgerSettings,
  type LedgerSettings,
} from './contracts.js';

export type LedgerSettingsPatch = Partial<LedgerSettings>;

/** Owner / admin only (the same people who change AI settings). */
export function assertCanManageLedger(role: string | null | undefined) {
  if (!['owner', 'admin', 'super_admin'].includes(String(role || ''))) {
    throw new ForbiddenException(
      'Only an owner or admin can change the experience log settings',
    );
  }
}

/** organizations.settings.ledger: on / off, retention months, archive job switch. */
@Injectable()
export class LedgerSettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(organizationId: string): Promise<LedgerSettings> {
    const settings = await orgSettingsCached(this.database.db, organizationId);
    return resolveLedgerSettings(settings?.ledger);
  }

  /** Partial update: only the keys given change (definedOnly, never a spread of the DTO). */
  async update(
    organizationId: string,
    role: string,
    patch: LedgerSettingsPatch,
  ): Promise<LedgerSettings> {
    assertCanManageLedger(role);
    const given = definedOnly(patch);
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    if (
      given.retentionMonths !== undefined &&
      (!Number.isInteger(given.retentionMonths) ||
        given.retentionMonths < LEDGER_RETENTION_MIN ||
        given.retentionMonths > LEDGER_RETENTION_MAX)
    ) {
      throw new BadRequestException(
        'Retention must be a whole number of months from 6 to 120',
      );
    }
    const current = await this.get(organizationId);
    const next = resolveLedgerSettings({ ...current, ...given });
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{ledger}', coalesce(${organizations.settings}->'ledger', '{}'::jsonb) || ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.get(organizationId);
  }
}
