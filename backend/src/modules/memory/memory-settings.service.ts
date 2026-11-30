import { ForbiddenException, Injectable } from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/index.js';
import { isModuleOn } from '../admin/org-modules.registry.js';
import { clearOrgModulesCache, orgSettingsCached } from '../../shared/utils/org-modules-gate.util.js';
import { definedOnly } from '../../shared/utils/defined-only.util.js';
import {
  AGENT_MEMORY_V2_FLAG,
  MEMORY_MODES,
  MEMORY_SURFACES,
  resolveMemorySettings,
  type MemoryMode,
  type MemorySettings,
  type MemorySurface,
} from './contracts.js';

export type MemorySettingsPatch = {
  mode?: MemoryMode;
  surfaces?: Partial<Record<MemorySurface, boolean>>;
  retentionDays?: number;
  reflect?: boolean;
  customerFile?: boolean;
};

export type MemoryState = MemorySettings & {
  enabled: boolean;
  /** When the old stores were copied in (settings.memory.backfilledAt); live reads wait for it. */
  backfilledAt: string | null;
};

/** Owner / admin only (the same people who change AI settings). */
export function assertCanManageMemory(role: string | null | undefined) {
  if (!['owner', 'admin', 'super_admin'].includes(String(role || ''))) {
    throw new ForbiddenException('Only an owner or admin can change memory settings');
  }
}

/**
 * Is memory v2 on for an org, and how far (organizations.settings.memory). The module switch
 * (agentMemoryV2, Super Admin) must be on; the org's own mode then picks off / shadow / live.
 */
@Injectable()
export class MemorySettingsService {
  constructor(private readonly database: DatabaseService) {}

  async state(organizationId: string): Promise<MemoryState> {
    const settings = await orgSettingsCached(this.database.db, organizationId);
    const enabled = isModuleOn(settings, AGENT_MEMORY_V2_FLAG);
    const raw = (settings.memory && typeof settings.memory === 'object' ? settings.memory : {}) as Record<string, unknown>;
    const backfilledAt = typeof raw.backfilledAt === 'string' ? raw.backfilledAt : null;
    return { ...resolveMemorySettings(settings.memory), enabled, backfilledAt };
  }

  /** Writes allowed for this surface (shadow or live). */
  async writes(organizationId: string, surface: MemorySurface): Promise<boolean> {
    try {
      const s = await this.state(organizationId);
      return s.enabled && s.mode !== 'off' && s.surfaces[surface];
    } catch {
      return false;
    }
  }

  /**
   * Prompts read through recall for this surface (live only), once the org's old memory has been
   * copied in. Until then prompts keep reading the old stores, so nothing is forgotten.
   */
  async reads(organizationId: string, surface: MemorySurface): Promise<boolean> {
    try {
      const s = await this.state(organizationId);
      return s.enabled && s.mode === 'live' && s.surfaces[surface] && !!s.backfilledAt;
    } catch {
      return false;
    }
  }

  /** Partial update: only the keys given change (definedOnly, never a spread of the DTO). */
  async update(organizationId: string, role: string, patch: MemorySettingsPatch): Promise<MemoryState> {
    assertCanManageMemory(role);
    const given = definedOnly(patch);
    const current = (await this.state(organizationId)) as MemorySettings;
    const next: MemorySettings = { ...current, surfaces: { ...current.surfaces } };
    if (given.mode !== undefined) {
      if (!(MEMORY_MODES as readonly string[]).includes(given.mode)) throw new ForbiddenException('Unknown memory mode');
      next.mode = given.mode;
    }
    if (given.surfaces) {
      for (const k of MEMORY_SURFACES) {
        const v = given.surfaces[k];
        if (typeof v === 'boolean') next.surfaces[k] = v;
      }
    }
    if (given.retentionDays !== undefined) next.retentionDays = given.retentionDays;
    if (given.reflect !== undefined) next.reflect = !!given.reflect;
    if (given.customerFile !== undefined) next.customerFile = !!given.customerFile;
    const resolved = resolveMemorySettings(next);
    await this.database.db
      .update(organizations)
      .set({
        // Merge over the saved object: keys outside the settings shape (backfilledAt) stay.
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{memory}', coalesce(${organizations.settings}->'memory', '{}'::jsonb) || ${JSON.stringify(resolved)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
    return this.state(organizationId);
  }

  /** The old stores are copied in: live reads may start. Atomic; other settings untouched. */
  async markBackfilled(organizationId: string, at = new Date()): Promise<void> {
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{memory}', coalesce(${organizations.settings}->'memory', '{}'::jsonb) || jsonb_build_object('backfilledAt', ${at.toISOString()}::text))`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    clearOrgModulesCache(organizationId);
  }
}
