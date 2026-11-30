import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { MetaAdChangesService } from '../../meta-ads-manager/meta-ad-changes.service.js';
import type {
  CreativeTag,
  CreativeTags,
} from '../../../core/database/schema/meta_creative_learning.js';
import { CreativeGraphReader } from './creative-graph.reader.js';
import {
  CreativeLearningRepository,
  type KnownAd,
} from './creative-learning.repository.js';
import {
  readCreativeSettings,
  type CreativeLearningSettings,
} from './creative-settings.util.js';
import { weekStartOf } from './creative-checks.util.js';
import {
  CREATIVE_FORMATS,
  CREATIVE_LANGUAGES,
  HOOK_TYPES,
  OFFER_TYPES,
  creativeContent,
  mergeTags,
  readCreativeTags,
  type CreativeInputs,
  type GraphAdInput,
  type ProductRef,
} from './creative-tags.util.js';

export const CREATIVE_TAG_OP = 'meta_creative_tagging';
export const CREATIVE_VISION_OP = 'meta_creative_vision';

export interface CreativeSyncResult {
  ads: number;
  created: number;
  updated: number;
  fromGraph: boolean;
  graphError: string | null;
  weeks: { graph: number; insights: number };
  aiTagged: number;
  visionRead: number;
  costUsd: number;
  bySource: Record<string, number>;
}

/**
 * Fills one creative row per ad the org knows: from Meta's ads and creatives (when the ad
 * account is connected), the chat referral stored on click-to-WhatsApp leads, lead-form
 * attributions, daily insights and the Leadhood drafts that made the ad. Optional model reads (text,
 * picture) only when switched on. Person-set tags are never overwritten (mergeTags).
 */
@Injectable()
export class CreativeSyncService {
  private readonly logger = new Logger(CreativeSyncService.name);

  constructor(
    private readonly repo: CreativeLearningRepository,
    private readonly reader: CreativeGraphReader,
    private readonly accounts: MetaAdChangesService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  async settings(organizationId: string): Promise<CreativeLearningSettings> {
    return readCreativeSettings(await this.repo.settingsRaw(organizationId));
  }

  async sync(
    organizationId: string,
    opts: { useGraph?: boolean; now?: Date } = {},
  ): Promise<CreativeSyncResult> {
    const now = opts.now ?? new Date();
    const settings = await this.settings(organizationId);
    const since = new Date(now.getTime() - settings.lookbackDays * 86400_000);
    const [products, known, drafts, existing] = await Promise.all([
      this.repo.products(organizationId),
      this.repo.knownAds(organizationId, since),
      this.repo.draftAds(organizationId),
      this.repo.creatives(organizationId),
    ]);
    const existingByAd = new Map(existing.map((c) => [c.adId, c]));
    const productById = new Map(products.map((p) => [p.id, p]));

    let graphAds: GraphAdInput[] = [];
    let graphError: string | null = null;
    let graphWeeks = 0;
    let fromGraph = false;
    if (opts.useGraph !== false) {
      const acct = await this.accounts
        .account(organizationId)
        .catch(() => null);
      if (acct) {
        try {
          graphAds = await this.reader.ads(acct.act, acct.token);
          const weekly = await this.reader.weekly(
            acct.act,
            acct.token,
            weekStartOf(since),
            now.toISOString().slice(0, 10),
          );
          graphWeeks = await this.repo.upsertWeekly(
            organizationId,
            weekly,
            'graph',
          );
          fromGraph = true;
        } catch (err) {
          graphError = (err as Error).message;
          this.logger.warn(
            `Creative sync: Graph read failed for ${organizationId}: ${graphError}`,
          );
        }
      }
    }
    const insightWeeks = await this.repo.upsertWeekly(
      organizationId,
      await this.repo.weeklyFromInsights(organizationId, since),
      'insights',
    );

    const knownByAd = new Map(known.map((k) => [k.adId, k]));
    const graphByAd = new Map(graphAds.map((g) => [g.id, g]));
    const draftByAd = new Map(drafts.map((d) => [d.adId, d]));
    const adIds = new Set<string>([
      ...knownByAd.keys(),
      ...graphByAd.keys(),
      ...draftByAd.keys(),
    ]);
    let created = 0;
    let updated = 0;
    const bySource: Record<string, number> = {};

    for (const adId of adIds) {
      if (!/^[\w-]{1,64}$/.test(adId) || adId === 'unknown') continue;
      const k: KnownAd | undefined = knownByAd.get(adId);
      const g = graphByAd.get(adId) ?? null;
      const d = draftByAd.get(adId) ?? null;
      const draftProduct: ProductRef | null =
        d?.spec?.creative?.sourceType === 'product' && d.spec.creative.sourceId
          ? (productById.get(String(d.spec.creative.sourceId)) ?? null)
          : null;
      const input: CreativeInputs = {
        adId,
        adName: g?.name ?? k?.adName ?? d?.name ?? null,
        graph: g,
        referral: k?.referral ?? null,
        leadForm: k?.leadForm ?? false,
        draft: d
          ? {
              draftId: d.draftId,
              objective: d.objective,
              creative: d.spec?.creative ?? null,
            }
          : null,
        draftProduct,
      };
      const content = creativeContent(input);
      const read = readCreativeTags(input, products, now);
      const prev = existingByAd.get(adId);
      const tags = mergeTags(prev?.tags, read);
      const sources = [
        g ? 'graph' : null,
        k?.referral ? 'referral' : null,
        k?.leadForm ? 'lead_form' : null,
        k?.fromInsights ? 'insights' : null,
        d ? 'draft' : null,
      ].filter((s): s is string => Boolean(s));
      for (const s of sources) bySource[s] = (bySource[s] ?? 0) + 1;
      await this.repo.upsertCreative(organizationId, {
        adId,
        adName: input.adName ?? null,
        adsetId: g?.adset_id ?? k?.adsetId ?? d?.spec?.metaAdsetId ?? null,
        adsetName: g?.adset?.name ?? k?.adsetName ?? null,
        campaignId: g?.campaign_id ?? k?.campaignId ?? null,
        campaignName: g?.campaign?.name ?? k?.campaignName ?? null,
        creativeId: content.creativeId,
        status: g?.status ?? null,
        headline: content.headline,
        body: content.body,
        mediaUrl: content.mediaUrl,
        thumbnailUrl: content.thumbnailUrl,
        mediaKey: content.mediaKey,
        textKey: content.textKey,
        draftId: d?.draftId ?? null,
        tags,
        sources,
        firstSeenAt: k?.firstSeen ? new Date(`${k.firstSeen}T00:00:00Z`) : null,
        lastSeenAt: k?.lastSeen
          ? new Date(`${k.lastSeen}T00:00:00Z`)
          : g
            ? now
            : null,
        taggedAt: now,
      });
      if (prev) updated += 1;
      else created += 1;
    }

    const started = new Date();
    const aiTagged = settings.aiTextTagging
      ? await this.aiTextTags(organizationId, products).catch((e) =>
          this.warn('text tagging', e),
        )
      : 0;
    const visionRead = settings.visionTagging
      ? await this.visionTags(
          organizationId,
          products,
          settings.maxVisionReads,
        ).catch((e) => this.warn('vision tagging', e))
      : 0;
    const costUsd =
      aiTagged || visionRead
        ? await this.repo
            .spentSince(organizationId, started, [
              CREATIVE_TAG_OP,
              CREATIVE_VISION_OP,
            ])
            .catch(() => 0)
        : 0;

    return {
      ads: created + updated,
      created,
      updated,
      fromGraph,
      graphError,
      weeks: { graph: graphWeeks, insights: insightWeeks },
      aiTagged,
      visionRead,
      costUsd,
      bySource,
    };
  }

  private warn(what: string, e: unknown): number {
    this.logger.warn(`Creative ${what} failed: ${(e as Error).message}`);
    return 0;
  }

  /** Org text model reads hook type, offer, product and language for ads whose tags came from rules only. */
  private async aiTextTags(
    organizationId: string,
    products: ProductRef[],
  ): Promise<number> {
    const rows = (await this.repo.creatives(organizationId)).filter(
      (c) =>
        (c.body || c.headline) &&
        c.tags.hookType?.standing === 'ai' &&
        c.tags.hookType.detail !== 'text_model',
    );
    if (!rows.length) return 0;
    const names = products.map((p) => p.name).slice(0, 300);
    const families = [
      ...new Set(
        products.map((p) => p.family).filter((f): f is string => Boolean(f)),
      ),
    ].slice(0, 60);
    let done = 0;
    for (let i = 0; i < rows.length; i += 20) {
      const batch = rows.slice(i, i + 20);
      const prompt = [
        'Read each ad text below and tag it. Use only the values allowed. Leave product or family empty when the ad does not name one from the lists. Never guess.',
        `Products: ${names.join(' | ')}`,
        `Families: ${families.join(' | ')}`,
        ...batch.map(
          (c, n) =>
            `#${n} ad ${c.adId}\nHeadline: ${c.headline ?? ''}\nText: ${(c.body ?? '').slice(0, 700)}`,
        ),
      ].join('\n\n');
      const schema = {
        type: 'object',
        properties: {
          items: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                adId: { type: 'string' },
                hookType: { type: 'string', enum: [...HOOK_TYPES] },
                offerType: { type: 'string', enum: [...OFFER_TYPES] },
                language: { type: 'string', enum: [...CREATIVE_LANGUAGES] },
                product: { type: 'string' },
                family: { type: 'string' },
              },
              required: [
                'adId',
                'hookType',
                'offerType',
                'language',
                'product',
                'family',
              ],
            },
          },
        },
        required: ['items'],
      };
      const out = await this.ai.generateStructured<{
        items: Array<Record<string, string>>;
      }>(
        organizationId,
        CREATIVE_TAG_OP,
        prompt,
        schema,
        'You tag ads for a sales report. Plain, exact, no guessing.',
        'low',
      );
      const at = new Date().toISOString();
      for (const item of out?.items ?? []) {
        const c = batch.find((b) => b.adId === item.adId);
        if (!c) continue;
        const t = (value: string | null, ref?: string | null): CreativeTag => ({
          value,
          standing: 'ai',
          detail: 'text_model',
          confidence: 0.8,
          at,
          ...(ref ? { ref } : {}),
        });
        const incoming: CreativeTags = {};
        if ((HOOK_TYPES as readonly string[]).includes(item.hookType))
          incoming.hookType = t(item.hookType);
        if ((OFFER_TYPES as readonly string[]).includes(item.offerType))
          incoming.offerType = t(item.offerType);
        if ((CREATIVE_LANGUAGES as readonly string[]).includes(item.language))
          incoming.language = t(item.language);
        const p = products.find((x) => x.name === item.product);
        if (p) incoming.product = t(p.name, p.id);
        if (item.family && families.includes(item.family))
          incoming.family = t(item.family);
        await this.repo.saveTags(
          organizationId,
          c.adId,
          mergeTags(c.tags, incoming),
        );
        done += 1;
      }
    }
    return done;
  }

  /** Org photo model reads the picture: which product family it shows and the format. */
  private async visionTags(
    organizationId: string,
    products: ProductRef[],
    max: number,
  ): Promise<number> {
    const rows = (await this.repo.creatives(organizationId))
      .filter(
        (c) =>
          c.thumbnailUrl &&
          (!c.tags.family || c.tags.family.standing === 'ai') &&
          c.tags.family?.detail !== 'vision_model',
      )
      .slice(0, max);
    const families = [
      ...new Set(
        products.map((p) => p.family).filter((f): f is string => Boolean(f)),
      ),
    ].slice(0, 60);
    let done = 0;
    for (const c of rows) {
      const media = await download(c.thumbnailUrl!).catch(() => null);
      if (!media) continue;
      const { data } = await this.ai.generateJsonFromMedia<{
        family: string;
        format: string;
        shows: string;
      }>(
        organizationId,
        CREATIVE_VISION_OP,
        `This is an ad picture. Which of these product families does it show? ${families.join(' | ')}. Answer "" when none is clearly shown. Format: image, video (a video still), carousel or catalog. "shows": five words on what is in the picture.`,
        [media],
        {
          type: 'object',
          properties: {
            family: { type: 'string' },
            format: { type: 'string', enum: [...CREATIVE_FORMATS, ''] },
            shows: { type: 'string' },
          },
          required: ['family', 'format', 'shows'],
        },
      );
      const at = new Date().toISOString();
      const incoming: CreativeTags = {};
      if (data?.family && families.includes(data.family))
        incoming.family = {
          value: data.family,
          standing: 'ai',
          detail: 'vision_model',
          confidence: 0.7,
          at,
        };
      if (
        data?.format &&
        (CREATIVE_FORMATS as readonly string[]).includes(data.format) &&
        !c.tags.format
      ) {
        incoming.format = {
          value: data.format,
          standing: 'ai',
          detail: 'vision_model',
          confidence: 0.6,
          at,
        };
      }
      await this.repo.saveTags(
        organizationId,
        c.adId,
        mergeTags(c.tags, incoming),
      );
      done += 1;
    }
    return done;
  }
}

async function download(
  url: string,
): Promise<{ mimeType: string; base64: string } | null> {
  if (!/^https:\/\//i.test(url)) return null;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) return null;
  const type = res.headers.get('content-type') || 'image/jpeg';
  if (!type.startsWith('image/')) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > 4 * 1024 * 1024) return null;
  return { mimeType: type.split(';')[0], base64: buf.toString('base64') };
}
