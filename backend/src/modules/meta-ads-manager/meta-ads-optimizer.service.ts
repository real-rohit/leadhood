import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { RedisService } from '../../core/redis/redis.service.js';
import { MetaAdsDashboardService } from '../meta-ads/meta-ads-dashboard.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { zonedDateKey, zonedParts } from '../../shared/utils/org-timezone.util.js';
import { MetaAdsManagerGraph } from './meta-ads-manager.graph.js';
import { MetaAdsManagerStore } from './meta-ads-manager.store.js';
import { MetaAdChangesService, assertUuid, isAdsManager, type AdsAccount, type AdsActor } from './meta-ad-changes.service.js';
import { budgetFromMinorUnits } from './meta-campaign.util.js';
import {
  buildRecommendations,
  isApplicableKind,
  readOptimizerSettings,
  toOptimizerRow,
  type FatigueStat,
  type OptimizerSettings,
  type RecommendationDraft,
} from './meta-optimizer.util.js';

const TICK_MS = 30 * 60 * 1000;
const CHECK_HOUR = 9;
const PATH = '/dashboard/meta-ads?view=manager';
/** Auto-apply never makes more than this many changes in one daily run. */
const AUTO_APPLY_MAX = 10;

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Meta 360 WS4 optimiser. Every morning (and on demand) it reads what each ad and ad set cost and
 * earned in the CRM and writes recommendations: pause losers, raise the budget of winners, refresh
 * tired creatives. An owner or admin applies them; "auto-apply" is an org setting, off by default.
 * Every applied change is in the change log and can be undone.
 */
@Injectable()
export class MetaAdsOptimizerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MetaAdsOptimizerService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly store: MetaAdsManagerStore,
    private readonly graph: MetaAdsManagerGraph,
    private readonly changes: MetaAdChangesService,
    private readonly dashboard: MetaAdsDashboardService,
    private readonly redis: RedisService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    if (process.env.DISABLE_BACKGROUND_WORKERS === 'true' || process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // --- Settings -------------------------------------------------------------------------------

  async getSettings(organizationId: string): Promise<OptimizerSettings> {
    const row = await this.store.connectionRow(organizationId);
    return readOptimizerSettings(row?.metadata.optimizer);
  }

  /** Only the fields given change. */
  async updateSettings(organizationId: string, actor: AdsActor, patch: Partial<Record<keyof OptimizerSettings, unknown>>): Promise<OptimizerSettings> {
    if (!isAdsManager(actor.role)) throw new ForbiddenException('Only an owner or admin can change the ads optimiser');
    const row = await this.store.connectionRow(organizationId);
    if (!row) throw new BadRequestException('Connect Meta Ads first (Settings → Meta Ads)');
    const given = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const next = readOptimizerSettings({ ...readOptimizerSettings(row.metadata.optimizer), ...given });
    await this.store.saveMetaKey(organizationId, 'optimizer', next);
    return next;
  }

  // --- Recommendations ------------------------------------------------------------------------

  /** Reads the account and the CRM results and returns what the rules propose (saves nothing). */
  async compute(organizationId: string, acct: AdsAccount, settings: OptimizerSettings, now = new Date()): Promise<RecommendationDraft[]> {
    const org = await this.store.orgInfo(organizationId);
    const from = new Date(now.getTime() - settings.windowDays * 86400_000);
    const prevFrom = new Date(from.getTime() - settings.windowDays * 86400_000);
    const live = ['ACTIVE'];
    const [dash, ads, adsets, campaigns, insights, prevInsights] = await Promise.all([
      this.dashboard.getDashboard(organizationId, from, now, zonedDateKey(from, org.timezone), zonedDateKey(now, org.timezone)),
      this.graph.list(`${acct.act}/ads`, acct.token, { fields: 'id,name,adset_id,campaign_id,effective_status', effective_status: live, limit: 200 }),
      this.graph.list(`${acct.act}/adsets`, acct.token, { fields: 'id,name,campaign_id,effective_status,daily_budget', effective_status: live, limit: 200 }),
      this.graph.list(`${acct.act}/campaigns`, acct.token, { fields: 'id,name,effective_status,daily_budget', effective_status: live, limit: 200 }),
      // Tired-creative check is extra: without it the money rules still run.
      this.graph
        .list(`${acct.act}/insights`, acct.token, { level: 'ad', fields: 'ad_id,frequency,ctr', time_range: { since: isoDay(from), until: isoDay(now) }, limit: 500 })
        .catch(() => []),
      this.graph
        .list(`${acct.act}/insights`, acct.token, { level: 'ad', fields: 'ad_id,ctr', time_range: { since: isoDay(prevFrom), until: isoDay(from) }, limit: 500 })
        .catch(() => []),
    ]);
    const prevCtr = new Map<string, number>(prevInsights.map((r) => [String(r.ad_id), Number(r.ctr)]));
    const fatigue: FatigueStat[] = insights
      .map((r) => ({ adId: String(r.ad_id), frequency: Number(r.frequency), ctr: Number(r.ctr), prevCtr: prevCtr.get(String(r.ad_id)) ?? null }))
      .filter((f) => Number.isFinite(f.frequency) && Number.isFinite(f.ctr));
    const budget = (minor: unknown) => (Number(minor) > 0 ? budgetFromMinorUnits(Number(minor), acct.currency) : null);
    return buildRecommendations({
      settings,
      currency: acct.currency,
      account: { spend: dash.summary.spend, leads: dash.summary.leads, qualified: dash.summary.funnel.qualified },
      ads: dash.byAd.map(toOptimizerRow),
      adsets: dash.byAdset.map(toOptimizerRow),
      liveAds: ads.map((a) => ({ id: String(a.id), name: String(a.name ?? ''), adsetId: String(a.adset_id ?? ''), campaignId: String(a.campaign_id ?? ''), active: a.effective_status === 'ACTIVE' })),
      liveAdsets: adsets.map((a) => ({ id: String(a.id), name: String(a.name ?? ''), campaignId: String(a.campaign_id ?? ''), active: a.effective_status === 'ACTIVE', dailyBudget: budget(a.daily_budget) })),
      liveCampaigns: campaigns.map((c) => ({ id: String(c.id), name: String(c.name ?? ''), active: c.effective_status === 'ACTIVE', dailyBudget: budget(c.daily_budget) })),
      fatigue,
    });
  }

  /** Recomputes now and saves today's recommendations. */
  async refresh(organizationId: string, now = new Date()) {
    const acct = await this.changes.accountOrThrow(organizationId);
    const settings = readOptimizerSettings(acct.metadata.optimizer);
    const org = await this.store.orgInfo(organizationId);
    try {
      const drafts = await this.compute(organizationId, acct, settings, now);
      await this.store.saveRecommendations(organizationId, zonedDateKey(now, org.timezone), drafts);
      await this.store.saveMetaKey(organizationId, 'optimizerState', { lastRunAt: now.toISOString(), lastError: null });
    } catch (err) {
      const message = (err as Error).message.slice(0, 300);
      await this.store.saveMetaKey(organizationId, 'optimizerState', { lastRunAt: now.toISOString(), lastError: message }).catch(() => undefined);
      throw err;
    }
    return this.list(organizationId);
  }

  /** Saved recommendations (open first) with the settings. `refresh` recomputes first. */
  async list(organizationId: string, opts: { status?: string } = {}) {
    const [row, recs] = await Promise.all([this.store.connectionRow(organizationId), this.store.listRecommendations(organizationId, opts.status)]);
    const state = (row?.metadata.optimizerState ?? {}) as { lastRunAt?: string | null; lastError?: string | null };
    return {
      connected: Boolean(row?.adAccountId),
      settings: readOptimizerSettings(row?.metadata.optimizer),
      currency: typeof row?.metadata.adAccountCurrency === 'string' ? row.metadata.adAccountCurrency : 'INR',
      lastRunAt: state.lastRunAt ?? null,
      lastError: state.lastError ?? null,
      recommendations: recs.map((r) => ({
        id: r.id,
        day: r.day,
        level: r.level,
        objectId: r.objectId,
        objectName: r.objectName,
        kind: r.kind,
        reason: r.reason,
        detail: r.detail,
        metrics: r.metrics,
        proposed: r.proposed,
        status: r.status,
        auto: r.auto,
        canApply: r.status === 'open' && isApplicableKind(r.kind),
        appliedChangeId: r.appliedChangeId,
        appliedAt: r.appliedAt,
        error: r.error,
      })),
    };
  }

  /** Does what the recommendation says on Meta and logs the change (undo from the change log). */
  async apply(organizationId: string, actor: AdsActor, id: string) {
    if (actor.source !== 'auto' && !isAdsManager(actor.role)) throw new ForbiddenException('Only an owner or admin can apply ad recommendations');
    assertUuid(id, 'Recommendation');
    const rec = await this.store.getRecommendation(organizationId, id);
    if (!rec) throw new NotFoundException('Recommendation not found');
    if (rec.status !== 'open') throw new BadRequestException(`This recommendation is already ${rec.status}`);
    if (rec.kind === 'switch_goal') {
      throw new BadRequestException('Apply a goal proposal from Ads → Ads manager → Move to better goals (it makes a paused copy of the ad set).');
    }
    if (!isApplicableKind(rec.kind)) {
      throw new BadRequestException('A tired creative needs a new ad: make a new campaign draft with a new photo, video or text.');
    }
    try {
      const result =
        rec.kind === 'pause'
          ? await this.changes.setStatus(organizationId, actor, { level: rec.level as 'campaign' | 'adset' | 'ad', objectId: rec.objectId, status: 'PAUSED', recommendationId: rec.id })
          : await this.changes.setDailyBudget(organizationId, actor, {
              level: rec.level as 'campaign' | 'adset',
              objectId: rec.objectId,
              dailyBudget: Number((rec.proposed as Record<string, unknown>).dailyBudget),
              recommendationId: rec.id,
            });
      await this.store.updateRecommendation(organizationId, rec.id, {
        status: 'applied',
        auto: actor.source === 'auto',
        appliedChangeId: result.changed ? result.changeId : null,
        appliedBy: actor.userId,
        appliedAt: new Date(),
        error: null,
      });
      return { applied: true, recommendationId: rec.id, kind: rec.kind, changeId: result.changed ? result.changeId : null, result };
    } catch (err) {
      await this.store.updateRecommendation(organizationId, rec.id, { error: (err as Error).message.slice(0, 300) }).catch(() => undefined);
      throw err;
    }
  }

  async dismiss(organizationId: string, actor: AdsActor, id: string) {
    if (!isAdsManager(actor.role)) throw new ForbiddenException('Only an owner or admin can dismiss ad recommendations');
    assertUuid(id, 'Recommendation');
    const rec = await this.store.getRecommendation(organizationId, id);
    if (!rec) throw new NotFoundException('Recommendation not found');
    if (rec.status !== 'open') throw new BadRequestException(`This recommendation is already ${rec.status}`);
    await this.store.updateRecommendation(organizationId, rec.id, { status: 'dismissed' });
    return { dismissed: true, recommendationId: rec.id };
  }

  // --- Daily run ------------------------------------------------------------------------------

  async tick(now = new Date()): Promise<void> {
    const claimed = await this.redis.setIfNotExists('meta:optimizer:tick', String(process.pid), TICK_MS / 1000 - 60).catch(() => false);
    if (!claimed) return;
    for (const id of await this.store.optimizerOrgIds().catch(() => [] as string[])) {
      try {
        const org = await this.store.orgInfo(id);
        if (zonedParts(now, org.timezone).hour !== CHECK_HOUR) continue;
        if (!(await this.redis.setIfNotExists(`meta:optimizer:${id}:${zonedDateKey(now, org.timezone)}`, '1', 36 * 3600).catch(() => false))) continue;
        await this.runDaily(id, now);
      } catch (err) {
        this.logger.warn(`Ads optimiser failed for ${id}: ${(err as Error).message}`);
      }
    }
  }

  /** One org's daily run: refresh, auto-apply when the owner switched it on, tell owners and admins. */
  async runDaily(organizationId: string, now = new Date()) {
    const before = new Set((await this.store.listRecommendations(organizationId, 'open')).map((r) => `${r.objectId}:${r.kind}`));
    const view = await this.refresh(organizationId, now);
    const open = view.recommendations.filter((r) => r.status === 'open');
    const applied: string[] = [];
    // M4 kill switch (Meta engine settings) stops every automatic change, the optimiser's too.
    const row = await this.store.connectionRow(organizationId);
    const killSwitch = row?.metadata?.metaEngine?.killSwitch === true;
    if (view.settings.autoApply && !killSwitch) {
      for (const r of open.filter((x) => x.canApply).slice(0, AUTO_APPLY_MAX)) {
        try {
          await this.apply(organizationId, { userId: null, role: 'system', source: 'auto' }, r.id);
          applied.push(r.id);
        } catch (err) {
          this.logger.warn(`Auto-apply of ${r.id} failed for ${organizationId}: ${(err as Error).message}`);
        }
      }
    }
    const fresh = open.filter((r) => !before.has(`${r.objectId}:${r.kind}`));
    if (!fresh.length && !applied.length) return { open: open.length, applied: 0, notified: false };
    const lines = (applied.length ? open.filter((r) => applied.includes(r.id)) : fresh)
      .slice(0, 6)
      .map((r) => `• ${r.kind === 'pause' ? 'Pause' : r.kind === 'raise_budget' ? 'Raise budget' : r.kind === 'lower_budget' ? 'Lower budget' : 'New creative'}: ${r.objectName || r.objectId}. ${r.detail}`);
    const title = applied.length ? `Meta ads: ${applied.length} change${applied.length === 1 ? '' : 's'} applied` : `Meta ads: ${fresh.length} new recommendation${fresh.length === 1 ? '' : 's'}`;
    const text = [...lines, applied.length ? 'Undo any of them from the Ads page.' : 'Review and apply them on the Ads page.'].join('\n');
    for (const userId of await this.store.ownerAdminIds(organizationId)) {
      await this.notifications
        .createNotification(organizationId, userId, title, text.slice(0, 1000), 'workflow_alert', { href: PATH, event: 'meta_ads.recommendations' })
        .catch(() => undefined);
    }
    return { open: open.length, applied: applied.length, notified: true };
  }
}
