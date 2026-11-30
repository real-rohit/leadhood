import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import { normalizeAdAccountId } from '../meta-ads/meta-ads.types.js';
import { MetaAdsManagerGraph } from './meta-ads-manager.graph.js';
import { MetaAdsManagerStore } from './meta-ads-manager.store.js';
import {
  MetaAdChangesService,
  assertUuid,
  isAdsManager,
  type AdsAccount,
  type AdsActor,
} from './meta-ad-changes.service.js';
import { readCapiSettings } from '../meta-ads/meta-capi.util.js';
import {
  CONVERSION_LEADS_RULES,
  GOAL_PROPOSAL_KIND,
  META_GOAL_DOCS,
  STAGE_EVENT_NAME,
  goalCatalog,
  goalCopyPayload,
  goalProposals,
  migrationRows,
  pickStage,
  type GoalSignals,
  type LiveGoalAdset,
  type StagePick,
} from './meta-goals.util.js';

const adsManagerUrl = (act: string, campaignId: string) =>
  `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act.replace('act_', '')}&selected_campaign_ids=${campaignId}`;

/** What the owner does once in Events Manager so Meta optimises for the chosen stage. */
export const CONVERSION_LEADS_SETUP_STEPS = [
  'Open Events Manager → your dataset (the one in Settings → Meta Ads → Conversions API) → Conversion leads.',
  'Check that the stages Leadhood sends are listed: Lead, Qualified, Visit, Purchase.',
  'In the Optimization Target step, choose the stage Leadhood recommends.',
  "Keep the dataset the same afterwards: changing it restarts Meta's training.",
];

/**
 * Package M1: aim the ads at buyers.
 * - readiness: can the business use Meta's conversion-leads goal, on which funnel stage, and why not.
 * - migration: every running ad set with its goal now and what it should move to; "move" rows are
 *   saved as proposals beside the optimiser's recommendations (kind switch_goal). Nothing changes on
 *   Meta until an owner or admin applies one: that makes a PAUSED copy of the ad set with the new
 *   goal and the same ads, logged in the change log (undo deletes the copy). Never auto-applied.
 */
@Injectable()
export class MetaGoalsService {
  private readonly logger = new Logger(MetaGoalsService.name);

  constructor(
    private readonly store: MetaAdsManagerStore,
    private readonly graph: MetaAdsManagerGraph,
    private readonly changes: MetaAdChangesService,
  ) {}

  /** Signals + stage pick for an org (reads the CRM only, no Meta call). */
  async pick(
    organizationId: string,
    metadata?: Record<string, any> | null,
  ): Promise<{ signals: GoalSignals; pick: StagePick }> {
    const meta =
      metadata ??
      (await this.store.connectionRow(organizationId))?.metadata ??
      {};
    const signals = await this.store.goalSignals(organizationId, meta);
    return { signals, pick: pickStage(signals) };
  }

  /** The readiness panel and the stage picker (managers can read; same as REST and MCP). */
  async readiness(organizationId: string) {
    const row = await this.store.connectionRow(organizationId);
    const { signals, pick } = await this.pick(
      organizationId,
      row?.metadata ?? {},
    );
    return {
      connected: Boolean(row?.adAccountId),
      recommendedStage: pick.recommended,
      recommendedEvent: pick.recommended
        ? STAGE_EVENT_NAME[pick.recommended]
        : null,
      why: pick.why,
      stages: pick.stages,
      signals: {
        capiEnabled: signals.capiEnabled,
        datasetLinked: !!signals.datasetId,
        formLeadsLast28Days: signals.formLeadsLast28Days,
        leadAdsSentLast7Days: signals.leadAdsSentLast7Days,
        lastLeadAdsError: signals.lastLeadAdsError,
      },
      rules: CONVERSION_LEADS_RULES,
      catalog: goalCatalog(),
      setupSteps: CONVERSION_LEADS_SETUP_STEPS,
      docs: META_GOAL_DOCS,
    };
  }

  /** Running ad sets with their goal and campaign, read from the ad account. */
  private async liveAdsets(acct: AdsAccount): Promise<LiveGoalAdset[]> {
    const rows = await this.graph.list(
      `${acct.act}/adsets`,
      acct.token,
      {
        fields:
          'id,name,campaign_id,effective_status,optimization_goal,destination_type,promoted_object,campaign{name,objective}',
        effective_status: ['ACTIVE'],
        limit: 200,
      },
      4,
    );
    return rows.map((a) => ({
      id: String(a.id),
      name: String(a.name ?? a.id),
      campaignId: String(a.campaign_id ?? a.campaign?.id ?? ''),
      campaignName: String(a.campaign?.name ?? a.campaign_id ?? ''),
      campaignObjective: a.campaign?.objective ?? null,
      effectiveStatus: String(a.effective_status ?? ''),
      optimizationGoal: a.optimization_goal ?? null,
      destinationType: a.destination_type ?? null,
      promotedObject:
        a.promoted_object && typeof a.promoted_object === 'object'
          ? a.promoted_object
          : null,
    }));
  }

  private proposalView(
    r: Awaited<ReturnType<MetaAdsManagerStore['listRecommendations']>>[number],
  ) {
    return {
      id: r.id,
      day: r.day,
      objectId: r.objectId,
      objectName: r.objectName,
      kind: r.kind,
      detail: r.detail,
      metrics: r.metrics,
      proposed: r.proposed,
      status: r.status,
      canApply: r.status === 'open',
      appliedChangeId: r.appliedChangeId,
      appliedAt: r.appliedAt,
      error: r.error,
    };
  }

  /**
   * The migration guide. Read-only on Meta; with refresh=true the "move" rows are saved as proposals
   * (open ones that no longer hold expire). Proposals are listed either way.
   */
  async migration(organizationId: string, opts: { refresh?: boolean } = {}) {
    const acct = await this.changes.account(organizationId);
    if (!acct)
      return {
        connected: false as const,
        rows: [],
        proposals: [],
        recommendedStage: null,
        why: null,
      };
    const [{ pick }, adsets] = await Promise.all([
      this.pick(organizationId, acct.metadata),
      this.liveAdsets(acct),
    ]);
    const datasetId = readCapiSettings(acct.metadata).datasetId || null;
    const rows = migrationRows(adsets, pick, datasetId);
    if (opts.refresh) {
      const org = await this.store.orgInfo(organizationId);
      await this.store.saveRecommendations(
        organizationId,
        zonedDateKey(new Date(), org.timezone),
        goalProposals(rows, pick),
        [GOAL_PROPOSAL_KIND],
      );
    }
    const proposals = await this.store.listRecommendations(
      organizationId,
      undefined,
      [GOAL_PROPOSAL_KIND],
    );
    return {
      connected: true as const,
      recommendedStage: pick.recommended,
      why: pick.why,
      rows,
      counts: rows.reduce<Record<string, number>>(
        (a, r) => ({ ...a, [r.verdict]: (a[r.verdict] ?? 0) + 1 }),
        {},
      ),
      proposals: proposals.map((r) => this.proposalView(r)),
      autoApply: false,
      setupSteps: CONVERSION_LEADS_SETUP_STEPS,
    };
  }

  /**
   * Owner / admin: apply one goal proposal. Makes a PAUSED copy of the ad set with Conversion leads
   * (QUALITY_LEAD + the dataset) and the same ads, in the same campaign. The old ad set keeps running
   * untouched; the owner starts the copy and pauses the old one. Logged as goal_copy (undo deletes it).
   */
  async applyProposal(organizationId: string, actor: AdsActor, id: string) {
    if (actor.source === 'auto')
      throw new ForbiddenException(
        'Goal proposals are never applied automatically',
      );
    if (!isAdsManager(actor.role))
      throw new ForbiddenException(
        'Only an owner or admin can apply goal proposals',
      );
    assertUuid(id, 'Proposal');
    const rec = await this.store.getRecommendation(organizationId, id);
    if (!rec || rec.kind !== GOAL_PROPOSAL_KIND)
      throw new NotFoundException('Proposal not found');
    if (rec.status !== 'open')
      throw new BadRequestException('This proposal is no longer open.');
    const acct = await this.changes.accountOrThrow(organizationId);
    const { pick } = await this.pick(organizationId, acct.metadata);
    const datasetId = readCapiSettings(acct.metadata).enabled
      ? readCapiSettings(acct.metadata).datasetId || null
      : null;
    if (!pick.recommended || !datasetId)
      throw new BadRequestException(
        `Conversion leads is not ready any more: ${pick.why}`,
      );
    const old = await this.graph.call('GET', rec.objectId, acct.token, {
      fields:
        'account_id,name,campaign_id,status,effective_status,targeting,billing_event,bid_strategy,bid_amount,daily_budget,lifetime_budget,end_time,optimization_goal,destination_type,promoted_object',
    });
    if (normalizeAdAccountId(String(old.account_id || '')) !== acct.act)
      throw new BadRequestException('That is not in this ad account');
    let made: { id: string } | null = null;
    try {
      made = await this.graph.call(
        'POST',
        `${acct.act}/adsets`,
        acct.token,
        goalCopyPayload(old, datasetId),
      );
      const ads = await this.graph.list(
        `${rec.objectId}/ads`,
        acct.token,
        { fields: 'id,name,creative{id},effective_status', limit: 50 },
        2,
      );
      let copied = 0;
      for (const ad of ads.filter(
        (a) =>
          a.creative?.id &&
          !['DELETED', 'ARCHIVED'].includes(String(a.effective_status)),
      )) {
        await this.graph.call('POST', `${acct.act}/ads`, acct.token, {
          name: String(ad.name ?? 'Ad').slice(0, 200),
          adset_id: made!.id,
          creative: { creative_id: String(ad.creative.id) },
          status: 'PAUSED',
        });
        copied += 1;
      }
      if (!copied)
        throw new BadRequestException('The ad set has no ads to copy.');
      const change = await this.store.insertChange({
        organizationId,
        recommendationId: rec.id,
        level: 'adset',
        objectId: rec.objectId,
        objectName: old.name ? String(old.name).slice(0, 512) : rec.objectName,
        action: 'goal_copy',
        before: {
          optimizationGoal: old.optimization_goal ?? null,
          status: old.status ?? null,
        },
        after: {
          adsetId: String(made!.id),
          optimizationGoal: 'QUALITY_LEAD',
          stage: pick.recommended,
          datasetId,
          ads: copied,
          status: 'PAUSED',
        },
        source: actor.source ?? 'web',
        actorUserId: actor.userId,
      });
      await this.store.updateRecommendation(organizationId, rec.id, {
        status: 'applied',
        auto: false,
        appliedChangeId: change.id,
        appliedBy: actor.userId,
        appliedAt: new Date(),
        error: null,
      });
      return {
        applied: true,
        proposalId: rec.id,
        changeId: change.id,
        copyAdsetId: String(made!.id),
        adsCopied: copied,
        stage: pick.recommended,
        startsPaused: true,
        adsManagerUrl: old.campaign_id
          ? adsManagerUrl(acct.act, String(old.campaign_id))
          : null,
        next: `The copy is paused. In Events Manager pick ${STAGE_EVENT_NAME[pick.recommended]} as the optimisation target, then start the copy and pause the old ad set (both from the live campaigns list, both with undo).`,
      };
    } catch (err) {
      if (made?.id)
        await this.graph
          .call('DELETE', String(made.id), acct.token)
          .catch(() => undefined);
      await this.store
        .updateRecommendation(organizationId, rec.id, {
          error: (err as Error).message.slice(0, 300),
        })
        .catch(() => undefined);
      this.logger.warn(
        `Goal proposal ${rec.id} failed: ${(err as Error).message}`,
      );
      throw err;
    }
  }

  /** Owner / admin: close a proposal without applying it. */
  async dismissProposal(organizationId: string, actor: AdsActor, id: string) {
    if (!isAdsManager(actor.role))
      throw new ForbiddenException(
        'Only an owner or admin can dismiss goal proposals',
      );
    assertUuid(id, 'Proposal');
    const rec = await this.store.getRecommendation(organizationId, id);
    if (!rec || rec.kind !== GOAL_PROPOSAL_KIND)
      throw new NotFoundException('Proposal not found');
    if (rec.status !== 'open')
      throw new BadRequestException('This proposal is no longer open.');
    await this.store.updateRecommendation(organizationId, rec.id, {
      status: 'dismissed',
    });
    return { dismissed: true, proposalId: rec.id };
  }
}
