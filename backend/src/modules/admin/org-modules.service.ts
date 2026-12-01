import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { withCostingStart } from '../operations/costing/ops-costing.util.js';
import { clearOrgModulesCache } from '../../shared/utils/org-modules-gate.util.js';
import {
  ORG_MODULES,
  WORKSPACE_TYPES,
  moduleState,
  orgModule,
  workspaceTypeOf,
  type WorkspaceType,
} from './org-modules.registry.js';

const SAFE_TABLE = /^[a-z_]+$/;

/** Super Admin: per-organization module switches (organizations.settings.enabledModules) and workspace type. */
@Injectable()
export class OrgModulesService {
  constructor(private readonly db: DatabaseService) {}

  private async settings(orgId: string): Promise<Record<string, unknown>> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    if (!org) throw new NotFoundException('Organization not found');
    return (org.settings ?? {}) as Record<string, unknown>;
  }

  private view(
    settings: Record<string, unknown>,
    modules: Record<string, unknown>,
    records?: Record<string, number>,
  ) {
    const type = workspaceTypeOf(settings);
    return {
      workspaceType: type,
      modules: ORG_MODULES.map((m) => {
        const { dataTables: _d, ...state } = moduleState(
          m,
          modules,
          undefined,
          type,
        );
        return records ? { ...state, records: records[m.key] ?? 0 } : state;
      }),
    };
  }

  /** Rows each area holds for the org, so the switches page can warn before turning one off. */
  private async recordCounts(orgId: string): Promise<Record<string, number>> {
    const out: Record<string, number> = {};
    for (const m of ORG_MODULES) {
      let total = 0;
      for (const table of m.dataTables ?? []) {
        if (!SAFE_TABLE.test(table)) continue;
        try {
          const res: any = await this.db.db.execute(
            sql`SELECT count(*)::int AS n FROM ${sql.identifier(table)} WHERE organization_id = ${orgId}`,
          );
          const rows = Array.isArray(res) ? res : (res?.rows ?? []);
          total += Number(rows[0]?.n ?? 0);
        } catch {
          /* table missing on this DB: no warning */
        }
      }
      if (total) out[m.key] = total;
    }
    return out;
  }

  async list(orgId: string, opts: { withRecords?: boolean } = {}) {
    const settings = await this.settings(orgId);
    const modules = (settings.enabledModules ?? {}) as Record<string, unknown>;
    return this.view(
      settings,
      modules,
      opts.withRecords === false ? undefined : await this.recordCounts(orgId),
    );
  }

  /** `true` / `false` sets a module; `null` puts it back to its default. Unknown keys are refused. */
  async update(orgId: string, changes: Record<string, boolean | null>) {
    const unknown = Object.keys(changes).filter((k) => !orgModule(k));
    if (unknown.length)
      throw new BadRequestException(`Unknown module: ${unknown.join(', ')}`);
    for (const [k, v] of Object.entries(changes)) {
      if (v !== null && typeof v !== 'boolean')
        throw new BadRequestException(`${k} must be true, false or null`);
    }
    const prev = await this.settings(orgId);
    const modules = {
      ...((prev.enabledModules ?? {}) as Record<string, unknown>),
    };
    for (const [k, v] of Object.entries(changes)) {
      if (v === null) delete modules[k];
      else modules[k] = v;
    }
    // Operations costing remembers the day it was first turned on.
    const next = withCostingStart(
      { ...prev, enabledModules: modules },
      new Date(),
    );
    await this.db.db
      .update(organizations)
      .set({ settings: next, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    clearOrgModulesCache(orgId);
    return this.view(next, modules);
  }

  /**
   * Workspace type picks the module preset (each module without its own setting follows the new
   * type's default), the AI persona and the default pages. Module settings made by hand stay.
   */
  async setWorkspaceType(orgId: string, type: WorkspaceType) {
    if (!(WORKSPACE_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(
        `workspaceType must be one of: ${WORKSPACE_TYPES.join(', ')}`,
      );
    }
    const prev = await this.settings(orgId);
    const next: Record<string, unknown> = { ...prev };
    if (type === 'business') delete next.workspaceType;
    else next.workspaceType = type;
    await this.db.db
      .update(organizations)
      .set({ settings: next, updatedAt: new Date() })
      .where(eq(organizations.id, orgId));
    clearOrgModulesCache(orgId);
    return this.view(
      next,
      (next.enabledModules ?? {}) as Record<string, unknown>,
    );
  }
}
