import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../../core/database/database.service.js';
import { orgSettingsCached } from '../../shared/utils/org-modules-gate.util.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { AI_EMPLOYEES_V2_FLAG } from './contracts.js';

/** Is AI Employees v2 switched on for this org (Super Admin → Organization → Modules)? */
@Injectable()
export class AiEmployeesV2FlagService {
  constructor(private readonly database: DatabaseService) {}

  /** Fails closed: a failed settings read counts as off (unlike `orgModuleOn`, which counts as on). */
  async isOn(organizationId: string | null | undefined): Promise<boolean> {
    if (!organizationId) return false;
    try {
      return isModuleOn(
        await orgSettingsCached(this.database.db, organizationId),
        AI_EMPLOYEES_V2_FLAG,
      );
    } catch {
      return false;
    }
  }
}
