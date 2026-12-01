import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { MetaAdsDashboardService } from '../../meta-ads/meta-ads-dashboard.service.js';
import { MetaCampaignBuilderService } from '../../meta-ads-manager/meta-campaign-builder.service.js';
import { MetaAdChangesService } from '../../meta-ads-manager/meta-ad-changes.service.js';
import type {
  CreativeTagKey,
  MetaCreativeProposalRow,
} from '../../../core/database/schema/meta_creative_learning.js';
import { isUuid } from '../../sales/sales-db.util.js';
import { CreativeLearningRepository } from './creative-learning.repository.js';
import {
  CreativeSyncService,
  type CreativeSyncResult,
} from './creative-sync.service.js';
import { DEFAULT_FATIGUE_RULES, weekStartOf } from './creative-checks.util.js';
import {
  REPORT_CAVEATS,
  attributeGroups,
  creativeOutcomes,
  varietyByAdset,
  type AdSpend,
  type AttributeGroup,
  type CreativeOutcomeRow,
} from './creative-insights.util.js';
import {
  checkBrief,
  draftSpecFromBrief,
  isBrief,
  newCreativeProposals,
  pauseAndRefreshProposals,
  varietyProposals,
  type CreativeBrief,
  type ProposalDraft,
  type ProposalInput,
} from './creative-proposals.util.js';
import {
  DEFAULT_CREATIVE_SETTINGS,
  patchCreativeSettings,
  readCreativeSettings,
  type CreativeLearningSettings,
} from './creative-settings.util.js';
import {
  VERDICT_LABEL,
  assertCorrelationWording,
  comparisonSentence,
} from './creative-stats.util.js';
import {
  CREATIVE_TAG_KEYS,
  mergeTag,
  personTag,
} from './creative-tags.util.js';

export const CREATIVE_BRIEF_OP = 'meta_creative_brief';

export interface CreativeActor {
  userId: string | null;
  role: string;
  /** web | mcp | auto (auto = a background job, never a person). */
  source: 'web' | 'mcp' | 'auto';
}

const READERS = new Set(['owner', 'admin', 'manager', 'super_admin']);
const WRITERS = new Set(['owner', 'admin', 'super_admin']);

/**
 * Creative learning (package M3): which creatives and which attributes go with qualified leads and
 * sales, which are tired, which bring junk; weekly report; proposals that become campaign drafts
 * only when a person accepts them. Reads: owner, admin, manager. Changes: owner or admin.
 */
@Injectable()
export class CreativeLearningService {
  constructor(
    private readonly repo: CreativeLearningRepository,
    private readonly sync: CreativeSyncService,
    private readonly dashboard: MetaAdsDashboardService,
    private readonly builder: MetaCampaignBuilderService,
    private readonly accounts: MetaAdChangesService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  assertRead(actor: CreativeActor) {
    if (!READERS.has(actor.role))
      throw new ForbiddenException(
        'Only an owner, admin or manager can see this',
      );
  }

  assertWrite(actor: CreativeActor) {
    if (!WRITERS.has(actor.role))
      throw new ForbiddenException('Only an owner or admin can change this');
  }

  async settings(organizationId: string): Promise<CreativeLearningSettings> {
    return readCreativeSettings(await this.repo.settingsRaw(organizationId));
  }

  async getSettings(organizationId: string, actor: CreativeActor) {
    this.assertRead(actor);
    return {
      settings: await this.settings(organizationId),
      defaults: DEFAULT_CREATIVE_SETTINGS,
    };
  }

  async updateSettings(
    organizationId: string,
    actor: CreativeActor,
    patch: Record<string, unknown>,
  ) {
    this.assertWrite(actor);
    const next = patchCreativeSettings(
      await this.settings(organizationId),
      patch ?? {},
    );
    await this.repo.saveSettings(
      organizationId,
      next as unknown as Record<string, unknown>,
      actor.userId,
    );
    return { settings: next };
  }

  async runSync(
    organizationId: string,
    actor: CreativeActor,
  ): Promise<CreativeSyncResult> {
    this.assertWrite(actor);
    return this.sync.sync(organizationId);
  }

  /** Everything the page shows, computed now (no model call, nothing written). */
  async overview(
    organizationId: string,
    actor: CreativeActor,
    opts: { days?: number; now?: Date } = {},
  ) {
    this.assertRead(actor);
    return this.compute(organizationId, opts);
  }

  private async compute(
    organizationId: string,
    opts: { days?: number; now?: Date } = {},
  ) {
    const now = opts.now ?? new Date();
    const settings = await this.settings(organizationId);
    const days = Math.min(
      365,
      Math.max(7, Math.round(opts.days ?? settings.lookbackDays)),
    );
    const from = new Date(now.getTime() - days * 86400_000);
    const rules = {
      minLeads: settings.minLeads,
      minEvents: settings.minEvents,
    };
    const fatigueRules = {
      ...DEFAULT_FATIGUE_RULES,
      frequency: settings.fatigueFrequency,
    };
    const [dash, creatives, leads, weekly, selling, currency] =
      await Promise.all([
        this.dashboard.getDashboard(organizationId, from, now),
        this.repo.creatives(organizationId),
        this.repo.adLeads(organizationId, from),
        this.repo.weekly(
          organizationId,
          new Date(now.getTime() - Math.max(days, 56) * 86400_000),
        ),
        this.repo.selling(
          organizationId,
          new Date(now.getTime() - 180 * 86400_000),
        ),
        this.currency(organizationId),
      ]);
    const spend: AdSpend[] = dash.byAd.map((r) => ({
      adId: r.objectId,
      adName: r.objectName,
      spend: r.spend,
      impressions: r.impressions,
      clicks: r.clicks,
      metaLeads: r.leads,
    }));
    const rows = creativeOutcomes(
      creatives,
      spend,
      leads,
      weekly,
      rules,
      fatigueRules,
      now,
    );
    const groups = attributeGroups(rows, rules);
    const active = new Set(
      rows
        .filter((r) => r.outcome.spend > 0 && r.fatigue.state !== 'stopped')
        .map((r) => r.adId),
    );
    const variety = varietyByAdset(
      creatives,
      active,
      groups,
      selling.families.map((f) => f.family!).filter(Boolean),
    );
    return {
      period: { from: from.toISOString(), to: now.toISOString(), days },
      currency,
      settings,
      totals: {
        ads: rows.length,
        tagged: creatives.length,
        spend:
          Math.round(rows.reduce((a, r) => a + r.outcome.spend, 0) * 100) / 100,
        leads: rows.reduce((a, r) => a + r.outcome.leads, 0),
        qualified: rows.reduce((a, r) => a + r.outcome.qualified, 0),
        won: rows.reduce((a, r) => a + r.outcome.won, 0),
        saleValue: Math.round(
          rows.reduce((a, r) => a + r.outcome.saleValue, 0),
        ),
        junk: rows.reduce((a, r) => a + r.outcome.junk, 0),
        personLinkedLeads: rows.reduce((a, r) => a + r.personLinkedLeads, 0),
      },
      creatives: rows,
      attributes: groups,
      variety,
      selling,
      caveats: REPORT_CAVEATS,
      verdictLabels: VERDICT_LABEL,
    };
  }

  private async currency(organizationId: string): Promise<string> {
    const acct = await this.accounts.account(organizationId).catch(() => null);
    return acct?.currency || 'INR';
  }

  async creative(organizationId: string, actor: CreativeActor, adId: string) {
    this.assertRead(actor);
    const o = await this.compute(organizationId);
    const row = o.creatives.find((r) => r.adId === adId);
    if (!row) throw new NotFoundException('Creative not found');
    const stored = await this.repo.creative(organizationId, adId);
    return { ...row, stored };
  }

  /** A person sets or confirms one tag. A sync never overwrites it afterwards. */
  async setTag(
    organizationId: string,
    actor: CreativeActor,
    adId: string,
    key: string,
    value: string | null,
    productId?: string | null,
  ) {
    this.assertWrite(actor);
    if (actor.source === 'auto' || !actor.userId)
      throw new ForbiddenException('Only a person can confirm a tag');
    if (!CREATIVE_TAG_KEYS.includes(key as CreativeTagKey))
      throw new BadRequestException('Unknown tag');
    const row = await this.repo.creative(organizationId, adId);
    if (!row) throw new NotFoundException('Creative not found');
    let ref: string | null = null;
    let v = value;
    if (key === 'product' && productId) {
      if (!isUuid(productId)) throw new BadRequestException('Unknown product');
      const p = (await this.repo.products(organizationId)).find(
        (x) => x.id === productId,
      );
      if (!p) throw new BadRequestException('Unknown product');
      ref = p.id;
      v = p.name;
    }
    let tag;
    try {
      tag = personTag(key as CreativeTagKey, v, actor.userId, new Date(), ref);
    } catch (e) {
      throw new BadRequestException('This value is not allowed for this tag');
    }
    const tags = { ...row.tags, [key]: mergeTag(undefined, tag) };
    await this.repo.saveTags(organizationId, adId, tags);
    return { adId, tags };
  }

  // ── Weekly report + proposals ──

  /**
   * Sync (optional), compute, write the report and this week's proposals. Proposals are only
   * written as `open`; nothing is published or drafted here.
   */
  async runReport(
    organizationId: string,
    actor: CreativeActor,
    opts: { sync?: boolean; now?: Date } = {},
  ) {
    if (actor.source !== 'auto') this.assertWrite(actor);
    const now = opts.now ?? new Date();
    const syncResult =
      opts.sync === false
        ? null
        : await this.sync.sync(organizationId, { now });
    const o = await this.compute(organizationId, { now });
    const weekStart = weekStartOf(now);
    const settings = o.settings;
    const [facts, sellerLines] = await Promise.all([
      this.repo.facts(organizationId),
      this.repo.sellerLines(organizationId),
    ]);
    const input: ProposalInput = {
      facts,
      selling: o.selling,
      groups: o.attributes,
      rows: o.creatives,
      variety: o.variety,
      sellerLines,
      maxNewBriefs: settings.maxNewBriefs,
      minLeads: settings.minLeads,
      currency: o.currency,
    };
    const drafts: ProposalDraft[] = [
      ...newCreativeProposals(input),
      ...pauseAndRefreshProposals(input),
      ...varietyProposals(input),
    ];
    let costUsd = 0;
    let writtenBy = 'template';
    if (settings.aiProposalCopy) {
      const started = new Date();
      for (const d of drafts) {
        if (!isBrief(d.brief)) continue;
        const rewritten = await this.aiCopy(
          organizationId,
          d.brief,
          facts,
        ).catch(() => null);
        if (rewritten) {
          const checked = checkBrief(rewritten, facts);
          d.brief = checked.brief;
          d.claims = checked.claims;
          writtenBy = 'model';
        }
      }
      costUsd = await this.repo
        .spentSince(organizationId, started, [CREATIVE_BRIEF_OP])
        .catch(() => 0);
    }
    await this.repo.expireOldProposals(organizationId, weekStart);
    let created = 0;
    for (const d of drafts) {
      const r = await this.repo.upsertProposal(organizationId, {
        weekStart,
        kind: d.kind,
        subjectKey: d.subjectKey,
        adId: d.adId ?? null,
        adsetId: d.adsetId ?? null,
        title: d.title,
        reason: d.reason,
        brief: d.brief as Record<string, unknown>,
        evidence: d.evidence,
        claims: d.claims,
        writtenBy,
        costUsd: drafts.length ? costUsd / drafts.length : 0,
      });
      if (r.created) created += 1;
    }
    const report = buildReport(o, drafts.length);
    await this.repo.saveReport(organizationId, weekStart, {
      ...report,
      sync: syncResult,
      proposals: { made: drafts.length, created },
      costUsd: costUsd + (syncResult?.costUsd ?? 0),
    });
    return {
      weekStart,
      report,
      proposals: { made: drafts.length, created },
      sync: syncResult,
      costUsd: costUsd + (syncResult?.costUsd ?? 0),
    };
  }

  /** Org text model rewrites the copy from the brief's facts only; the claims check runs after it. */
  private async aiCopy(
    organizationId: string,
    brief: CreativeBrief,
    facts: Awaited<ReturnType<CreativeLearningRepository['facts']>>,
  ): Promise<CreativeBrief | null> {
    const p = facts.sellable.find((s) => s.productId === brief.productId);
    const allowed = [
      p ? `Product: ${p.name}${p.family ? ` (${p.family})` : ''}` : null,
      p?.price
        ? `Price on record: ${p.price}${p.unit ? ` per ${p.unit}` : ''}`
        : null,
      p?.stockQty
        ? `Stock on record: ${p.stockQty}${p.unit ? ` ${p.unit}` : ''}`
        : p?.inStock
          ? 'In stock'
          : null,
      facts.deliveries ? `Orders delivered: ${facts.deliveries}` : null,
      facts.profileText
        ? `Business profile: ${facts.profileText.slice(0, 800)}`
        : null,
      ...brief.sellerNotes.map((n) => `Best-seller note: ${n}`),
    ].filter(Boolean);
    const out = await this.ai.generateStructured<{
      headline: string;
      primaryText: string;
    }>(
      organizationId,
      CREATIVE_BRIEF_OP,
      [
        `Write a Meta ad (headline up to 60 characters, main text up to 5 short lines) opening with a ${brief.hookType.replace('_', ' ')} line, in English.`,
        'Use only these facts. No urgency, no scarcity, no reviews or ratings, no "best" or "cheapest", no guarantees, nothing that is not in the facts.',
        ...allowed,
        `Current draft:\nHeadline: ${brief.headline}\n${brief.primaryText}`,
      ].join('\n'),
      {
        type: 'object',
        properties: {
          headline: { type: 'string' },
          primaryText: { type: 'string' },
        },
        required: ['headline', 'primaryText'],
      },
      'You write honest, plain ads for a small business. Every claim must be in the facts given.',
      'high',
    );
    if (!out?.headline || !out?.primaryText) return null;
    return {
      ...brief,
      headline: String(out.headline).slice(0, 80),
      primaryText: String(out.primaryText).slice(0, 1500),
    };
  }

  async latestReport(organizationId: string, actor: CreativeActor) {
    this.assertRead(actor);
    return (
      (await this.repo.latestReport(organizationId)) ?? {
        weekStart: null,
        report: null,
        updatedAt: null,
      }
    );
  }

  async listProposals(
    organizationId: string,
    actor: CreativeActor,
    status?: string,
  ) {
    this.assertRead(actor);
    const s = ['open', 'accepted', 'dismissed', 'expired'].includes(
      String(status),
    )
      ? (status as any)
      : undefined;
    return { proposals: await this.repo.proposals(organizationId, s) };
  }

  private async openProposal(
    organizationId: string,
    id: string,
  ): Promise<MetaCreativeProposalRow> {
    if (!isUuid(id)) throw new NotFoundException('Proposal not found');
    const p = await this.repo.proposal(organizationId, id);
    if (!p) throw new NotFoundException('Proposal not found');
    if (p.status !== 'open')
      throw new BadRequestException('This proposal was already decided');
    return p;
  }

  /**
   * A person accepts: a new or refreshed creative becomes a campaign draft in Leadhood (the builder's
   * draft API; nothing is made on Meta and nothing is spent until an owner sends and publishes it).
   * Pause and variety proposals are recorded as accepted; the pause itself is done in the
   * optimizer or Ads Manager (with its own undo).
   */
  async accept(
    organizationId: string,
    actor: CreativeActor,
    id: string,
    edits: { headline?: string; primaryText?: string } = {},
  ) {
    this.assertWrite(actor);
    if (actor.source === 'auto' || !actor.userId)
      throw new ForbiddenException('Only a person can accept a proposal');
    const p = await this.openProposal(organizationId, id);
    let draftId: string | null = null;
    let draft: unknown = null;
    if (
      (p.kind === 'new_creative' || p.kind === 'refresh') &&
      isBrief(p.brief)
    ) {
      const facts = await this.repo.facts(organizationId);
      const edited: CreativeBrief = {
        ...p.brief,
        ...(typeof edits.headline === 'string'
          ? { headline: edits.headline }
          : {}),
        ...(typeof edits.primaryText === 'string'
          ? { primaryText: edits.primaryText }
          : {}),
      };
      // Edited text is checked again: a person's edit cannot bring back a removed claim unseen.
      const checked = checkBrief(edited, facts);
      const { name, spec } = draftSpecFromBrief(checked.brief);
      const made = await this.builder.createDraft(
        organizationId,
        { userId: actor.userId, role: actor.role, source: actor.source },
        { name, spec },
      );
      draftId = made.id;
      draft = made;
    }
    const ok = await this.repo.decideProposal(organizationId, id, {
      status: 'accepted',
      decidedBy: actor.userId,
      draftId,
      note: actor.source,
    });
    if (!ok) throw new BadRequestException('This proposal was already decided');
    return {
      id,
      status: 'accepted',
      draftId,
      draft,
      next:
        p.kind === 'pause'
          ? 'Pause this ad from Meta Ads → Ads manager (recommendations) or in Ads Manager; Leadhood did not change it.'
          : draftId
            ? 'Saved as a campaign draft in Leadhood. Nothing is on Meta yet: open the draft, check it, then send it to Meta (it is made paused there).'
            : 'Recorded.',
    };
  }

  async dismiss(
    organizationId: string,
    actor: CreativeActor,
    id: string,
    note?: string | null,
  ) {
    this.assertWrite(actor);
    await this.openProposal(organizationId, id);
    const ok = await this.repo.decideProposal(organizationId, id, {
      status: 'dismissed',
      decidedBy: actor.userId,
      note: note ? String(note).slice(0, 500) : null,
    });
    if (!ok) throw new BadRequestException('This proposal was already decided');
    return { id, status: 'dismissed' };
  }
}

type Overview = Awaited<ReturnType<CreativeLearningService['overview']>>;

const meaningful = (g: AttributeGroup) =>
  g.value !== '(not known)' && g.qualified.verdict !== 'not_enough_data';

/** The weekly owner report: correlation wording only, sample sizes in every line. */
export function buildReport(
  o: Pick<
    Overview,
    'creatives' | 'attributes' | 'variety' | 'totals' | 'period' | 'currency'
  >,
  proposals: number,
) {
  const byQualified = [...o.creatives]
    .filter((r) => r.vsRest.qualified.verdict !== 'not_enough_data')
    .sort(
      (a, b) =>
        (b.outcome.qualifiedRate.rate ?? 0) -
        (a.outcome.qualifiedRate.rate ?? 0),
    );
  const line = (r: CreativeOutcomeRow, what: 'qualified' | 'sale' | 'junk') =>
    comparisonSentence(
      `"${r.adName ?? r.adId}"`,
      what,
      what === 'qualified'
        ? r.vsRest.qualified
        : what === 'sale'
          ? r.vsRest.sale
          : r.vsRest.junk,
    );
  const attrs = o.attributes
    .filter(meaningful)
    .sort(
      (a, b) =>
        (a.qualified.verdict === 'clearly_better' ? -1 : 0) -
        (b.qualified.verdict === 'clearly_better' ? -1 : 0),
    );
  const sales = o.attributes.filter(
    (g) => g.value !== '(not known)' && g.sale.verdict !== 'not_enough_data',
  );
  const tired = o.creatives.filter(
    (r) => r.fatigue.state === 'tired' || r.fatigue.state === 'tiring',
  );
  const junky = o.creatives
    .filter((r) => r.outcome.junk > 0)
    .sort((a, b) => b.outcome.junk - a.outcome.junk)
    .slice(0, 8);
  const thin = o.creatives.filter((r) => r.outcome.smallSample).length;
  return {
    period: o.period,
    currency: o.currency,
    totals: o.totals,
    headline: assertCorrelationWording(
      `${o.totals.ads} ads, ${o.totals.leads} leads in Leadhood, ${o.totals.qualified} qualified, ${o.totals.won} sales recorded. ${thin} of ${o.totals.ads} ads have fewer leads than the minimum sample.`,
    ),
    creativesWithQualified: byQualified.slice(0, 5).map((r) => ({
      adId: r.adId,
      adName: r.adName,
      verdict: r.vsRest.qualified.verdict,
      line: line(r, 'qualified'),
    })),
    creativesWithSales: o.creatives
      .filter((r) => r.outcome.won > 0)
      .slice(0, 5)
      .map((r) => ({
        adId: r.adId,
        adName: r.adName,
        won: r.outcome.won,
        saleValue: r.outcome.saleValue,
        verdict: r.vsRest.sale.verdict,
        line: line(r, 'sale'),
      })),
    attributesWithQualified: attrs.slice(0, 8).map((g) => ({
      key: g.key,
      value: g.value,
      verdict: g.qualified.verdict,
      line: g.lines[0],
    })),
    attributesWithSales: sales.slice(0, 8).map((g) => ({
      key: g.key,
      value: g.value,
      verdict: g.sale.verdict,
      line: g.lines[1],
    })),
    tired: tired.map((r) => ({
      adId: r.adId,
      adName: r.adName,
      state: r.fatigue.state,
      reasons: r.fatigue.reasons,
    })),
    junkByCreative: junky.map((r) => ({
      adId: r.adId,
      adName: r.adName,
      junk: r.outcome.junk,
      leads: r.outcome.leads,
      why: r.junkWhy,
      verdict: r.vsRest.junk.verdict,
      line: line(r, 'junk'),
    })),
    variety: o.variety
      .filter((v) => v.flagged)
      .map((v) => ({
        adsetId: v.adsetId,
        adsetName: v.adsetName,
        creatives: v.creatives,
        duplicatePairs: v.duplicatePairs.length,
        missing: v.suggestions.map((s) => s.why),
      })),
    proposals,
    caveats: REPORT_CAVEATS,
  };
}
