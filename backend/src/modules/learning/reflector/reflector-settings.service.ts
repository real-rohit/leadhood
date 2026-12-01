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
  MIN_SAMPLE_CEIL,
  MIN_SAMPLE_FLOOR,
  resolveReflectorSettings,
  type ReflectorSettings,
} from './reflector.types.js';

export type ReflectorSettingsPatch = Partial<
  Omit<ReflectorSettings, 'enabledById'>
>;

export interface ReflectorActor {
  organizationId: string;
  userId: string | null;
  role: string;
  /** 'ai' for any AI caller (MCP from an outside AI, AI employee). */
  kind: 'owner' | 'staff' | 'ai' | 'system';
  via: 'web' | 'mcp' | 'cli' | 'job';
}

export function isOwnerOrAdmin(role: string): boolean {
  const r = String(role || '').toLowerCase();
  return r === 'owner' || r === 'admin' || r === 'super_admin';
}

/**
 * organizations.settings.learningReflector: the weekly job (off by default), its schedule, the minimum
 * sample, automatic paid tests. Owner or admin may change them; only a person (never an AI caller).
 */
@Injectable()
export class ReflectorSettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(organizationId: string): Promise<ReflectorSettings> {
    const settings = await orgSettingsCached(this.database.db, organizationId);
    return resolveReflectorSettings(settings?.learningReflector);
  }

  async update(actor: ReflectorActor, patch: ReflectorSettingsPatch) {
    if (actor.kind === 'ai' || actor.kind === 'system' || !actor.userId)
      throw new ForbiddenException(
        'Only a person can change the learning reflector settings.',
      );
    if (!isOwnerOrAdmin(actor.role))
      throw new ForbiddenException(
        'Only an owner or admin can change the learning reflector settings.',
      );
    const given = definedOnly(patch as Record<string, unknown>);
    if (!Object.keys(given).length)
      throw new BadRequestException('Send at least one setting');
    const n = (k: string) =>
      given[k] === undefined ? undefined : Number(given[k]);
    const ms = n('minSample');
    if (
      ms !== undefined &&
      (!Number.isInteger(ms) || ms < MIN_SAMPLE_FLOOR || ms > MIN_SAMPLE_CEIL)
    )
      throw new BadRequestException(
        'The minimum sample must be a whole number from 10 to 500',
      );
    const dow = n('dayOfWeek');
    if (dow !== undefined && (!Number.isInteger(dow) || dow < 0 || dow > 6))
      throw new BadRequestException(
        'Pick a day of the week from 0 (Sunday) to 6',
      );
    const hour = n('hour');
    if (
      hour !== undefined &&
      (!Number.isInteger(hour) || hour < 0 || hour > 23)
    )
      throw new BadRequestException('Pick an hour from 0 to 23');
    const current = await this.get(actor.organizationId);
    const next = resolveReflectorSettings({ ...current, ...given });
    // The weekly job runs paid tests in the name of the person who switched it on.
    if (given.enabled === true && !current.enabled)
      next.enabledById = actor.userId;
    if (given.enabled === false) next.enabledById = null;
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{learningReflector}', ${JSON.stringify(next)}::jsonb)`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, actor.organizationId));
    clearOrgModulesCache(actor.organizationId);
    return this.get(actor.organizationId);
  }
}
