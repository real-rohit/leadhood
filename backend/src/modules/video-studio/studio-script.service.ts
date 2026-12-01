import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  productCategories,
  products,
} from '../../core/database/schema/products.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  stripPrices,
  unknownNumbers,
} from '../heygen-videos/heygen-script.util.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MarketingOffersService } from '../social/growth/marketing-offers.service.js';
import { SocialIdeasService } from '../social/growth/social-ideas.service.js';
import {
  STUDIO_ASPECTS,
  STUDIO_OPS,
  studioAiDryRun,
  type StudioAspect,
  type StudioBrollSlot,
  type StudioScript,
  type StudioScriptLine,
  type StudioScriptSource,
  type StudioTitleCard,
  type StudioStickyNote,
} from './studio.types.js';
import {
  STUDIO_SPOKEN_SCENES_SCHEMA,
  spokenScenesFrom,
  spokenScenesPrompt,
  spokenTitleCardsFrom,
  spokenKeywordsFrom,
  spokenStickyNotesFrom,
  type RawSpokenScene,
  type RawTitleCard,
} from './studio-spoken-scenes.util.js';
import {
  STUDIO_LINE_SCHEMA,
  STUDIO_SCRIPT_SCHEMA,
  clampTargetSeconds,
  dryRunRewriteLine,
  dryRunScript,
  estimateLineSeconds,
  fitOneLine,
  lengthFeedback,
  normalizeScript,
  resolvePostIdea,
  studioFactsText,
  studioLanguageRule,
  studioProductDetails,
  studioRewriteLinePrompt,
  studioScriptSystemPrompt,
  studioScriptUserPrompt,
  type StudioScriptFacts,
  type StudioScriptProductFact,
} from './studio-script.util.js';

/** Most products one video can be about. */
const MAX_SOURCE_PRODUCTS = 5;
const MAX_OTHER_FACTS = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface WriteScriptOptions {
  language?: string;
  targetSeconds?: number;
  aspect?: StudioAspect;
  /** Free-text rules the AI follows (a morning brief plan's instructions); else source.instructions. */
  instructions?: string;
  /** Rules from how the video is made (buildScriptRules); absent = a person on camera. */
  buildRules?: string[];
  /** Skills, reference style and variety memory (studio-guidance.util.ts). */
  guidance?: string[];
}

/** What the AI sends back before it is cleaned (see STUDIO_SCRIPT_SCHEMA). */
interface RawAiScript {
  title?: string;
  lines?: Array<{
    text?: string;
    role?: string;
    brollKind?: string;
    brollDescription?: string;
    productRef?: string;
  }>;
  hashtags?: string[];
}

/**
 * Writes the teleprompter script for a studio video from the org's real data (brand voice,
 * products, live offers, customer-question ideas) and rewrites single lines on request.
 * No AI call in dry run (VIDEO_STUDIO_AI_DRY_RUN=true). Callers gate on the studio module flag.
 */
@Injectable()
export class StudioScriptService {
  private readonly logger = new Logger(StudioScriptService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    @Inject(forwardRef(() => SocialContentService))
    private readonly content: SocialContentService,
    @Optional() private readonly offers?: MarketingOffersService,
    @Optional() private readonly ideas?: SocialIdeasService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /**
   * The AI script for one video. `source` says what it is about (products, a live offer, a
   * post idea, a topic or a free brief); at least one is needed.
   */
  async writeScript(
    organizationId: string,
    userId: string,
    source: StudioScriptSource,
    opts: WriteScriptOptions = {},
  ): Promise<StudioScript> {
    const src = source ?? {};
    const language = (opts.language || 'en').trim().slice(0, 20) || 'en';
    const targetSeconds = clampTargetSeconds(
      opts.targetSeconds ?? src.targetSeconds,
    );
    const aspect: StudioAspect = STUDIO_ASPECTS.includes(
      opts.aspect as StudioAspect,
    )
      ? (opts.aspect as StudioAspect)
      : '9:16';
    const productIds = [
      ...new Set((src.productIds ?? []).filter((id) => UUID.test(String(id)))),
    ].slice(0, MAX_SOURCE_PRODUCTS);
    const topic = (src.topic || '').trim();
    const brief = (src.brief || '').trim();
    const instructions = (opts.instructions ?? src.instructions ?? '')
      .trim()
      .slice(0, 2000);
    if (
      !productIds.length &&
      !src.offerId &&
      !src.postIdeaId &&
      !topic &&
      !brief
    ) {
      throw new BadRequestException(
        'Pick a product, an offer or an idea, or write what the video should be about.',
      );
    }

    const productFacts = await this.loadProducts(organizationId, productIds);
    if (productIds.length && !productFacts.length) {
      throw new NotFoundException('Product not found');
    }
    const offer = await this.loadOffer(organizationId, src.offerId);
    const idea = await this.loadIdea(organizationId, src.postIdeaId);
    const knownProductIds = productFacts.map((p) => p.id);
    if (!productFacts.length && !offer && !idea && !topic && !brief) {
      throw new BadRequestException(
        'That idea is no longer in the list. Pick another one, or write what the video should be about.',
      );
    }

    if (studioAiDryRun()) {
      return dryRunScript(
        { ...src, productIds: knownProductIds },
        {
          language,
          targetSeconds,
          productNames: productFacts.map((p) => p.name),
          offerTitle: offer?.title,
          ideaTitle: idea?.title,
        },
      );
    }

    await this.content.assertBudget(organizationId);
    const ctx = await this.content.buildContext(organizationId);
    const aboutProducts = new Set(
      productFacts.map((p) => p.name.toLowerCase()),
    );
    const facts: StudioScriptFacts = {
      business: {
        name: ctx.businessName,
        industry: ctx.industry,
        // Prices are said only when a live offer states them.
        description: stripPrices(ctx.description),
        audience: ctx.audience,
      },
      products: productFacts,
      offer,
      idea,
      topic: topic || null,
      brief: brief || null,
      instructions: instructions || null,
      otherFacts: ctx.facts
        .filter(
          (f) =>
            f.kind !== 'material' &&
            f.kind !== 'offer' &&
            !aboutProducts.has(f.label.toLowerCase()),
        )
        .slice(0, MAX_OTHER_FACTS)
        .map((f) => stripPrices(`${f.label}: ${f.text}`)),
      brandHashtags: ctx.strategy.hashtags,
      maxHashtags: ctx.strategy.maxHashtags,
      voiceNotes: ctx.strategy.voiceNotes,
      brandTone: ctx.tone,
      bannedPhrases: ctx.bannedPhrases,
      voiceExamples: ctx.voiceExamples,
    };
    const promptOpts = {
      language,
      targetSeconds,
      aspect,
      tone: src.tone,
      buildRules: opts.buildRules,
      guidance: opts.guidance,
    };
    const system = studioScriptSystemPrompt(facts, promptOpts);
    const known = studioFactsText(facts);
    const productRefs = Object.fromEntries(
      productFacts.map((p) => [p.ref, p.id]),
    );

    const ask = async (feedback?: string) => {
      const raw = await this.callAi(() =>
        this.ai.generateStructured<RawAiScript>(
          organizationId,
          STUDIO_OPS.script,
          studioScriptUserPrompt(facts, promptOpts, feedback),
          STUDIO_SCRIPT_SCHEMA,
          system,
        ),
      );
      const script = normalizeScript(raw, {
        language,
        productIds: knownProductIds,
        productRefs,
        maxHashtags: ctx.strategy.maxHashtags,
        fallbackTitle: productFacts[0]?.name || topic || offer?.title,
      });
      const problems: string[] = [];
      const invented = unknownNumbers(
        script.lines.map((l) => l.text).join(' '),
        known,
      );
      if (invented.length) {
        problems.push(
          `These numbers are not in the facts, remove them: ${invented.join(', ')}.`,
        );
      }
      const length = lengthFeedback(script, targetSeconds);
      if (length) problems.push(length);
      return { script, problems, invented };
    };

    let result = await ask();
    if (!result.script.lines.length || result.problems.length) {
      // One retry with what was wrong; the person still reads and approves the script.
      const second = await ask(
        result.problems.join(' ') || 'The script came back empty. Write it.',
      );
      if (
        second.script.lines.length &&
        (!result.script.lines.length ||
          second.invented.length <= result.invented.length)
      ) {
        result = second;
      }
    }
    if (result.script.lines.length < 2) {
      throw new ServiceUnavailableException(
        'The AI did not write a usable script. Try again, or add a little more detail about the video.',
      );
    }
    if (result.problems.length) {
      this.logger.warn(
        `Studio script for org ${organizationId} (user ${userId}) kept with notes: ${result.problems.join(' ')}`,
      );
    }
    return result.script;
  }

  /** One line rewritten on the person's instruction; the rest of the script is untouched. */
  async rewriteLine(
    organizationId: string,
    script: StudioScript,
    lineId: string,
    instruction: string,
  ): Promise<StudioScriptLine> {
    const line = script?.lines?.find((l) => l.id === lineId);
    if (!line) throw new NotFoundException('That line is not in the script');
    const wanted = (instruction || '').trim().slice(0, 500);

    if (studioAiDryRun()) return dryRunRewriteLine(line, wanted);

    await this.content.assertBudget(organizationId);
    const ctx = await this.content.buildContext(organizationId);
    const banned = ctx.bannedPhrases
      .slice(0, 30)
      .map((p) => `"${p}"`)
      .join(', ');
    const system = [
      `You edit a teleprompter script that a real person from ${ctx.businessName} reads to camera for a short social video.`,
      studioLanguageRule(script.language),
      'Spoken words only: no emojis, hashtags, brackets, stage directions or quotation marks.',
      'Never add prices, discounts, dates, sizes, numbers or promises that are not already in the script.',
      banned ? `Never use these phrases: ${banned}.` : '',
      ctx.strategy.voiceNotes
        ? `Owner's voice notes: ${ctx.strategy.voiceNotes.slice(0, 800)}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
    const out = await this.callAi(() =>
      this.ai.generateStructured<{ text: string }>(
        organizationId,
        STUDIO_OPS.script,
        studioRewriteLinePrompt(script, line, wanted),
        STUDIO_LINE_SCHEMA,
        system,
        'low',
      ),
    );
    let text = fitOneLine(out?.text ?? '');
    // A rewrite may not bring in numbers the script never had.
    const invented = text
      ? unknownNumbers(text, script.lines.map((l) => l.text).join('\n'))
      : [];
    if (!text || invented.length) {
      if (invented.length) {
        this.logger.warn(
          `Studio line rewrite dropped (new numbers: ${invented.join(', ')})`,
        );
      }
      text = line.text;
    }
    return { ...line, text, estSeconds: estimateLineSeconds(text) };
  }

  /**
   * "A video I already have", full edit: scenes for a script that came from the person's own
   * words. The lines stay exactly as they were said; the scenes and the on-screen title cards are
   * written in one AI call. Dry run: the second and fifth lines get an AI clip, the first and
   * fourth a card.
   */
  async scenesForSpokenScript(
    organizationId: string,
    script: StudioScript,
    productIds: string[] = [],
    guidance: string[] = [],
  ): Promise<{ slots: StudioBrollSlot[]; cards: StudioTitleCard[]; keywords: string[]; notes: StudioStickyNote[] }> {
    const ids = [...new Set(productIds.filter((id) => UUID.test(String(id))))].slice(0, MAX_SOURCE_PRODUCTS);
    const productFacts = await this.loadProducts(organizationId, ids);
    const refs = Object.fromEntries(productFacts.map((p) => [p.ref, p.id]));
    if (studioAiDryRun()) {
      return {
        slots: spokenScenesFrom(
          [1, 4].filter((i) => script.lines[i]).map((i) => ({ lineId: script.lines[i].id, kind: 'ai_video', description: script.lines[i].text })),
          script,
          refs,
        ),
        cards: spokenTitleCardsFrom(
          [0, 3].filter((i) => script.lines[i]).map((i) => ({ lineId: script.lines[i].id, title: script.lines[i].text.split(' ').slice(0, 3).join(' ') })),
          script,
        ),
        keywords: spokenKeywordsFrom(script.lines.slice(0, 3).map((l) => l.text.split(' ')[0]), script),
        notes: spokenStickyNotesFrom(
          script.lines[2] ? [{ lineId: script.lines[2].id, text: 'Note one' }, { lineId: script.lines[2].id, text: 'Note two' }] : [],
          script,
        ),
      };
    }
    await this.content.assertBudget(organizationId);
    const ctx = await this.content.buildContext(organizationId);
    const prompt = spokenScenesPrompt(script, {
      business: ctx.businessName,
      products: productFacts.map((p) => ({ ref: p.ref, name: p.name })),
      guidance: guidance.slice(0, 30).map((g) => String(g).slice(0, 600)),
    });
    const raw = await this.callAi(() =>
      this.ai.generateStructured<{ scenes?: RawSpokenScene[]; cards?: RawTitleCard[]; keywords?: unknown; notes?: unknown }>(
        organizationId,
        STUDIO_OPS.script,
        prompt.user,
        STUDIO_SPOKEN_SCENES_SCHEMA,
        prompt.system,
        'low',
      ),
    );
    return {
      slots: spokenScenesFrom(raw?.scenes, script, refs),
      cards: spokenTitleCardsFrom(raw?.cards, script),
      keywords: spokenKeywordsFrom(raw?.keywords, script),
      notes: spokenStickyNotesFrom(raw?.notes, script),
    };
  }

  // ---------------------------------------------------------------- sources

  /** The source products as facts, in the order they were picked. Prices are left out. */
  private async loadProducts(
    organizationId: string,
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
          eq(products.organizationId, organizationId),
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

  /** The picked offer, only while it is running (an ended offer is never announced). */
  private async loadOffer(
    organizationId: string,
    offerId: string | null | undefined,
  ): Promise<StudioScriptFacts['offer']> {
    if (!offerId) return null;
    const live = this.offers
      ? await this.offers.liveOffers(organizationId)
      : [];
    const offer = live.find((o) => o.id === offerId);
    if (!offer) {
      throw new BadRequestException(
        'That offer is not running now. Pick a live offer or remove it from the video.',
      );
    }
    return {
      title: offer.title,
      details: offer.details,
      occasion: offer.occasion,
      endsOn: offer.endsAt ? offer.endsAt.toISOString().slice(0, 10) : null,
    };
  }

  /** The picked post idea; an idea that is gone (the list was refreshed) is just left out. */
  private async loadIdea(
    organizationId: string,
    postIdeaId: string | null | undefined,
  ): Promise<StudioScriptFacts['idea']> {
    if (!postIdeaId || !this.ideas) return null;
    try {
      const view = await this.ideas.latest(organizationId);
      const idea = resolvePostIdea(view?.topics, postIdeaId);
      if (!idea) {
        this.logger.warn(
          `Studio script: post idea "${String(postIdeaId).slice(0, 60)}" not found, writing without it`,
        );
        return null;
      }
      return {
        title: idea.title,
        example: idea.example,
        postIdea: idea.postIdea,
      };
    } catch (err) {
      this.logger.warn(
        `Studio script: post ideas unavailable: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private async callAi<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.warn(
        `Studio script AI call failed: ${(err as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'The AI did not respond. Check AI Orchestration → AI settings (provider, API key and model), then try again.',
      );
    }
  }
}
