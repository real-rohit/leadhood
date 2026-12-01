import { StudioGuidanceService } from './studio-guidance.service.js';
import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  productCategories,
  products,
} from '../../core/database/schema/products.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { stripPrices } from '../heygen-videos/heygen-script.util.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MarketingOffersService } from '../social/growth/marketing-offers.service.js';
import { resolveSettings } from './studio-settings.util.js';
import {
  STUDIO_BRAINSTORM_MAX_CATALOGUE,
  STUDIO_BRAINSTORM_SCHEMA,
  cleanBrainstormInput,
  cleanBrainstormReply,
  dropIdeasWithUnknownNumbers,
  dryRunBrainstorm,
  normalizeBrainstorm,
  studioBrainstormKnownText,
  studioBrainstormSystemPrompt,
  studioBrainstormUserPrompt,
  type RawStudioBrainstorm,
  type StudioBrainstormCatalogueItem,
  type StudioBrainstormFacts,
  type StudioBrainstormInput,
  type StudioBrainstormResult,
} from './studio-brainstorm.util.js';
import {
  studioProductDetails,
  type StudioScriptProductFact,
} from './studio-script.util.js';
import { STUDIO_OPS, studioAiDryRun } from './studio.types.js';
import {
  VideoStudioService,
  type StudioActor,
} from './video-studio.service.js';

const MAX_OTHER_FACTS = 10;

export type { StudioBrainstormIdea } from './studio-brainstorm.util.js';
export type { StudioBrainstormInput, StudioBrainstormResult };

/**
 * "Brainstorm with AI" (docs/video-studio/scripts-wave.md §2): a stateless chat turn that
 * answers the person and returns video ideas built only from the org's real data (brand voice,
 * products, the picked live offer). The client keeps the conversation and sends it back each
 * turn. No AI call in dry run (VIDEO_STUDIO_AI_DRY_RUN=true).
 */
@Injectable()
export class StudioBrainstormService {
  private readonly logger = new Logger(StudioBrainstormService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly studio: VideoStudioService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    @Inject(forwardRef(() => SocialContentService))
    private readonly content: SocialContentService,
    @Optional() private readonly offers?: MarketingOffersService,
    @Optional() private readonly guidance?: StudioGuidanceService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async brainstorm(
    orgId: string,
    actor: StudioActor,
    rawInput: StudioBrainstormInput | null | undefined,
  ): Promise<StudioBrainstormResult> {
    const orgSettings = await this.studio.assertEnabled(orgId);
    const input = cleanBrainstormInput(rawInput);
    if (!input.messages.some((m) => m.role === 'user')) {
      throw new BadRequestException(
        'Write what kind of video you want to make, then ask the AI for ideas.',
      );
    }
    const settings = resolveSettings(orgSettings.videoStudio);
    const language = input.language || settings.language || 'en';

    const picked = await this.loadProducts(orgId, input.productIds);
    const offer = await this.loadOffer(orgId, input.offerId);

    if (studioAiDryRun()) {
      return dryRunBrainstorm(input, {
        productNames: picked.map((p) => p.name),
        productIds: picked.map((p) => p.id),
        offerTitle: offer?.title,
      });
    }

    await this.content.assertBudget(orgId);
    const [ctx, catalogue] = await Promise.all([
      this.content.buildContext(orgId),
      this.loadCatalogue(
        orgId,
        picked.map((p) => p.id),
        picked.length + 1,
      ),
    ]);
    const aboutProducts = new Set(
      [...picked, ...catalogue].map((p) => p.name.toLowerCase()),
    );
    const facts: StudioBrainstormFacts = {
      business: {
        name: ctx.businessName,
        industry: ctx.industry,
        // Prices are said only when a live offer states them.
        description: stripPrices(ctx.description),
        audience: ctx.audience,
      },
      products: picked,
      catalogue,
      offer,
      otherFacts: ctx.facts
        .filter(
          (f) =>
            f.kind !== 'material' &&
            f.kind !== 'offer' &&
            !aboutProducts.has(f.label.toLowerCase()),
        )
        .slice(0, MAX_OTHER_FACTS)
        .map((f) => stripPrices(`${f.label}: ${f.text}`)),
      voiceNotes: ctx.strategy.voiceNotes,
      brandTone: ctx.tone,
      bannedPhrases: ctx.bannedPhrases,
      voiceExamples: ctx.voiceExamples,
    };
    const picks = (rawInput ?? {}) as { skillIds?: unknown; referenceIds?: unknown };
    const guide = this.guidance
      ? await this.guidance.forPicks(orgId, {
          skillIds: Array.isArray(picks.skillIds) ? picks.skillIds.map(String) : [],
          referenceIds: Array.isArray(picks.referenceIds) ? picks.referenceIds.map(String) : [],
        })
      : null;
    const system = [
      studioBrainstormSystemPrompt(facts, {
        language,
        mode: input.mode,
        targetSeconds: input.targetSeconds,
      }),
      guide?.scriptRules.length
        ? `Video skills and reference style picked (ideas must fit them):\n${guide.scriptRules.map((r) => `- ${r}`).join('\n')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    const known = studioBrainstormKnownText(facts, input.messages);
    const productRefs = Object.fromEntries(
      [...picked, ...catalogue].map((p) => [p.ref, p.id]),
    );

    const ask = async (feedback?: string) => {
      const raw = await this.callAi(() =>
        this.ai.generateStructured<RawStudioBrainstorm>(
          orgId,
          STUDIO_OPS.brainstorm,
          studioBrainstormUserPrompt(facts, input.messages, feedback),
          STUDIO_BRAINSTORM_SCHEMA,
          system,
        ),
      );
      const out = normalizeBrainstorm(raw, {
        productRefs,
        pickedProductIds: picked.map((p) => p.id),
        mode: input.mode,
        targetSeconds: input.targetSeconds,
      });
      const { kept, invented } = dropIdeasWithUnknownNumbers(out.ideas, known);
      return {
        reply: cleanBrainstormReply(out.reply, known),
        all: out.ideas.length,
        ideas: kept,
        invented,
      };
    };

    let result = await ask();
    if (!result.ideas.length || result.invented.length) {
      // One retry with what was wrong.
      const second = await ask(
        result.invented.length
          ? `These numbers are not in the facts or in what the person wrote, remove them: ${result.invented.join(', ')}.`
          : 'No usable ideas came back. Give 2 concrete video ideas.',
      );
      if (second.ideas.length >= result.ideas.length) result = second;
    }
    if (!result.ideas.length && !result.reply) {
      throw new ServiceUnavailableException(
        'The AI did not come up with usable ideas. Try again, or say a little more about the video you want.',
      );
    }
    if (result.invented.length) {
      this.logger.warn(
        `Studio brainstorm for org ${orgId} (user ${actor?.userId ?? '-'}): dropped ${result.all - result.ideas.length} idea(s) with invented numbers (${result.invented.join(', ')})`,
      );
    }
    return { reply: result.reply, ideas: result.ideas };
  }

  // ---------------------------------------------------------------- sources

  /** The picked products as facts, in the order they were picked. Prices are left out. */
  private async loadProducts(
    orgId: string,
    productIds: string[],
  ): Promise<StudioScriptProductFact[]> {
    if (!productIds.length) return [];
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        metadata: products.metadata,
        images: products.images,
        videos: products.videos,
        category: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(
        and(
          eq(products.organizationId, orgId),
          inArray(products.id, productIds),
          isNull(products.deletedAt),
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out: StudioScriptProductFact[] = [];
    for (const id of productIds) {
      const p = byId.get(id);
      if (!p) continue;
      out.push({
        ref: `P${out.length + 1}`,
        id: p.id,
        name: p.name,
        category: p.category,
        description: stripPrices(p.description),
        details: studioProductDetails(p.metadata as Record<string, unknown>),
        photos: Array.isArray(p.images) ? p.images.length : 0,
        videos: Array.isArray(p.videos) ? p.videos.length : 0,
      });
    }
    return out;
  }

  /** Other active products (names only), newest first, numbered after the picked ones. */
  private async loadCatalogue(
    orgId: string,
    excludeIds: string[],
    firstRef: number,
  ): Promise<StudioBrainstormCatalogueItem[]> {
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        category: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(
        and(
          eq(products.organizationId, orgId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
          excludeIds.length ? notInArray(products.id, excludeIds) : undefined,
        ),
      )
      .orderBy(desc(products.updatedAt))
      .limit(STUDIO_BRAINSTORM_MAX_CATALOGUE);
    return rows.map((r, i) => ({
      ref: `P${firstRef + i}`,
      id: r.id,
      name: r.name,
      category: r.category,
    }));
  }

  /** The picked offer, only while it is running (an ended offer is never announced). */
  private async loadOffer(
    orgId: string,
    offerId: string | null,
  ): Promise<StudioBrainstormFacts['offer']> {
    if (!offerId) return null;
    const live = this.offers ? await this.offers.liveOffers(orgId) : [];
    const offer = live.find((o) => o.id === offerId);
    if (!offer) {
      throw new BadRequestException(
        'That offer is not running now. Pick a live offer or remove it.',
      );
    }
    return {
      title: offer.title,
      details: offer.details,
      occasion: offer.occasion,
      endsOn: offer.endsAt ? offer.endsAt.toISOString().slice(0, 10) : null,
    };
  }

  private async callAi<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.warn(
        `Studio brainstorm AI call failed: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'The AI did not respond. Check AI Orchestration → AI settings (provider, API key and model), then try again.',
      );
    }
  }
}
