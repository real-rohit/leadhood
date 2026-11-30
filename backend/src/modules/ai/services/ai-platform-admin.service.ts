import { BILLING_PLANS, planLossError } from '../../billing/billing-plans.js';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, eq, gte, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { platformSettings } from '../../../core/database/schema/platform_settings.js';
import { mcpAppConnections } from '../../../core/database/schema/mcp_apps.js';
import { CONNECTED_APPS_SHARED_KEY, parseSharedConnectedApps } from '../../connected-apps/connected-apps.util.js';
import { resolveSubscription } from '../../onboarding/subscription.util.js';
import { AiCoreService } from './ai-core.service.js';
import { AiCreditsService } from './ai-credits.service.js';
import { AiPlatformService } from './ai-platform.service.js';
import { AiTopupsService } from './ai-topups.service.js';
import {
  AI_PLATFORM_SETTING_KEY,
  byokModeForOrg,
  isByokMode,
  orgHasOwnAiKey,
  pickPlatformFields,
  platformOnlyMediaKey,
} from '../utils/ai-platform.util.js';
import {
  AI_CREDITS_SETTING_KEY,
  DEFAULT_AI_CREDITS,
  creditPlanKey,
  parseAiCreditsSettings,
} from '../utils/ai-credits.util.js';
import { publicAiModelSettings, publicAiSettings } from '../utils/ai-model-settings.util.js';

const BACKUP_KEY = 'aiPlatformBackup';

/**
 * System Console → AI platform (super admins only, REST + MCP): platform keys/models, BYOK,
 * credits settings, usage per org and credit adjustments. Keys are write-only here too.
 */
@Injectable()
export class AiPlatformAdminService {
  constructor(
    private readonly db: DatabaseService,
    private readonly platform: AiPlatformService,
    private readonly aiCore: AiCoreService,
    private readonly credits: AiCreditsService,
    private readonly topups: AiTopupsService,
  ) {}

  /** Everything the page shows (no key values). */
  async view() {
    await this.platform.reload();
    const p = await this.platform.platform();
    const c = await this.platform.credits();
    return {
      enabled: p.enabled,
      heygenPlatform: p.heygenPlatform === true,
      byokMode: p.byokMode,
      byokOrgs: p.byokOrgs,
      models: publicAiModelSettings(p.ai),
      /** Same shape as GET /ai/settings, for the shared keys / models cards. */
      aiSettings: publicAiSettings(p.ai),
      credits: c,
      creditDefaults: DEFAULT_AI_CREDITS,
      creditsCustomized: (await this.platform.savedRaw(AI_CREDITS_SETTING_KEY)) != null,
    };
  }

  /**
   * Where Higgsfield and HeyGen run for every org (both are platform-only, no BYOK): the platform
   * keys (set or not, never the value), the HeyGen platform-key mode and the platform-shared HeyGen
   * OAuth connection (another org's own connection that every org without one uses).
   */
  async mediaStatus() {
    await this.platform.reload();
    const p = await this.platform.platform();
    const env = (v: string) => !!process.env[`${v.toUpperCase()}_API_KEY`]?.trim();
    let shared: Record<string, unknown> | null = null;
    try {
      const [row] = await this.db.db
        .select({ value: platformSettings.value })
        .from(platformSettings)
        .where(eq(platformSettings.key, CONNECTED_APPS_SHARED_KEY));
      const orgId = parseSharedConnectedApps(row?.value).heygen?.organizationId;
      if (orgId) {
        const [org] = await this.db.db
          .select({ slug: organizations.slug, settings: organizations.settings })
          .from(organizations)
          .where(eq(organizations.id, orgId));
        const [conn] = await this.db.db
          .select({
            status: mcpAppConnections.status,
            enabled: mcpAppConnections.enabled,
            accountName: mcpAppConnections.accountName,
            accountEmail: mcpAppConnections.accountEmail,
            lastError: mcpAppConnections.lastError,
            lastUsedAt: mcpAppConnections.lastUsedAt,
            updatedAt: mcpAppConnections.updatedAt,
          })
          .from(mcpAppConnections)
          .where(and(eq(mcpAppConnections.organizationId, orgId), eq(mcpAppConnections.provider, 'heygen')));
        const orgSettings = (org?.settings || {}) as Record<string, any>;
        shared = {
          organizationId: orgId,
          organizationName: String(orgSettings.name || orgSettings.businessName || org?.slug || ''),
          organizationSlug: org?.slug ?? null,
          connected: !!conn,
          status: conn?.status ?? null,
          enabled: conn?.enabled ?? false,
          accountName: conn?.accountName ?? null,
          accountEmail: conn?.accountEmail ?? null,
          lastError: conn?.lastError ?? null,
          lastUsedAt: conn?.lastUsedAt ?? null,
          updatedAt: conn?.updatedAt ?? null,
        };
      }
    } catch {
      shared = null;
    }
    return {
      higgsfield: { platformKey: !!platformOnlyMediaKey(p, 'higgsfield'), envKey: env('higgsfield') },
      heygen: {
        platformKey: !!platformOnlyMediaKey(p, 'heygen'),
        envKey: env('heygen'),
        platformMode: p.heygenPlatform === true,
        shared,
      },
    };
  }

  /** Keys + models every org without BYOK uses (keys tested before save). */
  async saveModels(args: Record<string, unknown>, userId: string | null) {
    const out = await this.aiCore.applyPlatformModelSettings(args, userId);
    return { ...out, saved: publicAiModelSettings(out.saved) };
  }

  /** { enabled?, byokMode?, byokOrgs?: { orgId: mode | null } } */
  async savePlatform(input: Record<string, unknown>, userId: string | null) {
    const raw = ((await this.platform.savedRaw(AI_PLATFORM_SETTING_KEY)) || {}) as Record<string, any>;
    const next: Record<string, any> = { ...raw };
    if (input.enabled !== undefined) {
      if (typeof input.enabled !== 'boolean') throw new BadRequestException('enabled must be true or false');
      if (input.enabled && !Object.keys(pickPlatformFields(raw.ai)).length) {
        throw new BadRequestException('Save the platform AI keys and models first (or copy them from an organization).');
      }
      next.enabled = input.enabled;
    }
    if (input.heygenPlatform !== undefined) {
      if (typeof input.heygenPlatform !== 'boolean') throw new BadRequestException('heygenPlatform must be true or false');
      if (input.heygenPlatform && !String(raw.ai?.mediaKeys?.heygen ?? '').trim()) {
        throw new BadRequestException('Save the HeyGen platform key first.');
      }
      next.heygenPlatform = input.heygenPlatform;
    }
    if (input.byokMode !== undefined) {
      if (!isByokMode(input.byokMode)) throw new BadRequestException('byokMode must be off, optional or required');
      next.byokMode = input.byokMode;
    }
    if (input.byokOrgs !== undefined) {
      if (!input.byokOrgs || typeof input.byokOrgs !== 'object') throw new BadRequestException('byokOrgs must be an object');
      const orgs: Record<string, string> = { ...(raw.byokOrgs || {}) };
      for (const [orgId, mode] of Object.entries(input.byokOrgs as Record<string, unknown>)) {
        if (mode === null || mode === 'inherit') delete orgs[orgId];
        else if (isByokMode(mode)) orgs[orgId] = mode;
        else throw new BadRequestException(`byokOrgs.${orgId} must be off, optional, required or null`);
      }
      next.byokOrgs = orgs;
    }
    await this.platform.save(AI_PLATFORM_SETTING_KEY, next, userId);
    return this.view();
  }

  /** Credits settings: fields left out keep their value. */
  async saveCredits(input: Record<string, unknown>, userId: string | null) {
    let next;
    try {
      next = parseAiCreditsSettings(input, await this.platform.credits());
    } catch (err) {
      throw new BadRequestException((err as Error).message);
    }
    // Never sell at a loss: a plan's credits must stay well under its price (both currencies).
    const loss = planLossError(BILLING_PLANS, next);
    if (loss) throw new BadRequestException(loss);
    await this.platform.save(AI_CREDITS_SETTING_KEY, next as unknown as Record<string, unknown>, userId);
    return this.view();
  }

  /**
   * Copy one org's key + model fields into the platform settings (the rollout step "Stone eXpert's
   * settings for everyone"). dryRun shows what would be copied (keys masked). The platform value it
   * replaces is kept under aiPlatformBackup for undo.
   */
  async copyFromOrg(organizationId: string, dryRun: boolean, userId: string | null) {
    const [org] = await this.db.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    if (!org) throw new NotFoundException('Organization not found');
    const fields = pickPlatformFields((org.settings as any)?.aiSettings);
    if (!Object.keys(fields).length) throw new BadRequestException('That organization has no AI keys or models saved.');
    const preview = publicAiModelSettings(fields);
    if (dryRun) return { dryRun: true, wouldCopy: Object.keys(fields), settings: preview };
    const raw = ((await this.platform.savedRaw(AI_PLATFORM_SETTING_KEY)) || {}) as Record<string, any>;
    await this.db.db
      .insert(platformSettings)
      .values({ key: BACKUP_KEY, value: { at: new Date().toISOString(), previous: raw }, updatedBy: userId })
      .onConflictDoUpdate({
        target: platformSettings.key,
        set: { value: { at: new Date().toISOString(), previous: raw }, updatedBy: userId, updatedAt: new Date() },
      });
    await this.platform.save(AI_PLATFORM_SETTING_KEY, { ...raw, ai: fields, copiedFrom: organizationId }, userId);
    return { dryRun: false, copied: Object.keys(fields), settings: preview };
  }

  /** Per org: plan, key source, credits this period, real cost last 30 days (super admin only). */
  async usage() {
    const p = await this.platform.platform();
    const c = await this.platform.credits();
    const orgs = await this.db.db
      .select({ id: organizations.id, slug: organizations.slug, settings: organizations.settings, name: businessProfiles.companyName })
      .from(organizations)
      .leftJoin(businessProfiles, eq(businessProfiles.organizationId, organizations.id))
      .where(isNull(organizations.deletedAt));
    const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
    const spend = await this.db.db
      .select({
        organizationId: aiUsageLogs.organizationId,
        usd: sql<string>`coalesce(sum(nullif(${aiUsageLogs.costEstimate}, '')::numeric), 0)`,
        credits: sql<string>`coalesce(sum(${aiUsageLogs.credits}), 0)`,
        calls: sql<number>`count(*)::int`,
      })
      .from(aiUsageLogs)
      .where(gte(aiUsageLogs.createdAt, since))
      .groupBy(aiUsageLogs.organizationId);
    const byOrg = new Map(spend.map((r) => [r.organizationId, r]));
    const paid = new Map((await this.topups.paidByOrg()).map((r) => [r.organizationId, r]));
    const rows = [];
    for (const o of orgs) {
      const settings = (o.settings || {}) as Record<string, any>;
      const status = await this.credits.status(o.id, { settings });
      const s = byOrg.get(o.id);
      const usd = parseFloat(s?.usd ?? '0') || 0;
      const inr = usd * c.usdInr;
      rows.push({
        organizationId: o.id,
        name: o.name || o.slug,
        slug: o.slug,
        plan: creditPlanKey(resolveSubscription(settings).plan),
        exempt: c.exemptOrgIds.includes(o.id),
        byokMode: byokModeForOrg(p, o.id),
        byokOverride: p.byokOrgs[o.id] ?? null,
        hasOwnKey: orgHasOwnAiKey(settings.aiSettings),
        credits: status.balance,
        warning: status.warning,
        exhausted: status.exhausted,
        last30: {
          calls: s?.calls ?? 0,
          usd: Math.round(usd * 100) / 100,
          inr: Math.round(inr),
          // What the same usage would cost in credits at today's margin.
          creditsAtMargin: Math.round(usd * c.usdInr * c.margin * c.creditsPerRupee),
        },
        topups: paid.has(o.id)
          ? { rupees: paid.get(o.id)!.rupees, credits: Number(paid.get(o.id)!.credits), left: Number(paid.get(o.id)!.left) }
          : null,
      });
    }
    rows.sort((a, b) => b.last30.usd - a.last30.usd);
    return { margin: c.margin, usdInr: c.usdInr, creditsPerRupee: c.creditsPerRupee, orgs: rows };
  }

  async adjust(organizationId: string, credits: unknown, reason: unknown, userId: string | null) {
    const n = Number(credits);
    if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 10_000_000) {
      throw new BadRequestException('credits must be a number (positive adds, negative removes)');
    }
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (!why) throw new BadRequestException('Give a reason (shown in the history)');
    const [org] = await this.db.db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, organizationId));
    if (!org) throw new NotFoundException('Organization not found');
    return this.credits.adjust(organizationId, n, why.slice(0, 500), userId);
  }

  async setOrgByok(organizationId: string, mode: unknown, userId: string | null) {
    if (mode !== null && mode !== 'inherit' && !isByokMode(mode)) {
      throw new BadRequestException('mode must be inherit, off, optional or required');
    }
    return this.savePlatform({ byokOrgs: { [organizationId]: mode ?? null } }, userId);
  }
}
