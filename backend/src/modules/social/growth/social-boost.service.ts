import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { MetaTokenService } from '../../meta-connection/meta-token.service.js';
import { and, eq } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { metaAdsConnections } from '../../../core/database/schema/meta_ads.js';
import { socialPosts } from '../../../core/database/schema/social.js';
import { isSocialApprover } from '../social.util.js';

import { metaGraphBaseUrl } from '../../evolution/providers/meta-cloud-env.js';
import { metaAdChanges } from '../../../core/database/schema/meta_ads_manager.js';
import { readCapiSettings } from '../../meta-ads/meta-capi.util.js';
import { readGoalSignals } from '../../meta-ads-manager/meta-goal-signals.js';
import { messagingGoalNote, pickStage, readBudgetCaps, resumeGuard, STAGE_EVENT_NAME, type StagePick } from '../../meta-ads-manager/meta-goals.util.js';
const OPTIONS_TTL = 10 * 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BoostGoal = 'whatsapp' | 'form';

export interface BoostInput {
  goal: BoostGoal;
  /** Instant form for goal 'form' (from options.forms). */
  formId?: string | null;
  /**
   * M1, goal 'form' only: quality = Meta Conversion leads (QUALITY_LEAD with the CAPI dataset), only
   * when the readiness check passes; volume = most form fills (the default, as before).
   */
  leadGoal?: 'quality' | 'volume';
  /** Rupees (the ad account's currency) per day. */
  dailyBudget: number;
  days: number;
  ageMin?: number;
  ageMax?: number;
  /** false = made PAUSED in Ads Manager; true = sent to Meta's review and runs once approved. */
  start: boolean;
  /** Only check and return the summary; nothing is made on Meta. */
  dryRun?: boolean;
}

export interface BoostRecord {
  campaignId: string;
  adsetId: string;
  adId: string;
  goal: BoostGoal;
  formId: string | null;
  /** M1: the ad set's optimisation goal (LEAD_GENERATION, QUALITY_LEAD or CONVERSATIONS). */
  optimizationGoal?: string;
  dailyBudget: number;
  days: number;
  currency: string;
  started: boolean;
  createdAt: string;
  endsAt: string;
  createdBy: string | null;
}

/** Graph error → one readable line (Meta's own user message when it has one). */
function graphMessage(body: any): string {
  const e = body?.error;
  if (!e) return 'Meta did not accept the request';
  return [e.error_user_title, e.error_user_msg || e.message].filter(Boolean).join(': ').slice(0, 500);
}

/**
 * "Boost" a post as a Meta ad from Social Media, set up like the business's own lead ads:
 * an OUTCOME_LEADS campaign with one ad set that either opens a WhatsApp chat (Conversations →
 * WhatsApp, "Send WhatsApp message" button) or an instant form on the ad (Lead generation →
 * on ad). Uses the Meta Ads connection's ad account and token (Settings → Meta Ads). Owner or
 * admin only: it spends the ad account's money. Made PAUSED unless `start` is true.
 */
@Injectable()
export class SocialBoostService {
  private readonly logger = new Logger(SocialBoostService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    @Optional() private readonly tokens?: MetaTokenService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async connection(organizationId: string) {
    const [c] = await this.db
      .select({
        adAccountId: metaAdsConnections.adAccountId,
        accessToken: metaAdsConnections.accessToken,
        pageId: metaAdsConnections.pageId,
        status: metaAdsConnections.status,
        metadata: metaAdsConnections.metadata,
      })
      .from(metaAdsConnections)
      .where(eq(metaAdsConnections.organizationId, organizationId))
      .limit(1);
    const token = c ? ((await this.tokens?.tokenOr(organizationId, 'ads', c.accessToken)) ?? c.accessToken) : null;
    if (!c?.adAccountId || !token) return null;
    const act = c.adAccountId.startsWith('act_') ? c.adAccountId : `act_${c.adAccountId}`;
    const meta = (c.metadata ?? {}) as Record<string, any>;
    // Meta Ads → Audiences: when on, boosts skip customers, lost leads, vendors and open chats.
    const exclusionId: string | null =
      meta.audiences?.enabled === true && Number(meta.audienceState?.exclusionSent ?? 0) > 0 ? (meta.audienceState?.exclusionId ?? null) : null;
    const capi = readCapiSettings(meta);
    return { act, token, pageId: c.pageId, exclusionId, metadata: meta, datasetId: capi.enabled ? capi.datasetId || null : null };
  }

  private async graph(method: 'GET' | 'POST' | 'DELETE', path: string, token: string, params: Record<string, unknown> = {}) {
    const body = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v === undefined || v === null) continue;
      body.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    body.set('access_token', token);
    const url = method === 'GET' ? `${metaGraphBaseUrl()}/${path}?${body.toString()}` : `${metaGraphBaseUrl()}/${path}`;
    const res = await fetch(url, method === 'GET' ? { method } : { method, body });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json?.error) throw new BadRequestException(graphMessage(json));
    return json;
  }

  /**
   * What the boost form needs: the ad account, the Page and Instagram account the business's ads
   * already use, and the instant forms its form ads use (read from those ads, so a Page token
   * with pages_manage_ads isn't needed). Cached for 10 minutes.
   */
  async options(organizationId: string) {
    const conn = await this.connection(organizationId);
    if (!conn) {
      return { connected: false as const, reason: 'Connect Meta Ads first (Settings → Meta Ads) with the ad account and its token.' };
    }
    const key = `social:boost:options:${organizationId}`;
    const goals = await this.goals(organizationId, conn.metadata);
    const cached = await this.redis.get(key).catch(() => null);
    if (cached) return { ...JSON.parse(cached), goals };
    const account = await this.graph('GET', conn.act, conn.token, { fields: 'name,currency,account_status' });
    const ads = await this.graph('GET', `${conn.act}/ads`, conn.token, {
      fields: 'creative{object_story_spec,instagram_user_id}',
      limit: 100,
    }).catch(() => ({ data: [] }));
    let pageId: string | null = conn.pageId;
    let instagramUserId: string | null = null;
    const formIds = new Set<string>();
    for (const a of ads.data ?? []) {
      const cr = a.creative ?? {};
      const oss = cr.object_story_spec ?? {};
      pageId ??= oss.page_id ?? null;
      instagramUserId ??= cr.instagram_user_id ?? oss.instagram_user_id ?? null;
      for (const k of ['link_data', 'video_data']) {
        const f = oss[k]?.call_to_action?.value?.lead_gen_form_id;
        if (f) formIds.add(String(f));
      }
    }
    const forms: { id: string; name: string }[] = [];
    for (const id of [...formIds].slice(0, 20)) {
      const f = await this.graph('GET', id, conn.token, { fields: 'name,status' }).catch(() => null);
      if (f && (f.status ?? 'ACTIVE') === 'ACTIVE') forms.push({ id, name: String(f.name ?? id) });
    }
    const out = {
      connected: true as const,
      adAccount: { id: conn.act, name: account.name ?? conn.act, currency: account.currency ?? 'INR', active: account.account_status === 1 },
      pageId,
      instagramUserId,
      forms,
      defaults: { goal: 'whatsapp' as BoostGoal, dailyBudget: 500, days: 7, ageMin: 25, ageMax: 60 },
    };
    await this.redis.set(key, JSON.stringify(out), OPTIONS_TTL).catch(() => undefined);
    return { ...out, goals };
  }

  /**
   * M1: the same goal logic as the campaign builder. Form boosts may use Conversion leads when the
   * readiness check passes; WhatsApp boosts keep Conversations (Meta documents no quality goal).
   */
  /** Daily budget of everything running in the ad account (campaign budgets + ad set budgets), in currency units. */
  private async activeDailyTotal(act: string, token: string): Promise<number> {
    let total = 0;
    for (const edge of ['campaigns', 'adsets']) {
      const res = await this.graph('GET', `${act}/${edge}`, token, { fields: 'id,daily_budget', effective_status: ['ACTIVE'], limit: 200 });
      for (const r of res?.data ?? []) total += Number(r.daily_budget) > 0 ? Number(r.daily_budget) / 100 : 0;
    }
    return total;
  }

  private async goals(organizationId: string, metadata: Record<string, any>) {
    let pick: StagePick | null = null;
    try {
      pick = pickStage(await readGoalSignals(this.db, organizationId, metadata));
    } catch (err) {
      this.logger.warn(`Goal readiness for boosts failed: ${(err as Error).message}`);
    }
    return {
      qualityReady: !!pick?.recommended,
      recommendedStage: pick?.recommended ?? null,
      recommendedEvent: pick?.recommended ? STAGE_EVENT_NAME[pick.recommended] : null,
      why: pick?.why ?? null,
      whatsappNote: messagingGoalNote('whatsapp'),
    };
  }

  async listBoosts(organizationId: string, postId: string): Promise<BoostRecord[]> {
    const post = await this.postOr404(organizationId, postId);
    return ((post.metadata as any)?.boosts ?? []) as BoostRecord[];
  }

  private async postOr404(organizationId: string, postId: string) {
    if (!UUID_RE.test(postId)) throw new NotFoundException('Post not found');
    const [post] = await this.db
      .select()
      .from(socialPosts)
      .where(and(eq(socialPosts.organizationId, organizationId), eq(socialPosts.id, postId)))
      .limit(1);
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  async boost(organizationId: string, actor: { userId: string | null; role: string; source?: 'web' | 'mcp' }, postId: string, input: BoostInput) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException('Only an owner or admin can run Meta ads (it spends the ad account money)');
    }
    const post = await this.postOr404(organizationId, postId);
    const media = post.media?.[0];
    if (!media?.url) throw new BadRequestException('A boost needs a post with a photo or video');
    const goal: BoostGoal = input.goal === 'form' ? 'form' : 'whatsapp';
    const daily = Math.round(Number(input.dailyBudget));
    const days = Math.round(Number(input.days));
    if (!Number.isFinite(daily) || daily < 100 || daily > 100000) throw new BadRequestException('Daily budget must be 100 to 1,00,000');
    if (!Number.isFinite(days) || days < 1 || days > 30) throw new BadRequestException('Run the ad for 1 to 30 days');
    const ageMin = Math.min(65, Math.max(18, Math.round(Number(input.ageMin ?? 25))));
    const ageMax = Math.min(65, Math.max(ageMin, Math.round(Number(input.ageMax ?? 60))));
    const opts = await this.options(organizationId);
    if (!opts.connected) throw new BadRequestException(opts.reason);
    if (!opts.pageId) throw new BadRequestException('No Facebook Page found for the ads: set it in Settings → Meta Ads');
    const formId = goal === 'form' ? String(input.formId || '') : null;
    if (goal === 'form' && !opts.forms.some((f: { id: string }) => f.id === formId)) {
      throw new BadRequestException('Pick one of your instant forms');
    }
    const quality = goal === 'form' && input.leadGoal === 'quality';
    if (quality && !opts.goals?.qualityReady) {
      throw new BadRequestException('Quality leads is not ready yet: check the goal readiness on the Ads manager page, or choose Most leads.');
    }
    const conn0 = quality ? await this.connection(organizationId) : null;
    if (quality && !conn0?.datasetId) throw new BadRequestException('Quality leads needs the Conversions API on with a dataset (Settings → Meta Ads).');
    const optimizationGoal = goal === 'form' ? (quality ? 'QUALITY_LEAD' : 'LEAD_GENERATION') : 'CONVERSATIONS';
    const caption = (post.caption || '').trim().slice(0, 2000);
    const summary = {
      adAccount: opts.adAccount.name,
      currency: opts.adAccount.currency,
      goal,
      optimizationGoal,
      goalNote: goal === 'whatsapp' ? (opts.goals?.whatsappNote ?? null) : null,
      formName: formId ? opts.forms.find((f: { id: string }) => f.id === formId)?.name ?? null : null,
      dailyBudget: daily,
      days,
      totalBudget: daily * days,
      ages: `${ageMin}–${ageMax}`,
      start: Boolean(input.start),
    };
    const conn = (await this.connection(organizationId))!;
    // M1 owner cap: a boost that starts now may not take the total daily budget above the ceiling.
    if (input.start) {
      const refused = resumeGuard({
        caps: readBudgetCaps(conn.metadata.optimizer),
        dailyBudget: daily,
        totalActiveDaily: await this.activeDailyTotal(conn.act, conn.token).catch(() => 0),
        automated: actor.source === 'mcp',
        currency: opts.adAccount.currency,
      });
      if (refused) throw new BadRequestException(refused);
    }
    if (input.dryRun) return { dryRun: true, ...summary };

    const token = conn.token;
    const name = `Leadhood boost · ${caption.split('\n')[0].slice(0, 40) || 'post'} · ${new Date().toISOString().slice(0, 10)}`;
    const status = 'PAUSED';
    const campaign = await this.graph('POST', `${conn.act}/campaigns`, token, {
      name,
      objective: 'OUTCOME_LEADS',
      status,
      special_ad_categories: [],
      // Budget on the campaign, lowest cost — like the business's own lead campaigns.
      daily_budget: daily * 100,
      bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
    });
    try {
      const endsAt = new Date(Date.now() + days * 86400_000);
      const adset = await this.graph('POST', `${conn.act}/adsets`, token, {
        name: `${name} · ${goal === 'form' ? 'Form' : 'WhatsApp'}`,
        campaign_id: campaign.id,
        status,
        billing_event: 'IMPRESSIONS',
        optimization_goal: optimizationGoal,
        destination_type: goal === 'form' ? 'ON_AD' : 'WHATSAPP',
        // Conversion leads: Meta's lead ads guide adds the CRM dataset as pixel_id.
        promoted_object: quality ? { page_id: opts.pageId, pixel_id: conn0!.datasetId } : { page_id: opts.pageId },
        end_time: Math.floor(endsAt.getTime() / 1000),
        // Advantage+ audience would force the max age to 65; the owner's age range is a hard limit.
        targeting: {
          geo_locations: { countries: ['IN'], location_types: ['home', 'recent'] },
          age_min: ageMin,
          age_max: ageMax,
          targeting_automation: { advantage_audience: 0 },
          ...(conn.exclusionId ? { excluded_custom_audiences: [{ id: conn.exclusionId }] } : {}),
        },
      });
      const cta =
        goal === 'form'
          ? { type: 'LEARN_MORE', value: { lead_gen_form_id: formId } }
          : { type: 'WHATSAPP_MESSAGE', value: { app_destination: 'WHATSAPP' } };
      const link = goal === 'form' ? 'https://fb.me/' : 'https://api.whatsapp.com/send';
      let storySpec: Record<string, unknown>;
      if (media.mediaType === 'video') {
        const video = await this.graph('POST', `${conn.act}/advideos`, token, { file_url: media.url, name });
        const thumb = await this.waitForVideo(video.id, token);
        storySpec = { video_data: { video_id: video.id, image_url: thumb, message: caption, call_to_action: { ...cta, value: { ...cta.value, ...(goal === 'whatsapp' ? {} : { link }) } } } };
      } else {
        storySpec = { link_data: { link, message: caption, picture: media.url, call_to_action: cta } };
      }
      const creative = await this.graph('POST', `${conn.act}/adcreatives`, token, {
        name,
        object_story_spec: {
          page_id: opts.pageId,
          ...(opts.instagramUserId ? { instagram_user_id: opts.instagramUserId } : {}),
          ...storySpec,
        },
      });
      const ad = await this.graph('POST', `${conn.act}/ads`, token, {
        name,
        adset_id: adset.id,
        creative: { creative_id: creative.id },
        status,
      });
      if (input.start) {
        for (const id of [campaign.id, adset.id, ad.id]) await this.graph('POST', id, token, { status: 'ACTIVE' });
      }
      const record: BoostRecord = {
        campaignId: campaign.id,
        adsetId: adset.id,
        adId: ad.id,
        goal,
        formId,
        optimizationGoal,
        dailyBudget: daily,
        days,
        currency: opts.adAccount.currency,
        started: Boolean(input.start),
        createdAt: new Date().toISOString(),
        endsAt: endsAt.toISOString(),
        createdBy: actor.userId,
      };
      // M1: every boost is in the Ads manager change log (undo pauses it).
      await this.db
        .insert(metaAdChanges)
        .values({
          organizationId,
          level: 'campaign',
          objectId: String(campaign.id),
          objectName: name.slice(0, 512),
          action: 'boost',
          before: { status: null },
          after: { status: input.start ? 'ACTIVE' : 'PAUSED', optimizationGoal, dailyBudget: daily, days, postId: post.id },
          source: actor.source ?? 'web',
          actorUserId: actor.userId,
        })
        .catch((err: Error) => this.logger.warn(`Boost change log failed: ${err.message}`));
      await this.db
        .update(socialPosts)
        .set({
          // The column is typed jsonb: drizzle writes the object (no hand-made JSON text).
          metadata: { ...(post.metadata ?? {}), boosts: [...(((post.metadata as any)?.boosts ?? []) as BoostRecord[]), record] },
          updatedAt: new Date(),
        })
        .where(eq(socialPosts.id, post.id));
      return { ...summary, ...record, adsManagerUrl: `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${conn.act.replace('act_', '')}&selected_campaign_ids=${campaign.id}` };
    } catch (err) {
      // Nothing half-made is left behind in Ads Manager.
      await this.graph('DELETE', campaign.id, token).catch(() => undefined);
      throw err;
    }
  }

  /** Meta processes an uploaded video before an ad can use it; returns its thumbnail. */
  private async waitForVideo(videoId: string, token: string): Promise<string> {
    for (let i = 0; i < 30; i++) {
      const v = await this.graph('GET', videoId, token, { fields: 'status,picture' }).catch(() => null);
      const state = v?.status?.video_status;
      if (state === 'ready' && v?.picture) return v.picture;
      if (state === 'error') throw new BadRequestException('Meta could not process the video');
      await new Promise((r) => setTimeout(r, 3000));
    }
    throw new BadRequestException('Meta is still processing the video; try the boost again in a few minutes');
  }
}
