import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { MetaAdsDashboardService } from '../meta-ads/meta-ads-dashboard.service.js';
import { MetaAudiencesService } from '../meta-ads/meta-audiences.service.js';
import { MetaAdChangesService, assertUuid, type AdsAccount, type AdsActor } from '../meta-ads-manager/meta-ad-changes.service.js';
import { MetaAdsManagerGraph } from '../meta-ads-manager/meta-ads-manager.graph.js';
import { MetaAdsManagerStore } from '../meta-ads-manager/meta-ads-manager.store.js';
import { MetaAdsOptimizerService } from '../meta-ads-manager/meta-ads-optimizer.service.js';
import { MetaGoalsService } from '../meta-ads-manager/meta-goals.service.js';
import { budgetFromMinorUnits } from '../meta-ads-manager/meta-campaign.util.js';
import { GOAL_PROPOSAL_KIND } from '../meta-ads-manager/meta-goals.util.js';
import {
  OPTIMIZER_KINDS,
  buildRecommendations,
  readOptimizerSettings,
  toOptimizerRow,
  type FatigueStat,
} from '../meta-ads-manager/meta-optimizer.util.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { zonedDateKey, zonedDayStart } from '../../shared/utils/org-timezone.util.js';
import { CreativeLearningService } from '../meta-ads/creative-learning/creative-learning.service.js';
import { MetaEngineRepository } from './meta-engine.repository.js';
import {
  DEFAULT_ENGINE_SETTINGS,
  HARD_MAX_AUTO_CHANGES_PER_RUN,
  HARD_MAX_BUDGET_CHANGES_PER_DAY,
  HARD_MAX_CHANGE_PCT,
  decide,
  effectiveCaps,
  moneyPicture,
  readEngineSettings,
  summaryLines,
  toRecommendationDraft,
  type EngineDecision,
  type EngineNote,
  type EngineSettings,
} from './meta-engine.rules.js';

export interface EngineActor {
  userId: string | null;
  role: string;
  source: 'web' | 'mcp' | 'auto';
}

const READERS = new Set(['owner', 'admin', 'super_admin', 'manager']);
const WRITERS = new Set(['owner', 'admin', 'super_admin']);
const PATH = '/dashboard/meta-ads?view=engine';
const AUTO: EngineActor = { userId: null, role: 'system', source: 'auto' };

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/**
 * Meta engine (package M4): the daily loop over the ads optimiser, M1 goals, M2 audiences and M3
 * creative verdicts. It reads yesterday's and the window's spend and results, decides with the
 * plain rules of meta-engine.rules.ts, applies inside the hard caps or proposes, saves every
 * decision in meta_engine_runs and the proposals / changes in the optimiser's tables (so approve,
 * reject and undo are the ones the Ads manager already has), and tells owners and admins.
 * Off by default (settings.mode = off).
 */
@Injectable()
export class MetaEngineService {
  private readonly logger = new Logger(MetaEngineService.name);

  constructor(
    private readonly repo: MetaEngineRepository,
    private readonly store: MetaAdsManagerStore,
    private readonly graph: MetaAdsManagerGraph,
    private readonly changes: MetaAdChangesService,
    private readonly optimizer: MetaAdsOptimizerService,
    private readonly goals: MetaGoalsService,
    private readonly dashboard: MetaAdsDashboardService,
    private readonly audiences: MetaAudiencesService,
    private readonly notifications: NotificationsService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** M3 is optional at boot (strict: false): without it the loop simply has no creative verdicts. */
  private get creative(): CreativeLearningService | null {
    try {
      return this.moduleRef.get(CreativeLearningService, { strict: false });
    } catch {
      return null;
    }
  }

  assertRead(actor: EngineActor) {
    if (actor.source !== 'auto' && !READERS.has(actor.role)) throw new ForbiddenException('Only an owner, admin or manager can see the Meta engine');
  }

  assertWrite(actor: EngineActor) {
    if (actor.source !== 'auto' && !WRITERS.has(actor.role)) throw new ForbiddenException('Only an owner or admin can change the Meta engine (it spends the ad account money)');
  }

  private adsActor(actor: EngineActor): AdsActor {
    return { userId: actor.userId, role: actor.role, source: actor.source };
  }

  // --- Settings -------------------------------------------------------------------------------

  async settings(organizationId: string): Promise<EngineSettings> {
    const row = await this.store.connectionRow(organizationId);
    return readEngineSettings(row?.metadata?.metaEngine);
  }

  async getSettings(organizationId: string, actor: EngineActor) {
    this.assertRead(actor);
    const row = await this.store.connectionRow(organizationId);
    const settings = readEngineSettings(row?.metadata?.metaEngine);
    const optimizer = readOptimizerSettings(row?.metadata?.optimizer);
    const caps = effectiveCaps(optimizer);
    const state = (row?.metadata?.metaEngine ?? {}) as Record<string, unknown>;
    return {
      connected: Boolean(row?.adAccountId),
      currency: typeof row?.metadata?.adAccountCurrency === 'string' ? row.metadata.adAccountCurrency : 'INR',
      settings,
      dailyBudgetCeiling: optimizer.accountDailyBudgetCeiling,
      caps,
      hardCaps: { maxChangePct: HARD_MAX_CHANGE_PCT, maxBudgetChangesPerDay: HARD_MAX_BUDGET_CHANGES_PER_DAY, maxAutoChangesPerRun: HARD_MAX_AUTO_CHANGES_PER_RUN },
      /** Apply mode only applies when this is true (mode apply, kill switch off, ceiling set). */
      canApply: settings.mode === 'apply' && !settings.killSwitch && caps.accountDailyBudgetCeiling != null,
      switchedAt: typeof state.switchedAt === 'string' ? state.switchedAt : null,
      switchedBy: typeof state.switchedBy === 'string' ? state.switchedBy : null,
    };
  }

  /**
   * Only the fields given change. `dailyBudgetCeiling` is the optimiser's owner cap
   * (accountDailyBudgetCeiling), so the Ads manager and the engine share one ceiling.
   */
  async updateSettings(organizationId: string, actor: EngineActor, patch: Record<string, unknown>) {
    this.assertWrite(actor);
    if (actor.source === 'auto') throw new ForbiddenException('Only a person can change the Meta engine settings');
    const row = await this.store.connectionRow(organizationId);
    if (!row) throw new BadRequestException('Connect Meta Ads first (Settings → Meta Ads)');
    const keys: (keyof EngineSettings)[] = Object.keys(DEFAULT_ENGINE_SETTINGS) as (keyof EngineSettings)[];
    const given = Object.fromEntries(Object.entries(patch ?? {}).filter(([k, v]) => v !== undefined && (keys as string[]).includes(k)));
    const prevRaw = (row.metadata.metaEngine ?? {}) as Record<string, unknown>;
    const prev = readEngineSettings(prevRaw);
    const next = readEngineSettings({ ...prev, ...given });
    if ('dailyBudgetCeiling' in (patch ?? {}) && patch.dailyBudgetCeiling !== undefined) {
      const c = patch.dailyBudgetCeiling;
      await this.optimizer.updateSettings(organizationId, this.adsActor(actor), { accountDailyBudgetCeiling: c === null || c === '' ? null : Number(c) });
    }
    const switched = next.mode !== prev.mode || next.killSwitch !== prev.killSwitch;
    await this.store.saveMetaKey(organizationId, 'metaEngine', {
      ...next,
      switchedAt: switched ? new Date().toISOString() : (prevRaw.switchedAt ?? null),
      switchedBy: switched ? actor.userId : (prevRaw.switchedBy ?? null),
    });
    return this.getSettings(organizationId, actor);
  }

  // --- The loop -------------------------------------------------------------------------------

  /**
   * One run. trigger daily = the scheduler (refused while the engine is off); a person or an AI
   * client may run it by hand, or as a dry run (decides and records, changes and saves nothing else).
   */
  async run(organizationId: string, actor: EngineActor, opts: { dryRun?: boolean; trigger?: 'daily' | 'manual' | 'mcp'; now?: Date } = {}) {
    this.assertWrite(actor);
    const now = opts.now ?? new Date();
    const dryRun = opts.dryRun === true;
    const trigger = opts.trigger ?? (actor.source === 'mcp' ? 'mcp' : actor.source === 'auto' ? 'daily' : 'manual');
    const settings = await this.settings(organizationId);
    if (settings.mode === 'off' && !dryRun) {
      throw new BadRequestException('The Meta engine is off. Switch it on (propose or apply) first, or run a dry run.');
    }
    const org = await this.store.orgInfo(organizationId);
    const day = zonedDateKey(now, org.timezone);
    const runId = await this.repo.insertRun({ organizationId, day, trigger, dryRun, mode: settings.mode, actorUserId: actor.userId });
    try {
      const out = await this.decideNow(organizationId, settings, now, org.timezone);
      let decisions = out.decisions;
      if (!dryRun && out.account) decisions = await this.applyAndSave(organizationId, day, decisions);
      const count = (o: string) => decisions.filter((d) => d.outcome === o).length;
      await this.repo.finishRun(organizationId, runId, {
        status: 'done',
        picture: out.picture,
        decisions,
        notes: out.notes,
        applied: count('apply'),
        proposed: count('propose'),
        skipped: count('skip'),
        error: null,
      });
      if (!dryRun && settings.notifyOwner && out.picture.yesterday) await this.notify(organizationId, out.picture.yesterday, decisions);
    } catch (err) {
      const message = (err as Error).message.slice(0, 300);
      await this.repo
        .finishRun(organizationId, runId, { status: 'failed', picture: {}, decisions: [], notes: [], applied: 0, proposed: 0, skipped: 0, error: message })
        .catch(() => undefined);
      throw err;
    }
    return this.repo.getRun(organizationId, runId);
  }

  /** Reads everything and decides (no write anywhere). */
  async decideNow(organizationId: string, settings: EngineSettings, now: Date, timezone: string) {
    const notes: EngineNote[] = [];
    const acct = await this.changes.account(organizationId);
    if (!acct) {
      notes.push({ code: 'not_connected', detail: 'Meta is not connected or no ad account is chosen (Settings → Meta Ads).' });
      return { account: null as AdsAccount | null, picture: {} as Record<string, any>, decisions: [] as EngineDecision[], notes };
    }
    const optimizer = readOptimizerSettings(acct.metadata.optimizer);
    const windowFrom = new Date(now.getTime() - settings.windowDays * 86400_000);
    const prevFrom = new Date(windowFrom.getTime() - settings.windowDays * 86400_000);
    const yStart = zonedDayStart(now, timezone, -1);
    const todayStart = zonedDayStart(now, timezone);
    const yKey = zonedDateKey(yStart, timezone);
    const live = ['ACTIVE'];
    const [win, yday, ads, adsets, campaigns, insights, prevInsights, ledgerY, ledgerW, changesToday] = await Promise.all([
      this.dashboard.getDashboard(organizationId, windowFrom, now, zonedDateKey(windowFrom, timezone), zonedDateKey(now, timezone)),
      this.dashboard.getDashboard(organizationId, yStart, new Date(todayStart.getTime() - 1), yKey, yKey),
      this.graph.list(`${acct.act}/ads`, acct.token, { fields: 'id,name,adset_id,campaign_id,effective_status,created_time', effective_status: live, limit: 200 }),
      this.graph.list(`${acct.act}/adsets`, acct.token, { fields: 'id,name,campaign_id,effective_status,daily_budget,created_time,learning_stage_info', effective_status: live, limit: 200 }),
      this.graph.list(`${acct.act}/campaigns`, acct.token, { fields: 'id,name,effective_status,daily_budget', effective_status: live, limit: 200 }),
      this.graph
        .list(`${acct.act}/insights`, acct.token, { level: 'ad', fields: 'ad_id,frequency,ctr', time_range: { since: isoDay(windowFrom), until: isoDay(now) }, limit: 500 })
        .catch(() => []),
      this.graph
        .list(`${acct.act}/insights`, acct.token, { level: 'ad', fields: 'ad_id,ctr', time_range: { since: isoDay(prevFrom), until: isoDay(windowFrom) }, limit: 500 })
        .catch(() => []),
      this.repo.adLeadSales(organizationId, yKey, zonedDateKey(todayStart, timezone), acct.currency).catch(() => null),
      this.repo.adLeadSales(organizationId, zonedDateKey(windowFrom, timezone), zonedDateKey(new Date(todayStart.getTime() + 86400_000), timezone), acct.currency).catch(() => null),
      this.repo.budgetChangesSince(organizationId, todayStart),
    ]);
    const budget = (minor: unknown) => (Number(minor) > 0 ? budgetFromMinorUnits(Number(minor), acct.currency) : null);
    const liveAds = ads.map((a) => ({
      id: String(a.id),
      name: String(a.name ?? ''),
      adsetId: String(a.adset_id ?? ''),
      campaignId: String(a.campaign_id ?? ''),
      active: a.effective_status === 'ACTIVE',
      createdTime: a.created_time ? String(a.created_time) : null,
    }));
    const liveAdsets = adsets.map((a) => ({
      id: String(a.id),
      name: String(a.name ?? ''),
      campaignId: String(a.campaign_id ?? ''),
      active: a.effective_status === 'ACTIVE',
      dailyBudget: budget(a.daily_budget),
      createdTime: a.created_time ? String(a.created_time) : null,
      learningStatus: a.learning_stage_info?.status ? String(a.learning_stage_info.status) : null,
    }));
    const liveCampaigns = campaigns.map((c) => ({ id: String(c.id), name: String(c.name ?? ''), active: c.effective_status === 'ACTIVE', dailyBudget: budget(c.daily_budget) }));
    const totalActiveDaily =
      liveCampaigns.reduce((a, c) => a + (c.active ? (c.dailyBudget ?? 0) : 0), 0) + liveAdsets.reduce((a, x) => a + (x.active ? (x.dailyBudget ?? 0) : 0), 0);

    const prevCtr = new Map<string, number>(prevInsights.map((r) => [String(r.ad_id), Number(r.ctr)]));
    const fatigue: FatigueStat[] = insights
      .map((r) => ({ adId: String(r.ad_id), frequency: Number(r.frequency), ctr: Number(r.ctr), prevCtr: prevCtr.get(String(r.ad_id)) ?? null }))
      .filter((f) => Number.isFinite(f.frequency) && Number.isFinite(f.ctr));
    const drafts = buildRecommendations({
      settings: { ...optimizer, windowDays: settings.windowDays },
      currency: acct.currency,
      account: { spend: win.summary.spend, leads: win.summary.leads, qualified: win.summary.funnel.qualified },
      ads: win.byAd.map(toOptimizerRow),
      adsets: win.byAdset.map(toOptimizerRow),
      liveAds,
      liveAdsets,
      liveCampaigns,
      fatigue,
    });
    const rowOf = (r: (typeof win.byAd)[number]) => ({
      objectId: r.objectId,
      spend: r.spend,
      leads: r.leads,
      qualified: r.funnel.qualified,
      visits: r.funnel.visited,
      sales: r.funnel.won,
      saleValue: r.funnel.saleValue,
    });

    // M3 creative verdicts (open pause proposals), M1 goal readiness, M2 audiences: read only.
    const owner: EngineActor = { userId: null, role: 'owner', source: 'auto' };
    const [creativeOpen, readiness, audienceStatus, goalOpen] = await Promise.all([
      this.creative ? this.creative.listProposals(organizationId, owner, 'open').catch(() => null) : Promise.resolve(null),
      this.goals.readiness(organizationId).catch(() => null),
      this.audiences.status(organizationId).catch(() => null),
      this.store.listRecommendations(organizationId, 'open', [GOAL_PROPOSAL_KIND]).catch(() => []),
    ]);
    const creativePauses = (creativeOpen?.proposals ?? [])
      .filter((p: any) => p.kind === 'pause' && p.adId)
      .map((p: any) => ({ proposalId: String(p.id), adId: String(p.adId), reason: String(p.reason || p.title || 'The creative learning report found this ad brings poor leads.') }));

    const { decisions, notes: ruleNotes } = decide({
      now,
      settings,
      caps: optimizer,
      currency: acct.currency,
      account: { spend: win.summary.spend, leads: win.summary.leads, qualified: win.summary.funnel.qualified },
      drafts,
      adRows: win.byAd.map(rowOf),
      adsetRows: win.byAdset.map(rowOf),
      ads: liveAds,
      adsets: liveAdsets,
      campaigns: liveCampaigns,
      creativePauses,
      budgetChangesToday: changesToday,
      totalActiveDaily,
    });
    notes.push(...ruleNotes);
    if (readiness && !readiness.signals.capiEnabled)
      notes.push({ code: 'capi_off', detail: 'Meta is not told about qualified leads and sales yet (Conversions API off). The engine judges on Leadhood numbers only.' });
    else if (readiness && !readiness.signals.datasetLinked)
      notes.push({ code: 'dataset_not_ready', detail: 'No Meta dataset is linked, so Meta cannot learn from your sales yet.' });
    if (goalOpen.length)
      notes.push({ code: 'goal_proposals', detail: `${goalOpen.length} ad set${goalOpen.length === 1 ? '' : 's'} can move to a goal that aims at buyers. The engine never does this by itself: see Ads manager → Move to better goals.` });
    if (audienceStatus && audienceStatus.switchState !== 'on')
      notes.push({ code: 'audiences_off', detail: 'Buyer audiences are off, so ads are not shown to people like your buyers yet (Meta ads → Audiences).' });
    if (!creativeOpen) notes.push({ code: 'creative_unavailable', detail: 'The creative learning report could not be read, so no creative verdicts were used.' });

    const picOf = (d: typeof win, from: string, to: string, ledger: Awaited<ReturnType<MetaEngineRepository['adLeadSales']>> | null) => ({
      ...moneyPicture({
        from,
        to,
        currency: acct.currency,
        spend: d.summary.spend,
        leads: d.summary.leads,
        qualified: d.summary.funnel.qualified,
        visits: d.summary.funnel.visited,
        sales: d.summary.funnel.won,
        saleValue: d.summary.funnel.saleValue,
      }),
      /** Sales recorded in the sales ledger in these days on leads from ads (any lead date). */
      ledger,
    });
    const picture = {
      yesterday: picOf(yday, yKey, yKey, ledgerY),
      window: { ...picOf(win, zonedDateKey(windowFrom, timezone), zonedDateKey(now, timezone), ledgerW), days: settings.windowDays },
      dailyBudget: { totalActive: Math.round(totalActiveDaily), ceiling: optimizer.accountDailyBudgetCeiling },
    };
    return { account: acct, picture, decisions, notes };
  }

  /** Saves proposals (optimiser rows), applies the ones allowed, returns decisions with ids. */
  private async applyAndSave(organizationId: string, day: string, decisions: EngineDecision[]): Promise<EngineDecision[]> {
    const toSave = decisions.filter((d) => d.outcome !== 'skip');
    await this.store.saveRecommendations(organizationId, day, toSave.map(toRecommendationDraft), OPTIMIZER_KINDS);
    const rows = await this.store.listRecommendations(organizationId, undefined, OPTIMIZER_KINDS);
    const byKey = new Map(rows.filter((r) => r.day === day).map((r) => [`${r.objectId}:${r.kind}`, r]));
    const out: (EngineDecision & { recommendationId?: string | null; changeId?: string | null; error?: string | null })[] = [];
    for (const d of decisions) {
      const rec = byKey.get(`${d.objectId}:${d.kind}`);
      const item: EngineDecision & { recommendationId?: string | null; changeId?: string | null; error?: string | null } = { ...d, recommendationId: rec?.id ?? null };
      if (d.outcome === 'apply') {
        if (!rec || rec.status !== 'open') {
          // The owner already decided on it today (dismissed or applied): never redo it.
          item.outcome = 'skip';
          item.blockedBy = 'once_a_day';
        } else {
          try {
            const res = await this.optimizer.apply(organizationId, this.adsActor(AUTO), rec.id);
            item.changeId = res.changeId;
          } catch (err) {
            item.outcome = 'propose';
            item.error = (err as Error).message.slice(0, 300);
          }
        }
      }
      out.push(item);
    }
    return out;
  }

  private async notify(organizationId: string, yesterday: ReturnType<typeof moneyPicture>, decisions: EngineDecision[]) {
    const applied = decisions.filter((d) => d.outcome === 'apply').length;
    const proposed = decisions.filter((d) => d.outcome === 'propose').length;
    const title = applied
      ? `Meta engine: ${applied} change${applied === 1 ? '' : 's'} made`
      : proposed
        ? `Meta engine: ${proposed} proposal${proposed === 1 ? '' : 's'}`
        : 'Meta engine: daily summary';
    const text = [...summaryLines(yesterday, decisions), applied ? 'Undo any change on the Meta engine page.' : 'See the Meta engine page.'].join('\n');
    for (const userId of await this.store.ownerAdminIds(organizationId)) {
      await this.notifications
        .createNotification(organizationId, userId, title, text.slice(0, 1000), 'workflow_alert', { href: PATH, event: 'meta_engine.daily' })
        .catch(() => undefined);
    }
  }

  // --- Report, proposals, approve / reject / undo ------------------------------------------------

  /** The owner page in one call: settings, latest run, open proposals, recent changes. */
  async report(organizationId: string, actor: EngineActor) {
    this.assertRead(actor);
    const [settings, runs, proposals, changes] = await Promise.all([
      this.getSettings(organizationId, actor),
      this.repo.listRuns(organizationId, 10),
      this.proposals(organizationId, actor),
      this.changes.list(organizationId, 30),
    ]);
    const latest = runs[0] ?? null;
    const latestReal = runs.find((r) => !r.dryRun) ?? null;
    return {
      ...settings,
      latestRun: latest,
      latestRealRun: latestReal,
      runs: runs.map(({ decisions: _d, picture: _p, ...rest }) => rest),
      proposals: proposals.proposals,
      changes: changes.changes.map((c) => ({
        id: c.id,
        level: c.level,
        objectId: c.objectId,
        objectName: c.objectName,
        action: c.action,
        before: c.before,
        after: c.after,
        source: c.source,
        recommendationId: c.recommendationId,
        createdAt: c.createdAt,
        undoneAt: c.undoneAt,
        canUndo: c.canUndo,
      })),
    };
  }

  async runs(organizationId: string, actor: EngineActor, limit = 20) {
    this.assertRead(actor);
    return { runs: await this.repo.listRuns(organizationId, limit) };
  }

  async getRun(organizationId: string, actor: EngineActor, id: string) {
    this.assertRead(actor);
    assertUuid(id, 'Run');
    const run = await this.repo.getRun(organizationId, id);
    if (!run) throw new NotFoundException('Run not found');
    return run;
  }

  /** Open proposals (pause, budget up / down, tired creative) from the engine and the optimiser. */
  async proposals(organizationId: string, actor: EngineActor) {
    this.assertRead(actor);
    const rows = await this.store.listRecommendations(organizationId, 'open', OPTIMIZER_KINDS);
    return {
      proposals: rows.map((r) => ({
        id: r.id,
        day: r.day,
        level: r.level,
        objectId: r.objectId,
        objectName: r.objectName,
        kind: r.kind,
        reason: r.reason,
        detail: r.detail,
        evidence: r.metrics,
        proposed: r.proposed,
        blockedBy: (r.metrics as Record<string, unknown>)?.blockedBy ?? null,
        fromEngine: (r.metrics as Record<string, unknown>)?.engine === 'm4',
        canApprove: r.kind !== 'refresh_creative',
        error: r.error,
        createdAt: r.createdAt,
      })),
    };
  }

  /** A person (web or AI client) approves one proposal: same apply as the Ads manager, with undo. */
  async approve(organizationId: string, actor: EngineActor, id: string) {
    this.assertWrite(actor);
    if (actor.source === 'auto') throw new ForbiddenException('Only a person can approve a proposal');
    assertUuid(id, 'Proposal');
    const rec = await this.store.getRecommendation(organizationId, id);
    if (!rec || !(OPTIMIZER_KINDS as string[]).includes(rec.kind)) throw new NotFoundException('Proposal not found');
    const result = await this.optimizer.apply(organizationId, this.adsActor(actor), id);
    const creativeId = (rec.metrics as Record<string, unknown>)?.creativeProposalId;
    if (typeof creativeId === 'string' && actor.userId && this.creative) {
      await this.creative.accept(organizationId, { userId: actor.userId, role: actor.role, source: actor.source } as any, creativeId).catch(() => undefined);
    }
    return result;
  }

  async reject(organizationId: string, actor: EngineActor, id: string, note?: string | null) {
    this.assertWrite(actor);
    assertUuid(id, 'Proposal');
    const rec = await this.store.getRecommendation(organizationId, id);
    if (!rec || !(OPTIMIZER_KINDS as string[]).includes(rec.kind)) throw new NotFoundException('Proposal not found');
    const result = await this.optimizer.dismiss(organizationId, this.adsActor(actor), id);
    const creativeId = (rec.metrics as Record<string, unknown>)?.creativeProposalId;
    if (typeof creativeId === 'string' && this.creative) {
      await this.creative.dismiss(organizationId, { userId: actor.userId, role: actor.role, source: actor.source } as any, creativeId, note ?? null).catch(() => undefined);
    }
    return result;
  }

  /** Puts back the value from before an applied change (the Ads manager's change log undo). */
  async undo(organizationId: string, actor: EngineActor, changeId: string) {
    this.assertWrite(actor);
    if (actor.source === 'auto') throw new ForbiddenException('Only a person can undo a change');
    return this.changes.undo(organizationId, this.adsActor(actor), changeId);
  }

  /** The scheduler's entry: one org's daily run (logged, never thrown). */
  async runDaily(organizationId: string, now = new Date()) {
    try {
      return await this.run(organizationId, AUTO, { trigger: 'daily', now });
    } catch (err) {
      this.logger.warn(`Meta engine run failed for ${organizationId}: ${(err as Error).message}`);
      return null;
    }
  }
}
