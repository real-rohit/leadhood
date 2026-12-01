import { BadRequestException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, forwardRef } from '@nestjs/common';
import { MetaTokenService } from '../meta-connection/meta-token.service.js';
import { MetaAdsDashboardService } from '../meta-ads/meta-ads-dashboard.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { zonedDateKey } from '../../shared/utils/org-timezone.util.js';
import type { MetaCampaignDraftRow } from '../../core/database/schema/meta_ads_manager.js';
import { MetaAdsManagerGraph } from './meta-ads-manager.graph.js';
import { MetaAdsManagerStore } from './meta-ads-manager.store.js';
import { MetaAdChangesService, assertUuid, isAdsManager, type AdsAccount, type AdsActor } from './meta-ad-changes.service.js';
import {
  AD_COPY_SCHEMA,
  CAMPAIGN_OBJECTIVES,
  DEFAULT_CAMPAIGN_SPEC,
  adCopyPrompt,
  budgetFromMinorUnits,
  buildCampaignPlan,
  campaignBudgetSummary,
  campaignIssues,
  campaignTips,
  cleanAdCopy,
  leadFormPayload,
  type LeadFormInput,
  mergeCampaignSpec,
  metaCampaignName,
  readCampaignSpec,
  type AdCopyLanguage,
  type CampaignObjective,
  type CampaignSpec,
} from './meta-campaign.util.js';
import { toOptimizerRow } from './meta-optimizer.util.js';
import { readCapiSettings } from '../meta-ads/meta-capi.util.js';
import { CONVERSION_LEADS_SETUP_STEPS, MetaGoalsService } from './meta-goals.service.js';
import { goalCatalog, messagingGoalNote, type StagePick } from './meta-goals.util.js';

/** AI usage is logged under this operation type (the org's text model writes the copy). */
export const META_AD_COPY_OP = 'meta_ad_copy';


/**
 * Conversions API ready for Quality leads: on, with a dataset. The dataset id is what the ad set
 * learns from (the CRM events with each form lead's id go there).
 */
export function capiForQuality(acct: Pick<AdsAccount, 'metadata'> | null): { ready: boolean; datasetId: string | null } {
  if (!acct) return { ready: false, datasetId: null };
  const s = readCapiSettings(acct.metadata);
  return { ready: s.enabled && !!s.datasetId, datasetId: s.enabled ? s.datasetId : null };
}

const adsManagerUrl = (act: string, campaignId: string) =>
  `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${act.replace('act_', '')}&selected_campaign_ids=${campaignId}`;

/**
 * Meta 360 WS4: campaigns made in Leadhood. A draft lives in Leadhood until an owner or admin sends it
 * to Meta; there it is always created PAUSED, and only "publish" starts it. Click-to-WhatsApp,
 * instant form, Messenger / Instagram chat and catalog ads; audiences from Meta Ads → Audiences;
 * photo or video from products and the marketing library; text by the org's own AI model.
 */
@Injectable()
export class MetaCampaignBuilderService {
  private readonly logger = new Logger(MetaCampaignBuilderService.name);
  /** Wait between video status checks (0 in specs). */
  videoPollMs = 3000;

  constructor(
    private readonly store: MetaAdsManagerStore,
    private readonly graph: MetaAdsManagerGraph,
    private readonly changes: MetaAdChangesService,
    private readonly tokens: MetaTokenService,
    private readonly dashboard: MetaAdsDashboardService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
    private readonly goals: MetaGoalsService,
  ) {}

  /** M1: the stage pick for drafts that use Quality leads (null when no such draft or no account). */
  private async pickFor(organizationId: string, acct: AdsAccount | null, specs: CampaignSpec[]): Promise<StagePick | null> {
    if (!acct || !specs.some((s) => s.objective === 'instant_form' && s.leadGoal === 'quality')) return null;
    return (await this.goals.pick(organizationId, acct.metadata).catch(() => null))?.pick ?? null;
  }

  private assertManager(actor: AdsActor, what: string) {
    if (!isAdsManager(actor.role)) throw new ForbiddenException(`Only an owner or admin can ${what}`);
  }

  // --- What the wizard offers -----------------------------------------------------------------

  async options(organizationId: string) {
    const acct = await this.changes.account(organizationId);
    if (!acct) {
      return { connected: false as const, reason: 'Connect Meta first (Settings → Meta Ads) and choose the ad account.' };
    }
    const [account, unified, whatsappNumbers] = await Promise.all([
      this.graph.call('GET', acct.act, acct.token, { fields: 'name,currency,account_status' }).catch((e: Error) => ({ error: e.message })),
      this.tokens.unified(organizationId).catch(() => null),
      this.store.whatsappNumbers(organizationId),
    ]);
    const pageIds = [...new Set([acct.pageId, ...(unified?.assets.pages ?? [])].filter((x): x is string => Boolean(x)))];
    const pages = pageIds.map((id) => ({ id, name: unified?.names.pages?.[id] || id }));
    const instagram = (unified?.assets.instagram ?? []).map((id) => ({
      id,
      name: unified?.names.instagram?.[id]?.name || id,
      pageId: unified?.names.instagram?.[id]?.pageId || null,
    }));
    const catalogId: string | null = acct.metadata.catalog?.catalogId || unified?.assets.catalogs[0] || null;
    const forms = pages[0] ? await this.forms(organizationId, pages[0].id).then((r) => r.forms).catch(() => []) : [];
    const capi = capiForQuality(acct);
    // M1: Quality leads is the default only when the business's data supports it (readiness).
    const goal = await this.goals.pick(organizationId, acct.metadata).catch(() => null);
    const qualityReady = !!goal?.pick.recommended;
    return {
      connected: true as const,
      adAccount: {
        id: acct.act,
        name: account?.name ?? acct.act,
        currency: account?.currency ?? acct.currency,
        active: account?.account_status === undefined ? null : account.account_status === 1,
        error: account?.error ?? null,
      },
      objectives: CAMPAIGN_OBJECTIVES,
      pages,
      instagram,
      whatsappNumbers,
      forms,
      audiences: {
        enabled: acct.audiences.enabled,
        seed: { ready: Boolean(acct.audiences.seedId), size: acct.audiences.seedSize },
        lookalike: { ready: Boolean(acct.audiences.lookalikeId) },
        exclusion: { ready: Boolean(acct.audiences.exclusionId), size: acct.audiences.exclusionSize },
      },
      catalog: { id: catalogId },
      /** Quality leads (Conversion leads) can be chosen: Conversions API on with a dataset. */
      conversionLeads: { ready: capi.ready },
      /** M1: goals per ad type, the stage picker and readiness (same as GET goals/readiness). */
      goals: {
        catalog: goalCatalog(),
        recommendedStage: goal?.pick.recommended ?? null,
        why: goal?.pick.why ?? null,
        stages: goal?.pick.stages ?? [],
      },
      defaults: {
        ...DEFAULT_CAMPAIGN_SPEC,
        // Recommended when the data supports a stage; otherwise the form still works on volume.
        leadGoal: qualityReady ? ('quality' as const) : ('volume' as const),
        conversionStage: goal?.pick.recommended ?? DEFAULT_CAMPAIGN_SPEC.conversionStage,
        pageId: pages[0]?.id ?? null,
        instagramUserId: instagram[0]?.id ?? null,
        whatsappNumber: whatsappNumbers[0]?.phoneNumber?.replace(/\D/g, '') ?? null,
        catalogId,
      },
    };
  }

  private async pageToken(organizationId: string, acct: AdsAccount, pageId: string): Promise<string> {
    const saved = await this.tokens.get(organizationId, { page: pageId });
    if (saved?.token) return saved.token;
    const page = await this.graph.call('GET', pageId, acct.token, { fields: 'access_token' });
    if (!page?.access_token) throw new BadRequestException('No access to that Facebook Page: tick it in Connect Meta.');
    return String(page.access_token);
  }

  /** The Page's active instant forms. */
  async forms(organizationId: string, pageId: string) {
    if (!/^\d{5,32}$/.test(String(pageId || ''))) throw new BadRequestException('Unknown Page');
    const acct = await this.changes.accountOrThrow(organizationId);
    const token = await this.pageToken(organizationId, acct, pageId);
    const rows = await this.graph.list(`${pageId}/leadgen_forms`, token, { fields: 'id,name,status', limit: 100 }, 3);
    return {
      forms: rows.filter((f) => (f.status ?? 'ACTIVE') === 'ACTIVE').map((f) => ({ id: String(f.id), name: String(f.name ?? f.id) })),
    };
  }

  /**
   * A new instant form on the Page, built for quality (see leadFormPayload): name and phone, the
   * chosen fields, own questions (free text or multiple choice), Higher intent review, an intro
   * that says who the offer is for, and a thank-you button to the WhatsApp chat.
   */
  async createLeadForm(organizationId: string, actor: AdsActor, input: LeadFormInput & { pageId: string }) {
    this.assertManager(actor, 'make a lead form');
    const name = String(input.name || '').trim().slice(0, 100);
    if (!name) throw new BadRequestException('Give the form a name');
    const privacy = String(input.privacyPolicyUrl || '').trim();
    if (!/^https:\/\/\S+$/i.test(privacy)) throw new BadRequestException('Meta needs a privacy policy link (https://…) for a lead form');
    const acct = await this.changes.accountOrThrow(organizationId);
    const token = await this.pageToken(organizationId, acct, input.pageId);
    const made = await this.graph.call('POST', `${input.pageId}/leadgen_forms`, token, leadFormPayload({ ...input, name, privacyPolicyUrl: privacy }));
    return { id: String(made.id), name };
  }

  /** Cities, states and countries for the audience step. */
  async searchLocations(organizationId: string, query: string) {
    const q = String(query || '').trim().slice(0, 60);
    if (q.length < 2) return { locations: [] };
    const acct = await this.changes.accountOrThrow(organizationId);
    const res = await this.graph.call('GET', 'search', acct.token, {
      type: 'adgeolocation',
      q,
      location_types: ['city', 'region', 'country'],
      limit: 15,
    });
    return {
      locations: (res?.data ?? []).map((l: any) => ({
        key: String(l.key),
        name: String(l.name),
        type: String(l.type),
        region: l.region ?? null,
        countryCode: l.country_code ?? null,
        countryName: l.country_name ?? null,
      })),
    };
  }

  /** Photos and videos an ad can use: products, the marketing library, finished videos. */
  async creativeSources(organizationId: string, opts: { type?: string; search?: string; limit?: number }) {
    const type = opts.type === 'material' || opts.type === 'video' ? opts.type : 'product';
    return { type, items: await this.store.creativeSources(organizationId, { type, search: opts.search, limit: opts.limit }) };
  }

  /** Three ad texts (English, or Hindi when asked) from the product / library item, by the org's own text model. */
  async writeCopy(
    organizationId: string,
    input: { objective?: string; sourceType?: string | null; sourceId?: string | null; notes?: string | null; language?: AdCopyLanguage | null },
  ) {
    const objective = (CAMPAIGN_OBJECTIVES as readonly string[]).includes(String(input.objective)) ? (input.objective as CampaignObjective) : 'whatsapp';
    const [org, subject, winners] = await Promise.all([
      this.store.orgInfo(organizationId),
      this.store.creativeSubject(organizationId, input.sourceType, input.sourceId),
      this.bestAdNames(organizationId).catch(() => []),
    ]);
    const language: AdCopyLanguage = input.language === 'hindi' ? 'hindi' : 'english';
    const { system, prompt } = adCopyPrompt({ businessName: org.name, objective, subject, notes: input.notes, winners, language });
    let raw: unknown;
    try {
      raw = await this.ai.generateStructured(organizationId, META_AD_COPY_OP, prompt, AD_COPY_SCHEMA, system, 'low');
    } catch (err) {
      throw new BadRequestException(`The AI could not write the ad text: ${(err as Error).message}`.slice(0, 300));
    }
    const variants = cleanAdCopy(raw);
    if (!variants.length) throw new BadRequestException('The AI returned no usable ad text. Try again or write it yourself.');
    return { variants, basedOn: subject?.name ?? null, language };
  }

  /** Names of the ads with the most qualified leads in the last 30 days. */
  private async bestAdNames(organizationId: string): Promise<string[]> {
    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86400_000);
    const dash = await this.dashboard.getDashboard(organizationId, from, to);
    return dash.byAd
      .filter((r) => r.funnel.qualified > 0 && r.objectName)
      .sort((a, b) => b.funnel.qualified - a.funnel.qualified)
      .slice(0, 5)
      .map((r) => String(r.objectName));
  }

  // --- Drafts ---------------------------------------------------------------------------------

  private view(row: MetaCampaignDraftRow, acct: AdsAccount | null, pick: StagePick | null = null) {
    const spec = readCampaignSpec(row.spec);
    const quality = this.qualityOf(spec, pick);
    const issues = campaignIssues(spec, { audiences: acct?.audiences ?? {}, capiReady: capiForQuality(acct).ready, quality });
    return {
      id: row.id,
      name: row.name,
      objective: spec.objective,
      status: row.status,
      spec,
      issues,
      ready: issues.length === 0,
      /** Settings that do not block publishing but are known to bring poor leads. */
      tips: campaignTips(spec),
      /** M1: the chosen stage's readiness (Quality leads), or why chat ads keep Conversations. */
      goal: {
        readiness: quality,
        note: messagingGoalNote(spec.objective),
      },
      currency: row.currency || acct?.currency || null,
      budget: { dailyBudget: spec.dailyBudget, ...campaignBudgetSummary(spec) },
      meta: {
        campaignId: row.metaCampaignId,
        adsetId: row.metaAdsetId,
        adId: row.metaAdId,
        adsManagerUrl: row.metaCampaignId && acct ? adsManagerUrl(acct.act, row.metaCampaignId) : null,
      },
      error: row.error,
      publishedAt: row.publishedAt,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** Readiness of the draft's stage, when it uses Quality leads and a pick is known. */
  private qualityOf(spec: CampaignSpec, pick: StagePick | null) {
    if (!pick || spec.objective !== 'instant_form' || spec.leadGoal !== 'quality') return null;
    return pick.stages.find((s) => s.stage === spec.conversionStage) ?? null;
  }

  private async draftOr404(organizationId: string, id: string) {
    assertUuid(id, 'Campaign draft');
    const row = await this.store.getDraft(organizationId, id);
    if (!row || row.status === 'archived') throw new NotFoundException('Campaign draft not found');
    return row;
  }

  async listDrafts(organizationId: string) {
    const [rows, acct] = await Promise.all([this.store.listDrafts(organizationId), this.changes.account(organizationId).catch(() => null)]);
    const pick = await this.pickFor(organizationId, acct, rows.map((r) => readCampaignSpec(r.spec)));
    return { drafts: rows.map((r) => this.view(r, acct, pick)) };
  }

  async getDraft(organizationId: string, id: string) {
    const [row, acct] = await Promise.all([this.draftOr404(organizationId, id), this.changes.account(organizationId).catch(() => null)]);
    return this.view(row, acct, await this.pickFor(organizationId, acct, [readCampaignSpec(row.spec)]));
  }

  /** Saved in Leadhood only: nothing is made on Meta and nothing is spent. */
  async createDraft(organizationId: string, actor: AdsActor, input: { name?: string; spec?: unknown }) {
    this.assertManager(actor, 'make Meta campaigns');
    const acct = await this.changes.account(organizationId).catch(() => null);
    const defaults = acct ? await this.options(organizationId).then((o) => (o.connected ? o.defaults : null)).catch(() => null) : null;
    const spec = mergeCampaignSpec(defaults ? mergeCampaignSpec(null, defaults) : null, input.spec);
    const name = String(input.name || '').trim().slice(0, 200) || `Campaign ${new Date().toISOString().slice(0, 10)}`;
    const row = await this.store.insertDraft({
      organizationId,
      name,
      objective: spec.objective,
      status: 'draft',
      spec,
      currency: acct?.currency ?? null,
      createdBy: actor.userId,
    });
    return this.view(row, acct, await this.pickFor(organizationId, acct, [spec]));
  }

  /** Only the fields given change. A campaign already on Meta is edited in Ads Manager. */
  async updateDraft(organizationId: string, actor: AdsActor, id: string, input: { name?: string; spec?: unknown }) {
    this.assertManager(actor, 'change Meta campaigns');
    const row = await this.draftOr404(organizationId, id);
    if (row.status !== 'draft' && row.status !== 'failed') {
      throw new BadRequestException('This campaign is already on Meta. Change it in Ads Manager, or make a new draft.');
    }
    const spec = input.spec === undefined ? readCampaignSpec(row.spec) : mergeCampaignSpec(readCampaignSpec(row.spec), input.spec);
    const name = input.name !== undefined && String(input.name).trim() ? String(input.name).trim().slice(0, 200) : row.name;
    const saved = await this.store.updateDraft(organizationId, id, { name, spec, objective: spec.objective, status: 'draft', error: null });
    const acct = await this.changes.account(organizationId).catch(() => null);
    return this.view(saved ?? row, acct, await this.pickFor(organizationId, acct, [spec]));
  }

  /** Removes the draft; a paused campaign it made on Meta (never started) is deleted there too. */
  async deleteDraft(organizationId: string, actor: AdsActor, id: string) {
    this.assertManager(actor, 'delete Meta campaigns');
    const row = await this.draftOr404(organizationId, id);
    if (row.status === 'published') throw new BadRequestException('This campaign is running. Pause it instead; it stays in the reports.');
    if (row.status === 'created' && row.metaCampaignId) {
      const acct = await this.changes.accountOrThrow(organizationId);
      await this.graph.call('DELETE', row.metaCampaignId, acct.token);
    }
    await this.store.updateDraft(organizationId, id, { status: 'archived' });
    return { deleted: true, id };
  }

  /** What will be made, what is missing, and Meta's own preview of the ad (when it can draw one). */
  async preview(organizationId: string, id: string) {
    const row = await this.draftOr404(organizationId, id);
    const acct = await this.changes.accountOrThrow(organizationId);
    const view = this.view(row, acct, await this.pickFor(organizationId, acct, [readCampaignSpec(row.spec)]));
    const spec = view.spec;
    const plan = buildCampaignPlan(spec, {
      name: metaCampaignName(row.name),
      currency: acct.currency,
      audiences: acct.audiences,
      datasetId: capiForQuality(acct).datasetId,
    });
    let previewHtml: string | null = null;
    let previewError: string | null = null;
    try {
      if (row.metaAdId) {
        const res = await this.graph.call('GET', `${row.metaAdId}/previews`, acct.token, { ad_format: 'MOBILE_FEED_STANDARD' });
        previewHtml = res?.data?.[0]?.body ?? null;
      } else if (view.ready && spec.objective !== 'catalog' && spec.creative.mediaType === 'image') {
        const res = await this.graph.call('GET', `${acct.act}/generatepreviews`, acct.token, {
          creative: plan.creative(),
          ad_format: 'MOBILE_FEED_STANDARD',
        });
        previewHtml = res?.data?.[0]?.body ?? null;
      }
    } catch (err) {
      previewError = (err as Error).message.slice(0, 300);
    }
    return {
      ...view,
      plan: {
        campaignName: plan.campaign.name,
        objective: plan.campaign.objective,
        optimizationGoal: plan.adset.optimization_goal,
        destination: plan.adset.destination_type ?? 'WEBSITE',
        targeting: plan.targeting,
        placements: (plan.targeting.publisher_platforms as string[] | undefined) ?? ['all'],
        startsPaused: true,
        /** M1: Quality leads learns from this dataset; the stage is picked in Events Manager. */
        conversionLeads:
          plan.adset.optimization_goal === 'QUALITY_LEAD'
            ? { datasetId: capiForQuality(acct).datasetId, stage: spec.conversionStage, setupSteps: CONVERSION_LEADS_SETUP_STEPS }
            : null,
      },
      previewHtml,
      previewError,
    };
  }

  /**
   * Sends the draft to Meta. Always created PAUSED first; with activate=true (after the owner saw
   * the preview) the campaign, ad set and ad are then switched on and start spending once Meta
   * approves the ad. activate=false leaves it paused in Ads Manager.
   */
  async publish(organizationId: string, actor: AdsActor, id: string, opts: { activate: boolean }) {
    this.assertManager(actor, 'publish Meta campaigns (it spends the ad account money)');
    let row = await this.draftOr404(organizationId, id);
    if (row.status === 'published') throw new BadRequestException('This campaign is already published');
    const acct = await this.changes.accountOrThrow(organizationId);
    const spec = readCampaignSpec(row.spec);
    if (!row.metaAdId) {
      const pick = await this.pickFor(organizationId, acct, [spec]);
      const issues = campaignIssues(spec, { audiences: acct.audiences, capiReady: capiForQuality(acct).ready, quality: this.qualityOf(spec, pick) });
      if (issues.length) throw new BadRequestException(`Not ready: ${issues.map((i) => i.message).join(' ')}`);
      row = await this.createOnMeta(organizationId, acct, row, spec);
    }
    if (opts.activate) {
      // Campaign last: nothing can deliver before all three are on.
      for (const objectId of [row.metaAdId!, row.metaAdsetId!]) await this.graph.call('POST', objectId, acct.token, { status: 'ACTIVE' });
      await this.changes.setStatus(organizationId, actor, {
        level: 'campaign',
        objectId: row.metaCampaignId!,
        status: 'ACTIVE',
        draftId: row.id,
        action: 'publish',
      });
      row =
        (await this.store.updateDraft(organizationId, row.id, { status: 'published', publishedBy: actor.userId, publishedAt: new Date(), error: null })) ?? row;
    }
    return { ...this.view(row, acct), published: opts.activate };
  }

  private async createOnMeta(organizationId: string, acct: AdsAccount, row: MetaCampaignDraftRow, input: CampaignSpec): Promise<MetaCampaignDraftRow> {
    const spec = { ...input };
    const token = acct.token;
    if (spec.objective === 'catalog' && !spec.productSetId) {
      const sets = await this.graph.call('GET', `${spec.catalogId}/product_sets`, token, { fields: 'id,name', limit: 50 });
      spec.productSetId = sets?.data?.[0]?.id ? String(sets.data[0].id) : null;
      if (!spec.productSetId) throw new BadRequestException('The catalog has no product set yet: sync the catalog first (Settings → Meta Ads → Catalog).');
    }
    const name = metaCampaignName(row.name);
    const plan = buildCampaignPlan(spec, { name, currency: acct.currency, audiences: acct.audiences, datasetId: capiForQuality(acct).datasetId });
    const campaign = await this.graph.call('POST', `${acct.act}/campaigns`, token, plan.campaign);
    try {
      const adset = await this.graph.call('POST', `${acct.act}/adsets`, token, { ...plan.adset, campaign_id: campaign.id });
      let video: { id: string; thumbnailUrl: string } | undefined;
      if (spec.objective !== 'catalog' && spec.creative.mediaType === 'video') {
        const up = await this.graph.call('POST', `${acct.act}/advideos`, token, { file_url: spec.creative.mediaUrl, name });
        video = { id: String(up.id), thumbnailUrl: await this.waitForVideo(String(up.id), token) };
      }
      const creative = await this.graph.call('POST', `${acct.act}/adcreatives`, token, plan.creative(video));
      const ad = await this.graph.call('POST', `${acct.act}/ads`, token, { ...plan.ad, adset_id: adset.id, creative: { creative_id: creative.id } });
      const saved = await this.store.updateDraft(organizationId, row.id, {
        status: 'created',
        spec,
        metaCampaignId: String(campaign.id),
        metaAdsetId: String(adset.id),
        metaCreativeId: String(creative.id),
        metaAdId: String(ad.id),
        currency: acct.currency,
        error: null,
      });
      return saved ?? row;
    } catch (err) {
      // Nothing half-made is left behind in Ads Manager.
      await this.graph.call('DELETE', String(campaign.id), token).catch(() => undefined);
      const message = (err as Error).message.slice(0, 500);
      await this.store.updateDraft(organizationId, row.id, { status: 'failed', error: message }).catch(() => undefined);
      this.logger.warn(`Meta campaign for draft ${row.id} failed: ${message}`);
      throw err;
    }
  }

  /** Meta processes an uploaded video before an ad can use it; returns its thumbnail. */
  private async waitForVideo(videoId: string, token: string): Promise<string> {
    for (let i = 0; i < 30; i++) {
      const v = await this.graph.call('GET', videoId, token, { fields: 'status,picture' }).catch(() => null);
      const state = v?.status?.video_status;
      if (state === 'ready' && v?.picture) return String(v.picture);
      if (state === 'error') throw new BadRequestException('Meta could not process the video');
      if (this.videoPollMs > 0) await new Promise((r) => setTimeout(r, this.videoPollMs));
    }
    throw new BadRequestException('Meta is still processing the video; try again in a few minutes');
  }

  // --- Live campaigns -------------------------------------------------------------------------

  /** The ad account's campaigns with their ad sets and what they brought in the CRM. */
  async listCampaigns(organizationId: string, opts: { days?: number } = {}) {
    const acct = await this.changes.account(organizationId);
    if (!acct) return { connected: false as const, campaigns: [] };
    const days = [7, 14, 30, 90].includes(Number(opts.days)) ? Number(opts.days) : 30;
    const org = await this.store.orgInfo(organizationId);
    const to = new Date();
    const from = new Date(to.getTime() - days * 86400_000);
    const [rows, dash, drafts] = await Promise.all([
      this.graph.list(
        `${acct.act}/campaigns`,
        acct.token,
        {
          fields:
            'id,name,status,effective_status,objective,daily_budget,lifetime_budget,created_time,adsets.limit(50){id,name,status,effective_status,daily_budget,optimization_goal,destination_type}',
          effective_status: ['ACTIVE', 'PAUSED', 'IN_PROCESS', 'WITH_ISSUES', 'CAMPAIGN_PAUSED', 'PENDING_REVIEW'],
          limit: 50,
        },
        4,
      ),
      this.dashboard.getDashboard(organizationId, from, to, zonedDateKey(from, org.timezone), zonedDateKey(to, org.timezone)),
      this.store.listDrafts(organizationId, true),
    ]);
    const byCampaign = new Map(dash.byCampaign.map((r) => [r.objectId, toOptimizerRow(r)]));
    const byAdset = new Map(dash.byAdset.map((r) => [r.objectId, toOptimizerRow(r)]));
    const draftByCampaign = new Map(drafts.filter((d) => d.metaCampaignId).map((d) => [d.metaCampaignId!, d.id]));
    const budget = (minor: unknown) => (Number(minor) > 0 ? budgetFromMinorUnits(Number(minor), acct.currency) : null);
    const metrics = (m: ReturnType<typeof toOptimizerRow> | undefined) =>
      m
        ? {
            spend: Math.round(m.spend),
            leads: m.leads,
            costPerLead: m.costPerLead != null ? Math.round(m.costPerLead) : null,
            qualified: m.qualified,
            costPerQualified: m.costPerQualified != null ? Math.round(m.costPerQualified) : null,
            orders: m.orders,
            costPerOrder: m.costPerOrder != null ? Math.round(m.costPerOrder) : null,
            revenue: Math.round(m.revenue),
            roas: m.roas,
          }
        : null;
    const campaigns = rows.map((c) => ({
      id: String(c.id),
      name: String(c.name ?? c.id),
      status: String(c.status ?? ''),
      effectiveStatus: String(c.effective_status ?? c.status ?? ''),
      objective: c.objective ?? null,
      dailyBudget: budget(c.daily_budget),
      lifetimeBudget: budget(c.lifetime_budget),
      createdTime: c.created_time ?? null,
      draftId: draftByCampaign.get(String(c.id)) ?? null,
      adsManagerUrl: adsManagerUrl(acct.act, String(c.id)),
      metrics: metrics(byCampaign.get(String(c.id))),
      adsets: ((c.adsets?.data ?? []) as any[]).map((a) => ({
        id: String(a.id),
        name: String(a.name ?? a.id),
        status: String(a.status ?? ''),
        effectiveStatus: String(a.effective_status ?? a.status ?? ''),
        dailyBudget: budget(a.daily_budget),
        optimizationGoal: a.optimization_goal ?? null,
        destinationType: a.destination_type ?? null,
        metrics: metrics(byAdset.get(String(a.id))),
      })),
    }));
    // Running first, then the ones that spent the most.
    campaigns.sort(
      (a, b) => Number(b.effectiveStatus === 'ACTIVE') - Number(a.effectiveStatus === 'ACTIVE') || (b.metrics?.spend ?? 0) - (a.metrics?.spend ?? 0),
    );
    return { connected: true as const, currency: acct.currency, windowDays: days, campaigns };
  }
}
