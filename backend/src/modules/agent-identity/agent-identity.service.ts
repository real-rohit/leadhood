import { Injectable, Logger } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { PlatformSettingsService } from '../../core/database/platform-settings.service.js';
import { platformSettings } from '../../core/database/schema/platform_settings.js';
import { AGENT_IDENTITY_KEY, DEFAULT_AGENT_IDENTITY, parseAgentIdentity, type AgentIdentity } from './agent-identity.util.js';

const CACHE_MS = 60_000;

/**
 * The platform agent's name and character (one for every workspace). Everyone reads it; only a
 * Leadhood super admin changes it. Cached for a minute (read on every agent turn).
 */
@Injectable()
export class AgentIdentityService {
  private readonly logger = new Logger(AgentIdentityService.name);
  private cache: { value: AgentIdentity; at: number } | null = null;

  constructor(
    private readonly db: DatabaseService,
    private readonly platform: PlatformSettingsService,
  ) {}

  async get(): Promise<AgentIdentity> {
    const c = this.cache;
    if (c && Date.now() - c.at < CACHE_MS) return c.value;
    let raw: unknown = null;
    try {
      const [row] = await this.db.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, AGENT_IDENTITY_KEY))
        .limit(1);
      raw = row?.value ?? null;
    } catch (err) {
      this.logger.warn(`agent identity read failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    const value = parseAgentIdentity(raw);
    this.cache = { value, at: Date.now() };
    return value;
  }

  /** Super admin only (`verifiedSuperAdmin`: the guard already checked, e.g. the PIN gate). */
  async set(patch: unknown, userId: string, verifiedSuperAdmin = false): Promise<AgentIdentity> {
    if (!verifiedSuperAdmin) await this.platform.requireSuperAdmin(userId);
    const next = parseAgentIdentity(patch, await this.get());
    const now = new Date();
    await this.db.db
      .insert(platformSettings)
      .values({ key: AGENT_IDENTITY_KEY, value: next as unknown as Record<string, unknown>, updatedBy: userId, updatedAt: now })
      .onConflictDoUpdate({ target: platformSettings.key, set: { value: next as unknown as Record<string, unknown>, updatedBy: userId, updatedAt: now } });
    this.cache = { value: next, at: Date.now() };
    return next;
  }

  /** Back to "Veda" and the default character. */
  async reset(userId: string): Promise<AgentIdentity> {
    return this.set(DEFAULT_AGENT_IDENTITY, userId);
  }
}
