import { BadRequestException, Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { and, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { platformSettings } from '../../../core/database/schema/platform_settings.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { studioEngineAttempts } from '../../../core/database/schema/studio_engine_attempts.js';
import { AiPlatformService } from '../../ai/services/ai-platform.service.js';
import { creditPlanKey } from '../../ai/utils/ai-credits.util.js';
import { resolveSubscription } from '../../onboarding/subscription.util.js';
import { VIDEO_MODEL_SPECS, VIDEO_PROVIDER_LABELS } from '../providers/price-table.js';
import {
  STUDIO_TIERS_SETTING_KEY,
  defaultTiersConfig,
  fallbackRates,
  isClipTierId,
  normalizeTiersConfig,
  publicTiers,
  tierVisibleFor,
  type PublicStudioTier,
  type StudioClipTierConfig,
  type StudioClipTierId,
  type StudioTiersConfig,
} from './studio-tiers.util.js';

const CONFIG_CACHE_MS = 60_000;
const HEALTH_CACHE_MS = 30_000;
/** Circuit breaker: this many failures in the window, and no success, skip the provider. */
const HEALTH_WINDOW_MS = 15 * 60_000;
const HEALTH_MAX_FAILURES = 3;

/**
 * Tier config (platform settings `studioTiers`, Super Admin), engine attempt log, provider health
 * and the Super Admin numbers (fallback rate, studio usage per org). Routing itself is in
 * TierVideoProvider.
 */
@Injectable()
export class StudioTiersService {
  private readonly logger = new Logger(StudioTiersService.name);
  private cache: { value: StudioTiersConfig; at: number } | null = null;
  private health = new Map<string, { healthy: boolean; at: number }>();

  constructor(
    private readonly db: DatabaseService,
    @Inject(forwardRef(() => AiPlatformService))
    private readonly platform: AiPlatformService,
  ) {}

  async config(): Promise<StudioTiersConfig> {
    const c = this.cache;
    if (c && Date.now() - c.at < CONFIG_CACHE_MS) return c.value;
    let raw: unknown = null;
    try {
      const [row] = await this.db.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, STUDIO_TIERS_SETTING_KEY))
        .limit(1);
      raw = row?.value ?? null;
    } catch (err) {
      this.logger.warn(`studio tiers read failed: ${(err as Error)?.message || err}`);
    }
    const value = raw ? normalizeTiersConfig(raw) : defaultTiersConfig();
    this.cache = { value, at: Date.now() };
    return value;
  }

  async tier(id: string): Promise<StudioClipTierConfig | null> {
    if (!isClipTierId(id)) return null;
    return (await this.config()).tiers.find((t) => t.id === id) ?? null;
  }

  /** Super Admin save: the whole list or some tiers (tiers left out keep their saved value). */
  async saveConfig(input: unknown, userId: string | null): Promise<StudioTiersConfig> {
    const current = await this.config();
    const posted = Array.isArray((input as any)?.tiers) ? ((input as any).tiers as any[]) : null;
    if (!posted) throw new BadRequestException('Send the list of tiers.');
    const merged = current.tiers.map((t) => {
      const p = posted.find((x) => x?.id === t.id);
      return p ? { ...t, ...p, id: t.id } : t;
    });
    let next: StudioTiersConfig;
    try {
      next = normalizeTiersConfig({ tiers: merged }, true);
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    const value = next as unknown as Record<string, unknown>;
    await this.db.db
      .insert(platformSettings)
      .values({ key: STUDIO_TIERS_SETTING_KEY, value, updatedBy: userId })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value, updatedBy: userId, updatedAt: new Date() },
      });
    this.cache = { value: next, at: Date.now() };
    return next;
  }

  async orgPlan(orgId: string): Promise<string> {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, orgId))
      .limit(1);
    const settings = (org?.settings ?? {}) as Record<string, unknown>;
    return creditPlanKey(resolveSubscription(settings as any).plan);
  }

  /** The tiers an org sees (GET /video-studio/tiers). */
  async forOrg(
    orgId: string,
    usable: (tier: StudioClipTierConfig) => Promise<boolean>,
  ): Promise<PublicStudioTier[]> {
    const config = await this.config();
    const plan = await this.orgPlan(orgId);
    const ok = new Map<StudioClipTierId, boolean>();
    for (const t of config.tiers) {
      if (tierVisibleFor(t, plan)) ok.set(t.id, await usable(t).catch(() => false));
    }
    return publicTiers(config, plan, (t) => ok.get(t.id) === true);
  }

  async visibleFor(orgId: string, tierId: string): Promise<StudioClipTierConfig | null> {
    const tier = await this.tier(tierId);
    if (!tier) return null;
    return tierVisibleFor(tier, await this.orgPlan(orgId)) ? tier : null;
  }

  /** False while the provider keeps failing (3+ failures and no success in 15 minutes). */
  async healthy(provider: string): Promise<boolean> {
    const hit = this.health.get(provider);
    if (hit && Date.now() - hit.at < HEALTH_CACHE_MS) return hit.healthy;
    let healthy = true;
    try {
      const since = new Date(Date.now() - HEALTH_WINDOW_MS);
      const [row] = await this.db.db
        .select({
          failures: sql<number>`count(*) filter (where ${studioEngineAttempts.status} = 'failed')::int`,
          oks: sql<number>`count(*) filter (where ${studioEngineAttempts.status} = 'ok')::int`,
        })
        .from(studioEngineAttempts)
        .where(and(eq(studioEngineAttempts.provider, provider), gte(studioEngineAttempts.createdAt, since)));
      healthy = !(Number(row?.failures ?? 0) >= HEALTH_MAX_FAILURES && Number(row?.oks ?? 0) === 0);
    } catch {
      healthy = true; // no table yet (before migration 0410): never block
    }
    this.health.set(provider, { healthy, at: Date.now() });
    return healthy;
  }

  async logAttempt(row: {
    chainId: string;
    orgId: string;
    tier: string;
    provider: string;
    model: string;
    attempt: number;
    status: 'started' | 'ok' | 'failed';
    jobId?: string | null;
    reason?: string | null;
    request?: Record<string, unknown> | null;
    creditsQuoted?: number | null;
  }): Promise<void> {
    if (row.status === 'failed') {
      this.health.delete(row.provider);
      this.logger.warn(
        `Studio tier ${row.tier}: ${row.provider}/${row.model} failed (attempt ${row.attempt}): ${row.reason ?? ''}`,
      );
    }
    await this.db.db
      .insert(studioEngineAttempts)
      .values({
        chainId: row.chainId,
        organizationId: row.orgId,
        tier: row.tier,
        provider: row.provider,
        model: row.model,
        attempt: row.attempt,
        status: row.status,
        jobId: row.jobId ?? null,
        reason: row.reason ? row.reason.slice(0, 1000) : null,
        request: row.request ?? null,
        creditsQuoted: row.creditsQuoted == null ? null : String(row.creditsQuoted),
        finishedAt: row.status === 'started' ? null : new Date(),
      })
      .catch((err) => this.logger.error(`studio tier attempt not logged: ${(err as Error)?.message || err}`));
  }

  async chain(chainId: string) {
    return this.db.db
      .select()
      .from(studioEngineAttempts)
      .where(eq(studioEngineAttempts.chainId, chainId))
      .orderBy(desc(studioEngineAttempts.attempt), desc(studioEngineAttempts.createdAt));
  }

  /** Closes a started attempt; true when this call closed it (only one poll does). */
  async finish(id: string, status: 'ok' | 'failed', extra: { reason?: string; providerCostUsd?: number } = {}): Promise<boolean> {
    const done = await this.db.db
      .update(studioEngineAttempts)
      .set({
        status,
        finishedAt: new Date(),
        ...(extra.reason ? { reason: extra.reason.slice(0, 1000) } : {}),
        ...(extra.providerCostUsd != null ? { providerCostUsd: String(extra.providerCostUsd) } : {}),
      })
      .where(and(eq(studioEngineAttempts.id, id), eq(studioEngineAttempts.status, 'started')))
      .returning({ id: studioEngineAttempts.id });
    if (status === 'failed') this.health.delete((await this.provider(id)) ?? '');
    return done.length > 0;
  }

  private async provider(id: string): Promise<string | null> {
    const [r] = await this.db.db
      .select({ provider: studioEngineAttempts.provider })
      .from(studioEngineAttempts)
      .where(eq(studioEngineAttempts.id, id))
      .limit(1);
    return r?.provider ?? null;
  }

  // ---------------------------------------------------------------- Super Admin

  /** Everything the Super Admin "Studio tiers" tab shows. Provider names are fine here. */
  async adminView(
    accounts: Array<{ id: string; label: string; available: boolean; reason: string | null }>,
  ) {
    const config = await this.config();
    const credits = await this.platform.credits();
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    let perProvider: Array<{ provider: string; attempts: number; failures: number }> = [];
    let perOrg: Array<{ organizationId: string; name: string | null; clips: number; credits: number; costUsd: number }> = [];
    try {
      const rows = await this.db.db
        .select({
          provider: studioEngineAttempts.provider,
          attempts: sql<number>`count(*) filter (where ${studioEngineAttempts.status} in ('ok', 'failed'))::int`,
          failures: sql<number>`count(*) filter (where ${studioEngineAttempts.status} = 'failed')::int`,
        })
        .from(studioEngineAttempts)
        .where(gte(studioEngineAttempts.createdAt, since))
        .groupBy(studioEngineAttempts.provider);
      perProvider = rows.map((r) => ({ provider: r.provider, attempts: Number(r.attempts), failures: Number(r.failures) }));
      const orgRows = await this.db.db
        .select({
          organizationId: studioEngineAttempts.organizationId,
          name: businessProfiles.companyName,
          slug: organizations.slug,
          clips: sql<number>`count(*)::int`,
          credits: sql<string>`coalesce(sum(${studioEngineAttempts.creditsQuoted}), 0)`,
          costUsd: sql<string>`coalesce(sum(${studioEngineAttempts.providerCostUsd}), 0)`,
        })
        .from(studioEngineAttempts)
        .leftJoin(organizations, eq(organizations.id, studioEngineAttempts.organizationId))
        .leftJoin(businessProfiles, eq(businessProfiles.organizationId, studioEngineAttempts.organizationId))
        .where(and(gte(studioEngineAttempts.createdAt, since), eq(studioEngineAttempts.status, 'ok'), isNull(organizations.deletedAt)))
        .groupBy(studioEngineAttempts.organizationId, businessProfiles.companyName, organizations.slug);
      perOrg = orgRows.map((r) => ({
        organizationId: r.organizationId,
        name: r.name || r.slug || null,
        clips: Number(r.clips),
        credits: Number(r.credits) || 0,
        costUsd: Number(r.costUsd) || 0,
      }));
    } catch (err) {
      this.logger.warn(`studio tier stats failed: ${(err as Error)?.message || err}`);
    }
    // 1 credit = ₹ (1 / creditsPerRupee).
    const rupeePerCredit = credits.creditsPerRupee > 0 ? 1 / credits.creditsPerRupee : 0;
    return {
      tiers: config.tiers,
      engines: VIDEO_MODEL_SPECS.filter((m) => m.provider !== 'mock' && m.provider !== 'heygen').map((m) => ({
        provider: m.provider,
        providerLabel: VIDEO_PROVIDER_LABELS[m.provider] ?? m.provider,
        model: m.id,
        label: m.label,
        usdPerSecond: m.usdPerSecond,
      })),
      accounts,
      rupeePerCredit,
      usdInr: credits.usdInr,
      fallbackRates: fallbackRates(perProvider),
      usage: perOrg
        .map((o) => {
          const chargedInr = o.credits * rupeePerCredit;
          const costInr = o.costUsd * credits.usdInr;
          return {
            ...o,
            chargedInr: Math.round(chargedInr * 100) / 100,
            costInr: Math.round(costInr * 100) / 100,
            marginInr: Math.round((chargedInr - costInr) * 100) / 100,
            marginPct: chargedInr > 0 ? Math.round(((chargedInr - costInr) / chargedInr) * 1000) / 10 : null,
          };
        })
        .sort((a, b) => b.credits - a.credits),
    };
  }
}
