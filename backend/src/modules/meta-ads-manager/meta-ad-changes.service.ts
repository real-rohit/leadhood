import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { normalizeAdAccountId } from '../meta-ads/meta-ads.types.js';
import { MetaAdsManagerGraph } from './meta-ads-manager.graph.js';
import { MetaAdsManagerStore } from './meta-ads-manager.store.js';
import { budgetFromMinorUnits, budgetMinorUnits, type CampaignAudienceIds } from './meta-campaign.util.js';
import { budgetGuard, readBudgetCaps, resumeGuard, type BudgetCaps } from './meta-goals.util.js';
import { zonedDayStart } from '../../shared/utils/org-timezone.util.js';

export interface AdsActor {
  userId: string | null;
  role: string;
  /** web | mcp | auto */
  source?: 'web' | 'mcp' | 'auto';
}

export const isAdsManager = (role: string) => ['owner', 'admin', 'super_admin'].includes(role);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const assertUuid = (id: string, what: string) => {
  if (!UUID_RE.test(String(id || ''))) throw new NotFoundException(`${what} not found`);
};
export const assertMetaId = (id: string, what: string) => {
  if (!/^\d{5,32}$/.test(String(id || ''))) throw new BadRequestException(`Unknown ${what}`);
};

export interface AdsAccount {
  act: string;
  token: string;
  currency: string;
  pageId: string | null;
  metadata: Record<string, any>;
  audiences: CampaignAudienceIds & { enabled: boolean; seedSize: number; exclusionSize: number };
}

/**
 * The org's ad account for the ads manager (token from MetaTokenService, purpose 'ads') and every
 * change made on a live campaign, ad set or ad: status and daily budget, each logged with the
 * value before so it can be undone.
 */
@Injectable()
export class MetaAdChangesService {
  constructor(
    private readonly store: MetaAdsManagerStore,
    private readonly graph: MetaAdsManagerGraph,
    private readonly tokens: MetaTokenService,
  ) {}

  /** Null when Meta is not connected (no token or no ad account). */
  async account(organizationId: string): Promise<AdsAccount | null> {
    const [row, tokenResult, unified] = await Promise.all([
      this.store.connectionRow(organizationId),
      this.tokens.get(organizationId, 'ads'),
      this.tokens.unified(organizationId).catch(() => null),
    ]);
    const adAccountId = row?.adAccountId || unified?.assets.adAccounts[0] || null;
    if (!tokenResult?.token || !adAccountId) return null;
    const act = normalizeAdAccountId(adAccountId);
    const metadata = row?.metadata ?? {};
    let currency: string | null = typeof metadata.adAccountCurrency === 'string' ? metadata.adAccountCurrency : null;
    if (!currency) {
      const acct = await this.graph.call('GET', act, tokenResult.token, { fields: 'currency' }).catch(() => null);
      currency = acct?.currency ? String(acct.currency) : null;
      if (currency && row) await this.store.saveMetaKey(organizationId, 'adAccountCurrency', currency).catch(() => undefined);
    }
    const state = (metadata.audienceState ?? {}) as Record<string, any>;
    const enabled = metadata.audiences?.enabled === true;
    return {
      act,
      token: tokenResult.token,
      currency: currency || 'INR',
      pageId: row?.pageId || unified?.assets.pages[0] || null,
      metadata,
      audiences: {
        enabled,
        seedId: enabled && Number(state.seedSent ?? 0) > 0 ? (state.seedId ?? null) : null,
        lookalikeId: enabled ? (state.lookalikeId ?? null) : null,
        exclusionId: enabled && Number(state.exclusionSent ?? 0) > 0 ? (state.exclusionId ?? null) : null,
        seedSize: Number(state.seedSent ?? 0),
        exclusionSize: Number(state.exclusionSent ?? 0),
      },
    };
  }

  async accountOrThrow(organizationId: string): Promise<AdsAccount> {
    const a = await this.account(organizationId);
    if (!a) throw new BadRequestException('Connect Meta first (Settings → Meta Ads) and choose the ad account.');
    return a;
  }

  private assertManager(actor: AdsActor) {
    if (actor.source !== 'auto' && !isAdsManager(actor.role)) {
      throw new ForbiddenException('Only an owner or admin can change Meta ads (it spends the ad account money)');
    }
  }

  /** Reads the object and checks it lives in this org's ad account. */
  private async owned(acct: AdsAccount, objectId: string, fields: string) {
    assertMetaId(objectId, 'ad object');
    const o = await this.graph.call('GET', objectId, acct.token, { fields: `account_id,name,${fields}` });
    if (normalizeAdAccountId(String(o.account_id || '')) !== acct.act) throw new BadRequestException('That is not in this ad account');
    return o;
  }

  /** Pause or resume a campaign, ad set or ad. */
  async setStatus(
    organizationId: string,
    actor: AdsActor,
    input: { level: 'campaign' | 'adset' | 'ad'; objectId: string; status: 'PAUSED' | 'ACTIVE'; recommendationId?: string | null; draftId?: string | null; action?: 'publish' },
  ) {
    this.assertManager(actor);
    if (!['campaign', 'adset', 'ad'].includes(input.level)) throw new BadRequestException('level must be campaign, adset or ad');
    if (input.status !== 'PAUSED' && input.status !== 'ACTIVE') throw new BadRequestException('status must be PAUSED or ACTIVE');
    const acct = await this.accountOrThrow(organizationId);
    const o = await this.owned(acct, input.objectId, input.level === 'ad' ? 'status' : 'status,daily_budget');
    if (o.status === input.status) return { changed: false as const, objectId: input.objectId, name: o.name ?? null, status: input.status };
    if (input.status === 'ACTIVE' && input.level !== 'ad' && Number(o.daily_budget) > 0) {
      // M1 owner caps: starting something with its own daily budget adds to the account's total.
      const refused = resumeGuard({
        caps: this.caps(acct),
        dailyBudget: budgetFromMinorUnits(Number(o.daily_budget), acct.currency),
        totalActiveDaily: await this.activeDailyTotal(acct),
        automated: this.automated(actor, input.recommendationId),
        currency: acct.currency,
      });
      if (refused) throw new BadRequestException(refused);
    }
    await this.graph.call('POST', input.objectId, acct.token, { status: input.status });
    const change = await this.store.insertChange({
      organizationId,
      recommendationId: input.recommendationId ?? null,
      draftId: input.draftId ?? null,
      level: input.level,
      objectId: input.objectId,
      objectName: o.name ? String(o.name).slice(0, 512) : null,
      action: input.action ?? (input.status === 'PAUSED' ? 'pause' : 'resume'),
      before: { status: o.status ?? null },
      after: { status: input.status },
      source: actor.source ?? 'web',
      actorUserId: actor.userId,
    });
    return { changed: true as const, changeId: change.id, objectId: input.objectId, name: o.name ?? null, status: input.status };
  }

  /** Daily budget of a campaign or ad set, in the ad account currency. */
  async setDailyBudget(
    organizationId: string,
    actor: AdsActor,
    input: { level: 'campaign' | 'adset'; objectId: string; dailyBudget: number; recommendationId?: string | null },
  ) {
    this.assertManager(actor);
    if (input.level !== 'campaign' && input.level !== 'adset') throw new BadRequestException('level must be campaign or adset');
    const next = Math.round(Number(input.dailyBudget));
    if (!Number.isFinite(next) || next < 100 || next > 500000) throw new BadRequestException('Daily budget must be 100 to 5,00,000');
    const acct = await this.accountOrThrow(organizationId);
    const o = await this.owned(acct, input.objectId, 'daily_budget,status,effective_status');
    const beforeMinor = Number(o.daily_budget);
    if (!Number.isFinite(beforeMinor) || beforeMinor <= 0) {
      throw new BadRequestException(
        input.level === 'campaign' ? 'This campaign has no daily budget: the budget is on its ad sets.' : 'This ad set has no daily budget: the budget is on its campaign.',
      );
    }
    const before = budgetFromMinorUnits(beforeMinor, acct.currency);
    if (before === next) return { changed: false as const, objectId: input.objectId, name: o.name ?? null, dailyBudget: next, currency: acct.currency };
    // M1 owner caps: ceiling on the total (needed before any increase); for proposals, the daily run
    // and AI clients also the step size and one change a day.
    const automated = this.automated(actor, input.recommendationId);
    const refused = budgetGuard({
      caps: this.caps(acct),
      before,
      next,
      automated,
      totalActiveDaily: next > before ? await this.activeDailyTotal(acct) : 0,
      objectActive: o.effective_status === 'ACTIVE' || o.status === 'ACTIVE',
      changesToday: automated ? await this.store.budgetChangesSince(organizationId, input.objectId, await this.dayStart(organizationId)) : 0,
      currency: acct.currency,
    });
    if (refused) throw new BadRequestException(refused);
    await this.graph.call('POST', input.objectId, acct.token, { daily_budget: budgetMinorUnits(next, acct.currency) });
    const change = await this.store.insertChange({
      organizationId,
      recommendationId: input.recommendationId ?? null,
      level: input.level,
      objectId: input.objectId,
      objectName: o.name ? String(o.name).slice(0, 512) : null,
      action: 'set_budget',
      before: { dailyBudget: before, currency: acct.currency },
      after: { dailyBudget: next, currency: acct.currency },
      source: actor.source ?? 'web',
      actorUserId: actor.userId,
    });
    return { changed: true as const, changeId: change.id, objectId: input.objectId, name: o.name ?? null, dailyBudget: next, previousDailyBudget: before, currency: acct.currency };
  }

  // --- M1 owner caps ---------------------------------------------------------------------------

  caps(acct: Pick<AdsAccount, 'metadata'>): BudgetCaps {
    return readBudgetCaps(acct.metadata?.optimizer);
  }

  /** A proposal, the daily run or an AI client: the step and once-a-day caps apply. */
  private automated(actor: AdsActor, recommendationId?: string | null): boolean {
    return actor.source === 'auto' || actor.source === 'mcp' || !!recommendationId;
  }

  private async dayStart(organizationId: string): Promise<Date> {
    const org = await this.store.orgInfo(organizationId);
    return zonedDayStart(new Date(), org.timezone);
  }

  /** Daily budget of everything running: campaign budgets, and ad set budgets under running campaigns. */
  async activeDailyTotal(acct: AdsAccount): Promise<number> {
    const [campaigns, adsets] = await Promise.all([
      this.graph.list(`${acct.act}/campaigns`, acct.token, { fields: 'id,effective_status,daily_budget', effective_status: ['ACTIVE'], limit: 200 }),
      this.graph.list(`${acct.act}/adsets`, acct.token, { fields: 'id,campaign_id,effective_status,daily_budget', effective_status: ['ACTIVE'], limit: 200 }),
    ]);
    const minor = (v: unknown) => (Number(v) > 0 ? budgetFromMinorUnits(Number(v), acct.currency) : 0);
    return campaigns.reduce((a, c) => a + minor(c.daily_budget), 0) + adsets.reduce((a, x) => a + minor(x.daily_budget), 0);
  }

  async list(organizationId: string, limit = 50) {
    const rows = await this.store.listChanges(organizationId, limit);
    return { changes: rows.map((c) => ({ ...c, canUndo: !c.undoneAt })) };
  }

  /** Puts back the value from before the change (status or daily budget). */
  async undo(organizationId: string, actor: AdsActor, changeId: string) {
    this.assertManager(actor);
    assertUuid(changeId, 'Change');
    const change = await this.store.getChange(organizationId, changeId);
    if (!change) throw new NotFoundException('Change not found');
    if (change.undoneAt) throw new BadRequestException('This change was already undone');
    const acct = await this.accountOrThrow(organizationId);
    await this.owned(acct, change.objectId, 'status');
    const before = (change.before ?? {}) as Record<string, any>;
    const after: Record<string, any> = change.after ?? {};
    if (change.action === 'goal_copy') {
      // M1: the paused copy with the new goal is deleted (refused once it runs: pause it first).
      const copyId = String(after.adsetId || '');
      const copy = await this.owned(acct, copyId, 'status,effective_status');
      if (copy.status === 'ACTIVE') throw new BadRequestException('The copy with the new goal is running. Pause it first, then undo.');
      await this.graph.call('DELETE', copyId, acct.token);
      await this.store.markChangeUndone(organizationId, change.id, actor.userId);
      if (change.recommendationId) {
        await this.store.updateRecommendation(organizationId, change.recommendationId, { status: 'dismissed' }).catch(() => undefined);
      }
      return { undone: true, changeId: change.id, objectId: change.objectId, name: change.objectName, action: change.action, restored: { deletedAdsetId: copyId } };
    }
    if (change.action === 'set_budget') {
      const amount = Number(before.dailyBudget);
      if (!Number.isFinite(amount) || amount <= 0) throw new BadRequestException('The earlier budget is not known');
      await this.graph.call('POST', change.objectId, acct.token, { daily_budget: budgetMinorUnits(amount, acct.currency) });
    } else {
      const status = before.status === 'ACTIVE' ? 'ACTIVE' : 'PAUSED';
      await this.graph.call('POST', change.objectId, acct.token, { status });
    }
    await this.store.markChangeUndone(organizationId, change.id, actor.userId);
    // The recommendation behind it is closed, so the daily run does not apply it again today.
    if (change.recommendationId) {
      await this.store.updateRecommendation(organizationId, change.recommendationId, { status: 'dismissed' }).catch(() => undefined);
    }
    return { undone: true, changeId: change.id, objectId: change.objectId, name: change.objectName, action: change.action, restored: before };
  }
}
