import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  socialContentProfiles,
  socialPosts,
  socialPostTargets,
  type SocialChannel,
  type SocialContentStrategy,
  type SocialPlannerRun,
  type SocialPostMedia,
  type SocialVoiceExample,
} from '../../../core/database/schema/social.js';
import { businessProfiles } from '../../../core/database/schema/business_rules.js';
import {
  products,
  productCategories,
} from '../../../core/database/schema/products.js';
import {
  testimonials,
  caseStudies,
} from '../../../core/database/schema/knowledge_sources.js';
import { marketingMaterials } from '../../../core/database/schema/marketing_materials.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { instagramInstances } from '../../../core/database/schema/instagram.js';
import { messengerInstances } from '../../../core/database/schema/messenger.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  SocialPostsService,
  type SocialActor,
} from '../social-posts.service.js';
import { SocialPublisherService } from '../social-publisher.service.js';
import {
  isSocialApprover,
  validatePostForChannels,
} from '../social.util.js';
import {
  CONTENT_FORMATS,
  CROSS_ORG_REPEAT_COSINE,
  cosineSimilarity,
  embeddingPrefix,
  OWN_REPEAT_COSINE,
  OWN_REPEAT_TRIGRAM,
  groundedFacts,
  isValidTimeZone,
  lintCaption,
  planFormats,
  planSlots,
  trigramSimilarity,
  type ContentFormat,
  type FactKind,
  type GroundingFact,
} from './content-rules.util.js';
import {
  CRITIC_SCHEMA,
  REWRITE_SCHEMA,
  WRITER_SCHEMA,
  criticPrompt,
  hookFor,
  rewritePrompt,
  writerSystemPrompt,
  writerUserPrompt,
  type CriticOutput,
  type MediaOption,
  type WriterContext,
  type WriterOutput,
  type WriterSlot,
} from './content-prompt.util.js';
import type { UpdateContentProfileDto } from './content.dto.js';
import { timezoneFromSettings } from '../../onboarding/subscription.util.js';
import { MARKETING_OPS, SocialSpendService } from './social-spend.service.js';
import { SocialPerformanceService } from '../growth/social-performance.service.js';
import { learnedWeights } from '../growth/growth-learning.util.js';
import {
  MarketingOffersService,
  isLiveAt,
  offerFactText,
} from '../growth/marketing-offers.service.js';
import { SocialCompetitorsService } from '../growth/social-competitors.service.js';

export { MARKETING_OPS };

export const DEFAULT_STRATEGY: SocialContentStrategy = {
  postsPerWeek: 3,
  formats: [],
  formatWeights: {},
  postingTimes: [{ time: '10:00' }, { time: '18:30' }],
  defaultTargets: null,
  language: 'English',
  voiceNotes: '',
  currentOffers: '',
  hashtags: [],
  maxHashtags: 5,
  maxEmoji: 3,
};

const MAX_VOICE_EXAMPLES = 40;
/** Nearest neighbours fetched from the HNSW index per repetition check. */
const REPEAT_NEIGHBOURS = 40;
const MAX_POSTS_PER_RUN = 14;
/** A run still 'running' after this long is treated as dead and may be restarted. */
const RUN_STALE_MS = 15 * 60 * 1000;

export interface OfferIdea {
  title: string;
  details: string;
  occasion: string;
  days: number;
}

const OFFER_IDEAS_SCHEMA = {
  type: 'object',
  properties: {
    ideas: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          details: { type: 'string' },
          occasion: { type: 'string' },
          days: { type: 'number' },
        },
        required: ['title', 'details', 'occasion', 'days'],
      },
    },
  },
  required: ['ideas'],
};

export interface ContentProfileView {
  strategy: SocialContentStrategy;
  bannedPhrases: string[];
  voiceExamples: SocialVoiceExample[];
  monthlyBudgetUsd: number;
  spentThisMonthUsd: number;
  autoPlan: boolean;
  lastRun: SocialPlannerRun | null;
  formats: { id: string; label: string; available: boolean }[];
}

/** A finished draft ready to save or show in the composer. */
export interface DraftResult {
  /** The writer slot this draft fills. */
  index: number;
  format: ContentFormat;
  caption: string;
  mediaIds: string[];
  factIds: string[];
  factLabels: string[];
  embedding: number[] | null;
  scores?: { specificity: number; naturalness: number };
}

export interface DroppedDraft {
  format: string;
  reason: string;
  /** The rejected text and picks, so the composer can still show it with a warning. */
  caption?: string;
  mediaIds?: string[];
}

interface OrgContext extends WriterContext {
  available: Set<FactKind>;
  /** Fact id (O1…) → marketing_offers.id, so drafts that announce an offer can be dated. */
  offerFacts: Map<string, string>;
  recentFormats: ContentFormat[];
  timeZone: string;
  embeddingModel: string;
}

@Injectable()
export class SocialContentService {
  private readonly logger = new Logger(SocialContentService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly posts: SocialPostsService,
    private readonly publisher: SocialPublisherService,
    @InjectQueue('social-content') private readonly queue: Queue,
    private readonly spend: SocialSpendService,
    @Optional() private readonly performance?: SocialPerformanceService,
    @Optional() private readonly offers?: MarketingOffersService,
    @Optional() private readonly competitors?: SocialCompetitorsService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  /**
   * G1.4: the owner's format weights nudged by this business's own results, and its best
   * posts as writer examples. Never fails a run: without data it changes nothing.
   */
  /** Ads with the most enquiries in the last 60 days, from the Meta Ads sync / lead webhooks. */
  private async topAds(organizationId: string): Promise<string[]> {
    const rows = (await this.db.execute(sql`
      select coalesce(nullif(ad_name, ''), nullif(campaign_name, ''), ad_id) as name,
             max(campaign_name) as campaign, count(*)::int as n
      from meta_ad_attributions
      where organization_id = ${organizationId} and created_at > now() - interval '60 days'
      group by 1 having count(*) >= 3
      order by n desc limit 5
    `)) as unknown as { name: string | null; campaign: string | null; n: number }[];
    return Array.from(rows)
      .filter((r) => r.name)
      .map((r) => `${r.name}${r.campaign && r.campaign !== r.name ? ` (campaign: ${r.campaign})` : ''} — ${r.n} enquiries`);
  }

  private async applyLearning(
    organizationId: string,
    ctx: OrgContext,
  ): Promise<{
    weights: Record<string, number>;
    factors: Record<string, number>;
  }> {
    if (!this.performance) {
      return { weights: ctx.strategy.formatWeights, factors: {} };
    }
    try {
      const learned = await this.performance.learning(organizationId);
      ctx.topPosts = learned.topPosts.map((p) => p.caption);
      ctx.topAds = await this.topAds(organizationId).catch(() => []);
      ctx.competitorPosts = (await this.competitors?.topPosts(organizationId).catch(() => [])) ?? [];
      return {
        weights: learnedWeights(
          ctx.strategy.formatWeights,
          learned.formatFactors,
        ),
        factors: learned.formatFactors,
      };
    } catch (err) {
      this.logger.warn(
        `Planner learning skipped for ${organizationId}: ${(err as Error).message}`,
      );
      return { weights: ctx.strategy.formatWeights, factors: {} };
    }
  }

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- profile

  private async loadProfileRow(organizationId: string) {
    const [row] = await this.db
      .select()
      .from(socialContentProfiles)
      .where(eq(socialContentProfiles.organizationId, organizationId));
    return row ?? null;
  }

  private strategyOf(
    row: { strategy: Partial<SocialContentStrategy> } | null,
  ): SocialContentStrategy {
    return { ...DEFAULT_STRATEGY, ...(row?.strategy ?? {}) };
  }

  async getProfile(organizationId: string): Promise<ContentProfileView> {
    const row = await this.loadProfileRow(organizationId);
    const available = await this.availableFactKinds(
      organizationId,
      this.strategyOf(row),
    );
    return {
      strategy: this.strategyOf(row),
      bannedPhrases: row?.bannedPhrases ?? [],
      voiceExamples: row?.voiceExamples ?? [],
      monthlyBudgetUsd: row ? Number(row.monthlyBudgetUsd) : 5,
      spentThisMonthUsd: await this.monthSpend(organizationId),
      autoPlan: row?.autoPlan ?? false,
      lastRun: row?.lastRun ?? null,
      formats: CONTENT_FORMATS.map((f) => ({
        id: f.id,
        label: f.label,
        available: f.needs.some((k) => available.has(k)),
      })),
    };
  }

  private async upsertProfile(
    organizationId: string,
    patch: Partial<typeof socialContentProfiles.$inferInsert>,
  ) {
    await this.db
      .insert(socialContentProfiles)
      .values({ organizationId, ...patch })
      .onConflictDoUpdate({
        target: socialContentProfiles.organizationId,
        set: { ...patch, updatedAt: new Date() },
      });
  }

  async updateProfile(
    organizationId: string,
    actor: SocialActor,
    dto: UpdateContentProfileDto,
  ) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can change the AI content settings',
      );
    }
    const row = await this.loadProfileRow(organizationId);
    const patch: Partial<typeof socialContentProfiles.$inferInsert> = {};
    if (dto.strategy) {
      const known = new Set(CONTENT_FORMATS.map((f) => f.id as string));
      const next: SocialContentStrategy = {
        ...this.strategyOf(row),
        ...dto.strategy,
      };
      next.formats = (next.formats || []).filter((f) => known.has(f));
      next.postsPerWeek = Math.min(
        MAX_POSTS_PER_RUN,
        Math.max(0, Math.round(next.postsPerWeek)),
      );
      next.hashtags = [
        ...new Set(
          (next.hashtags || []).map((h) => normalizeHashtag(h)).filter(Boolean),
        ),
      ];
      next.maxHashtags = Math.min(30, Math.max(0, next.maxHashtags));
      next.maxEmoji = Math.min(10, Math.max(0, next.maxEmoji));
      next.postingTimes = (next.postingTimes || []).filter((t) =>
        /^\d{2}:\d{2}$/.test(t.time),
      );
      patch.strategy = next;
    }
    if (dto.bannedPhrases) {
      patch.bannedPhrases = [
        ...new Set(dto.bannedPhrases.map((p) => p.trim()).filter(Boolean)),
      ].slice(0, 100);
    }
    if (dto.monthlyBudgetUsd !== undefined) {
      patch.monthlyBudgetUsd = String(Math.max(0, dto.monthlyBudgetUsd));
    }
    if (dto.autoPlan !== undefined) patch.autoPlan = dto.autoPlan;
    await this.upsertProfile(organizationId, patch);
    return this.getProfile(organizationId);
  }

  async addVoiceExamples(
    organizationId: string,
    actor: SocialActor,
    texts: string[],
    source: SocialVoiceExample['source'],
  ) {
    if (source === 'manual' && !isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can edit voice examples',
      );
    }
    const row = await this.loadProfileRow(organizationId);
    const existing = row?.voiceExamples ?? [];
    const seen = new Set(existing.map((e) => e.text.trim().toLowerCase()));
    const added: SocialVoiceExample[] = [];
    for (const raw of texts) {
      const text = raw.trim();
      if (text.length < 20 || seen.has(text.toLowerCase())) continue;
      seen.add(text.toLowerCase());
      added.push({
        text: text.slice(0, 2200),
        source,
        addedAt: new Date().toISOString(),
      });
    }
    // Newest first; keep the most recent examples.
    const voiceExamples = [...added, ...existing].slice(0, MAX_VOICE_EXAMPLES);
    await this.upsertProfile(organizationId, { voiceExamples });
    return { added: added.length, total: voiceExamples.length };
  }

  async removeVoiceExample(
    organizationId: string,
    actor: SocialActor,
    index: number,
  ) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can edit voice examples',
      );
    }
    const row = await this.loadProfileRow(organizationId);
    const voiceExamples = (row?.voiceExamples ?? []).filter(
      (_, i) => i !== index,
    );
    await this.upsertProfile(organizationId, { voiceExamples });
    return this.getProfile(organizationId);
  }

  /** Learn the brand voice from the org's own recent Facebook/Instagram posts. */
  async importVoice(organizationId: string, actor: SocialActor) {
    if (!isSocialApprover(actor.role)) {
      throw new ForbiddenException(
        'Only the owner or an admin can import voice examples',
      );
    }
    const [igs, pages] = await Promise.all([
      this.db
        .select({
          token: instagramInstances.pageAccessToken,
          accountId: instagramInstances.instagramAccountId,
          metadata: instagramInstances.metadata,
        })
        .from(instagramInstances)
        .where(
          and(
            eq(instagramInstances.organizationId, organizationId),
            eq(instagramInstances.status, 'CONNECTED'),
          ),
        ),
      this.db
        .select({
          pageId: messengerInstances.pageId,
          token: messengerInstances.pageAccessToken,
        })
        .from(messengerInstances)
        .where(
          and(
            eq(messengerInstances.organizationId, organizationId),
            eq(messengerInstances.status, 'CONNECTED'),
          ),
        ),
    ]);
    const errors: string[] = [];
    let added = 0;
    for (const ig of igs) {
      if (!ig.token) continue;
      try {
        const igUserId =
          ig.accountId || (ig.metadata?.igUserId as string | undefined) || 'me';
        const texts = await this.publisher.recentInstagramCaptions({
          igUserId,
          accessToken: ig.token,
        });
        added += (
          await this.addVoiceExamples(organizationId, actor, texts, 'instagram')
        ).added;
      } catch (err) {
        errors.push(`Instagram: ${(err as Error).message}`);
      }
    }
    for (const page of pages) {
      if (!page.token) continue;
      try {
        const texts = await this.publisher.recentFacebookPosts({
          pageId: page.pageId,
          accessToken: page.token,
        });
        added += (
          await this.addVoiceExamples(organizationId, actor, texts, 'facebook')
        ).added;
      } catch (err) {
        errors.push(`Facebook: ${(err as Error).message}`);
      }
    }
    if (!igs.length && !pages.length)
      errors.push('No connected Facebook Page or Instagram account');
    return { added, errors };
  }

  // ---------------------------------------------------------------- budget

  monthSpend(organizationId: string): Promise<number> {
    return this.spend.monthSpend(organizationId);
  }

  /** Throws when this month's marketing AI budget is used up (or set to 0). */
  async assertBudget(organizationId: string) {
    const row = await this.loadProfileRow(organizationId);
    const budget = row ? Number(row.monthlyBudgetUsd) : 5;
    if (budget <= 0) {
      throw new BadRequestException(
        'AI drafting is off: the monthly marketing AI budget is 0',
      );
    }
    const spent = await this.monthSpend(organizationId);
    if (spent >= budget) {
      throw new BadRequestException(
        "This month's marketing AI budget is used up. Raise it in Social Media → AI planner.",
      );
    }
  }

  // ---------------------------------------------------------------- context

  /** Which kinds of facts the org has — one round trip of EXISTS checks, cheap on big orgs. */
  private async availableFactKinds(
    organizationId: string,
    strategy: SocialContentStrategy,
  ): Promise<Set<FactKind>> {
    const rows = (await this.db.execute(sql`
      SELECT
        EXISTS (SELECT 1 FROM ${businessProfiles} WHERE organization_id = ${organizationId}) AS business,
        EXISTS (SELECT 1 FROM ${products} WHERE organization_id = ${organizationId}
                AND is_active = true AND deleted_at IS NULL) AS product,
        EXISTS (SELECT 1 FROM ${testimonials} WHERE organization_id = ${organizationId}
                AND approved = true) AS testimonial,
        EXISTS (SELECT 1 FROM ${caseStudies} WHERE organization_id = ${organizationId}
                AND approved = true) AS case_study,
        EXISTS (SELECT 1 FROM ${marketingMaterials} WHERE organization_id = ${organizationId}
                AND is_active = true) AS material
    `)) as unknown as Record<string, boolean>[];
    const row = Array.from(rows)[0] ?? {};
    const kinds = new Set<FactKind>();
    for (const kind of [
      'business',
      'product',
      'testimonial',
      'case_study',
      'material',
    ] as const) {
      if (row[kind]) kinds.add(kind);
    }
    if (strategy.currentOffers.trim()) kinds.add('offer');
    if (this.offers && (await this.offers.liveOffers(organizationId)).length) {
      kinds.add('offer');
    }
    return kinds;
  }

  /** Everything the writer may use, each fact with a short id the drafts cite. */
  async buildContext(organizationId: string): Promise<OrgContext> {
    const row = await this.loadProfileRow(organizationId);
    const strategy = this.strategyOf(row);

    const [org] = await this.db
      .select({ settings: organizations.settings, slug: organizations.slug })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const [profile] = await this.db
      .select()
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));

    const [
      productRows,
      testimonialRows,
      caseRows,
      materialRows,
      recent,
      rejected,
      edited,
    ] = await Promise.all([
      // A random handful each run, so big catalogues don't always show the same items.
      this.db
        .select({
          id: products.id,
          name: products.name,
          description: products.description,
          basePrice: products.basePrice,
          pricingType: products.pricingType,
          currency: products.currency,
          unit: products.unit,
          category: productCategories.name,
        })
        .from(products)
        .leftJoin(
          productCategories,
          eq(productCategories.id, products.categoryId),
        )
        // Sample ids first (one narrow pass over the org's rows), then join only those 15 —
        // keeps catalogues of tens of thousands of products cheap.
        .where(
          inArray(
            products.id,
            sql`(SELECT id FROM ${products}
                 WHERE organization_id = ${organizationId} AND is_active = true AND deleted_at IS NULL
                 ORDER BY random() LIMIT 15)`,
          ),
        ),
      this.db
        .select({
          id: testimonials.id,
          title: testimonials.title,
          content: testimonials.content,
        })
        .from(testimonials)
        .where(
          and(
            eq(testimonials.organizationId, organizationId),
            eq(testimonials.approved, true),
          ),
        )
        .orderBy(sql`random()`)
        .limit(8),
      this.db
        .select({
          id: caseStudies.id,
          title: caseStudies.title,
          summary: caseStudies.summary,
        })
        .from(caseStudies)
        .where(
          and(
            eq(caseStudies.organizationId, organizationId),
            eq(caseStudies.approved, true),
          ),
        )
        .orderBy(sql`random()`)
        .limit(6),
      this.db
        .select({
          id: marketingMaterials.id,
          name: marketingMaterials.name,
          description: marketingMaterials.description,
          mediaType: marketingMaterials.mediaType,
          url: marketingMaterials.url,
          mimeType: marketingMaterials.mimeType,
        })
        .from(marketingMaterials)
        .where(
          and(
            eq(marketingMaterials.organizationId, organizationId),
            eq(marketingMaterials.isActive, true),
          ),
        )
        .orderBy(desc(marketingMaterials.createdAt))
        .limit(30),
      this.db
        .select({ caption: socialPosts.caption, format: socialPosts.format })
        .from(socialPosts)
        .where(
          and(
            eq(socialPosts.organizationId, organizationId),
            gte(socialPosts.createdAt, sql`now() - interval '90 days'`),
            ne(socialPosts.caption, ''),
          ),
        )
        .orderBy(desc(socialPosts.createdAt))
        .limit(40),
      this.db
        .select({ reason: socialPosts.rejectionReason })
        .from(socialPosts)
        .where(
          and(
            eq(socialPosts.organizationId, organizationId),
            eq(socialPosts.source, 'ai'),
            isNotNull(socialPosts.rejectionReason),
          ),
        )
        .orderBy(desc(socialPosts.updatedAt))
        .limit(10),
      // Posts a human wrote or edited that went out: the strongest voice signal.
      this.db
        .select({
          caption: socialPosts.caption,
          source: socialPosts.source,
          metadata: socialPosts.metadata,
        })
        .from(socialPosts)
        .where(
          and(
            eq(socialPosts.organizationId, organizationId),
            inArray(socialPosts.status, [
              'scheduled',
              'publishing',
              'published',
              'partially_published',
            ]),
          ),
        )
        .orderBy(desc(socialPosts.updatedAt))
        .limit(30),
    ]);

    const facts: GroundingFact[] = [];
    const businessName =
      profile?.companyName?.trim() || humanizeSlug(org?.slug) || 'the business';
    if (profile) {
      facts.push({
        id: 'B1',
        kind: 'business',
        label: businessName,
        text: [profile.description, profile.industry]
          .filter(Boolean)
          .join(' — '),
      });
    }
    productRows.forEach((p, i) =>
      facts.push({
        id: `P${i + 1}`,
        kind: 'product',
        label: p.name,
        text: [
          p.category ? `Category: ${p.category}` : '',
          p.description || '',
          Number(p.basePrice) > 0 ? `Price: ${formatPrice(p)}` : '',
        ]
          .filter(Boolean)
          .join('. '),
      }),
    );
    testimonialRows.forEach((t, i) =>
      facts.push({
        id: `T${i + 1}`,
        kind: 'testimonial',
        label: t.title,
        text: t.content,
      }),
    );
    caseRows.forEach((c, i) =>
      facts.push({
        id: `C${i + 1}`,
        kind: 'case_study',
        label: c.title,
        text: c.summary,
      }),
    );
    materialRows.forEach((m, i) =>
      facts.push({
        id: `M${i + 1}`,
        kind: 'material',
        label: m.name,
        text: m.description,
      }),
    );
    // Dated offers (G2.1): each live offer is a fact with its end date spelled out. The old
    // free-text note still counts until the owner opens the offers list (it migrates then).
    const offerFacts = new Map<string, string>();
    const factTz = timezoneFromSettings(org?.settings);
    const liveOffers = this.offers
      ? await this.offers.liveOffers(organizationId)
      : [];
    liveOffers.forEach((o, i) => {
      const id = `O${i + 1}`;
      offerFacts.set(id, o.id);
      facts.push({
        id,
        kind: 'offer',
        label: `Offer: ${o.title}`,
        text: offerFactText(
          o,
          new Date(),
          isValidTimeZone(factTz) ? factTz : 'Asia/Kolkata',
        ),
      });
    });
    if (strategy.currentOffers.trim() && !liveOffers.length) {
      facts.push({
        id: 'O1',
        kind: 'offer',
        label: 'Current offer',
        text: strategy.currentOffers.trim(),
      });
    }

    const media: MediaOption[] = materialRows.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      mediaType: m.mediaType,
      // Every photo works on Instagram: non-JPEG ones are converted on publish.
      instagramReady: m.mediaType === 'video' || m.mediaType === 'image',
    }));

    const humanVoice = edited
      .filter(
        (p) =>
          p.source === 'user' ||
          (p.metadata?.aiOriginal && p.metadata.aiOriginal !== p.caption),
      )
      .map((p) => p.caption);
    const voiceExamples = [
      ...humanVoice,
      ...(row?.voiceExamples ?? []).map((e) => e.text),
    ];

    // Platform keys/models (System Console → AI platform) win over the org's own fields.
    const aiSettings = ((await this.ai.getSettings(organizationId).catch(() => null)) ||
      org?.settings?.aiSettings ||
      {}) as Record<string, string | undefined>;
    const provider = aiSettings.provider || 'openai';
    const embeddingModel =
      aiSettings.embeddingModel ||
      (provider === 'gemini' ? 'gemini-embedding-2' : 'text-embedding-3-large');
    const tz = timezoneFromSettings(org?.settings);

    return {
      businessName,
      industry: profile?.industry ?? null,
      description: profile?.description ?? null,
      audience: profile?.targetAudience ?? null,
      tone: profile?.toneOfVoice ?? null,
      strategy,
      bannedPhrases: row?.bannedPhrases ?? [],
      voiceExamples: [...new Set(voiceExamples)],
      feedback: rejected.map((r) => r.reason || '').filter(Boolean),
      recentCaptions: recent.map((r) => r.caption),
      recentFormats: recent
        .map((r) => r.format)
        .filter((f): f is ContentFormat => Boolean(f))
        .reverse(),
      facts,
      media,
      offerFacts,
      // The facts just loaded say what's available — no extra queries.
      available: new Set(facts.map((f) => f.kind)),
      timeZone: isValidTimeZone(tz) ? tz : 'Asia/Kolkata',
      embeddingModel,
    };
  }

  // ---------------------------------------------------------------- generation

  /**
   * AI provider failures (no or wrong key, provider down, network) become a message the owner
   * can act on instead of a bare 500. Our own validation errors pass through unchanged.
   */
  private async callAi<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.logger.warn(`Social AI call failed: ${(err as Error).message}`);
      throw new ServiceUnavailableException(
        'The AI did not respond. Check AI Orchestration → AI settings (provider, API key and model), then try again.',
      );
    }
  }

  /**
   * Writer → deterministic checks → critic/rewrite → re-check → repetition checks.
   * Drafts that still fail are dropped with a reason, never saved.
   */
  async generateDrafts(
    organizationId: string,
    ctx: OrgContext,
    slots: WriterSlot[],
  ): Promise<{ drafts: DraftResult[]; dropped: DroppedDraft[] }> {
    if (!ctx.facts.length) {
      throw new BadRequestException(
        'Add a business description, products, testimonials or marketing photos first — the AI only writes from your real data.',
      );
    }
    const factsById = new Map(ctx.facts.map((f) => [f.id, f]));
    const mediaIds = new Set(ctx.media.map((m) => m.id));
    const lintOpts = {
      bannedPhrases: ctx.bannedPhrases,
      maxHashtags: ctx.strategy.maxHashtags,
      maxEmoji: ctx.strategy.maxEmoji,
    };

    const written = await this.callAi(() =>
      this.ai.generateStructured<WriterOutput>(
        organizationId,
        MARKETING_OPS.draft,
        writerUserPrompt(ctx, slots),
        WRITER_SCHEMA,
        writerSystemPrompt(ctx),
      ),
    );

    const check = (caption: string, factIds: string[]) => {
      const cited = factIds
        .map((id) => factsById.get(id))
        .filter((f): f is GroundingFact => Boolean(f));
      const grounded = groundedFacts(caption, cited);
      const problems = [...lintCaption(caption, lintOpts).issues];
      if (!grounded.length) {
        problems.push(
          'Does not mention a concrete detail from the facts it cites',
        );
      }
      return { problems, grounded };
    };

    type Working = {
      slot: WriterSlot;
      caption: string;
      factIds: string[];
      mediaIds: string[];
      problems: string[];
      scores?: { specificity: number; naturalness: number };
    };
    const working: Working[] = [];
    const dropped: DroppedDraft[] = [];
    for (const slot of slots) {
      const out = written?.posts?.find((p) => p.index === slot.index);
      if (!out?.caption?.trim()) {
        dropped.push({
          format: slot.format,
          reason: 'The model returned no draft',
        });
        continue;
      }
      const caption = out.caption.trim();
      working.push({
        slot,
        caption,
        factIds: (out.factIds || []).filter((id) => factsById.has(id)),
        mediaIds: (out.mediaIds || []).filter((id) => mediaIds.has(id)),
        problems: check(caption, out.factIds || []).problems,
      });
    }

    if (working.length) {
      const critic = await this.callAi(() =>
        this.ai.generateStructured<CriticOutput>(
          organizationId,
          MARKETING_OPS.critic,
          criticPrompt(
            ctx,
            working.map((w) => ({
              index: w.slot.index,
              caption: w.caption,
              factIds: w.factIds,
              problems: w.problems,
            })),
          ),
          CRITIC_SCHEMA,
          writerSystemPrompt(ctx),
          'low',
        ),
      );
      for (const w of working) {
        const review = critic?.reviews?.find((r) => r.index === w.slot.index);
        if (!review) continue;
        w.scores = {
          specificity: review.specificity,
          naturalness: review.naturalness,
        };
        if (review.rewrite?.trim()) {
          const factIds = (
            review.factIds?.length ? review.factIds : w.factIds
          ).filter((id) => factsById.has(id));
          const recheck = check(review.rewrite.trim(), factIds);
          // Take the rewrite only if it doesn't introduce problems the original didn't have.
          if (recheck.problems.length <= w.problems.length) {
            w.caption = review.rewrite.trim();
            w.factIds = factIds;
            w.problems = recheck.problems;
          }
        }
      }
    }

    const drafts: DraftResult[] = [];
    for (const w of working) {
      if (w.problems.length) {
        dropped.push({
          format: w.slot.format,
          caption: w.caption,
          mediaIds: w.mediaIds,
          reason: w.problems.join('; '),
        });
        continue;
      }
      if (w.scores && w.scores.specificity < 3) {
        dropped.push({
          format: w.slot.format,
          caption: w.caption,
          mediaIds: w.mediaIds,
          reason: 'Too generic (editor scored it below 3/5 for specificity)',
        });
        continue;
      }
      const ownRepeat = [
        ...ctx.recentCaptions,
        ...drafts.map((d) => d.caption),
      ].find((c) => trigramSimilarity(c, w.caption) >= OWN_REPEAT_TRIGRAM);
      if (ownRepeat) {
        dropped.push({
          format: w.slot.format,
          caption: w.caption,
          mediaIds: w.mediaIds,
          reason: 'Too close to a recent post',
        });
        continue;
      }
      const embedding = await this.embed(organizationId, w.caption);
      if (embedding) {
        const repeat = await this.nearestRepeat(
          organizationId,
          embedding,
          ctx.embeddingModel,
        );
        if (repeat) {
          dropped.push({
            format: w.slot.format,
            caption: w.caption,
            mediaIds: w.mediaIds,
            reason: repeat,
          });
          continue;
        }
        if (
          drafts.some(
            (d) =>
              d.embedding &&
              cosineSimilarity(d.embedding, embedding) >= OWN_REPEAT_COSINE,
          )
        ) {
          dropped.push({
            format: w.slot.format,
            caption: w.caption,
            mediaIds: w.mediaIds,
            reason: 'Too close to another draft in this batch',
          });
          continue;
        }
      }
      const grounded = check(w.caption, w.factIds).grounded;
      drafts.push({
        index: w.slot.index,
        format: w.slot.format,
        caption: w.caption,
        mediaIds: w.mediaIds,
        factIds: w.factIds,
        factLabels: grounded.map((f) => f.label),
        embedding,
        scores: w.scores,
      });
    }
    return { drafts, dropped };
  }

  private async embed(
    organizationId: string,
    text: string,
  ): Promise<number[] | null> {
    try {
      const vector = await this.ai.generateEmbedding(organizationId, text);
      return embeddingPrefix(vector);
    } catch (err) {
      // No embedding provider: fall back to the text-only repetition check.
      this.logger.warn(
        `Social draft embedding skipped for ${organizationId}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  /**
   * Repetition check against this org's AI drafts (90 days) and every other org's AI drafts
   * (30 days) in the same embedding space. Only a yes/no leaves this query — no other org's
   * content is ever shown or sent to a model.
   */
  private async nearestRepeat(
    organizationId: string,
    embedding: number[],
    model: string,
  ): Promise<string | null> {
    const vec = `[${embedding.join(',')}]`;
    // HNSW nearest neighbours first (index-backed), then the org/time windows on that small set.
    const rows = (await this.db.execute(sql`
      SELECT organization_id, created_at, 1 - (embedding <=> ${vec}::vector) AS sim
      FROM ${socialPosts}
      WHERE embedding IS NOT NULL AND embedding_model = ${model}
      ORDER BY embedding <=> ${vec}::vector
      LIMIT ${REPEAT_NEIGHBOURS}
    `)) as unknown as {
      organization_id: string;
      created_at: string | Date;
      sim: number;
    }[];
    const now = Date.now();
    for (const row of Array.from(rows)) {
      const ageDays = (now - new Date(row.created_at).getTime()) / 86_400_000;
      const sim = Number(row.sim);
      if (row.organization_id === organizationId) {
        if (ageDays <= 90 && sim >= OWN_REPEAT_COSINE) {
          return 'Too close to one of your recent posts';
        }
      } else if (ageDays <= 30 && sim >= CROSS_ORG_REPEAT_COSINE) {
        return 'Reads like a generic post other businesses publish';
      }
    }
    return null;
  }

  /** Embeddings past every comparison window only bloat the index. */
  async pruneOldEmbeddings(): Promise<number> {
    const rows = await this.db
      .update(socialPosts)
      .set({ embedding: null })
      .where(
        and(
          isNotNull(socialPosts.embedding),
          sql`${socialPosts.createdAt} < now() - interval '100 days'`,
        ),
      )
      .returning({ id: socialPosts.id });
    return rows.length;
  }

  // ---------------------------------------------------------------- composer helpers

  /** "Write with AI" in the composer: one draft from an optional brief, not saved. */
  async draftOne(
    organizationId: string,
    input: { brief?: string; format?: string },
  ) {
    await this.assertBudget(organizationId);
    const ctx = await this.buildContext(organizationId);
    const { weights } = await this.applyLearning(organizationId, ctx);
    let format = input.format as ContentFormat | undefined;
    if (!format || !CONTENT_FORMATS.some((f) => f.id === format)) {
      format = planFormats(1, {
        allowed: this.allowedFormats(ctx),
        available: ctx.available,
        weights,
        recent: ctx.recentFormats,
      })[0];
    }
    if (!format)
      throw new BadRequestException(
        'Not enough business data to write a post yet',
      );
    const { drafts, dropped } = await this.generateDrafts(organizationId, ctx, [
      {
        index: 1,
        format,
        hook: hookFor(ctx.recentCaptions.length),
        brief: input.brief?.trim() || undefined,
      },
    ]);
    if (!drafts.length) {
      const failed = dropped[0];
      if (!failed?.caption) {
        throw new BadRequestException(
          `No draft came back: ${failed?.reason ?? 'unknown'}. Try again.`,
        );
      }
      // A person reviews this one before saving anyway: show it with what the checks found.
      return {
        format,
        caption: failed.caption,
        mediaIds: failed.mediaIds ?? [],
        factLabels: [] as string[],
        issues: [failed.reason],
      };
    }
    const d = drafts[0];
    return {
      format: d.format,
      caption: d.caption,
      mediaIds: d.mediaIds,
      factLabels: d.factLabels,
      scores: d.scores,
      issues: [] as string[],
    };
  }

  async rewrite(
    organizationId: string,
    input: { caption: string; instruction: string },
  ) {
    await this.assertBudget(organizationId);
    const ctx = await this.buildContext(organizationId);
    const out = await this.callAi(() =>
      this.ai.generateStructured<{ caption: string }>(
        organizationId,
        MARKETING_OPS.rewrite,
        rewritePrompt(ctx, input.caption, input.instruction),
        REWRITE_SCHEMA,
        writerSystemPrompt(ctx),
        'low',
      ),
    );
    const caption = out?.caption?.trim() || input.caption;
    const lint = lintCaption(caption, {
      bannedPhrases: ctx.bannedPhrases,
      maxHashtags: ctx.strategy.maxHashtags,
      maxEmoji: ctx.strategy.maxEmoji,
    });
    return { caption, issues: lint.issues };
  }

  /**
   * A short ready-to-post caption for one library photo/video (the Reel/feed copy of a
   * WhatsApp Status), written from its name and description in the org's content language.
   * Returns null when the AI budget is off or the call fails; callers fall back to the name.
   */
  async mediaCaption(
    organizationId: string,
    input: { name: string; description?: string | null; kind: 'reel' | 'story' | 'feed' },
  ): Promise<string | null> {
    try {
      await this.assertBudget(organizationId);
      const ctx = await this.buildContext(organizationId);
      const facts = [input.name, input.description || ''].map((s) => s.trim()).filter(Boolean).join('\n');
      const prompt = [
        `Write a short ${input.kind === 'reel' ? 'Instagram/Facebook Reel' : 'social post'} caption for ${ctx.businessName}.`,
        'Use only these facts about the video/photo; add no prices, dates or claims that are not in them.',
        `FACTS\n${facts.slice(0, 1500)}`,
        'Two or three short lines: a hook, what it shows, and a call to action to message us. At most 3 hashtags.',
      ].join('\n\n');
      const out = await this.ai.generateStructured<{ caption: string }>(
        organizationId,
        MARKETING_OPS.mediaCaption,
        prompt,
        REWRITE_SCHEMA,
        writerSystemPrompt(ctx),
        'low',
      );
      const caption = out?.caption?.trim();
      return caption ? caption.slice(0, 2000) : null;
    } catch (err) {
      this.logger.warn(`Media caption failed: ${(err as Error).message}`);
      return null;
    }
  }

  /**
   * 4 offer ideas this business could run in the next few weeks (from its products, what it
   * sells, and festivals / seasons coming up), for the owner to pick and edit. Nothing is saved.
   */
  async offerIdeas(organizationId: string): Promise<{ ideas: OfferIdea[] }> {
    await this.assertBudget(organizationId);
    const ctx = await this.buildContext(organizationId);
    const products = ctx.facts
      .filter((f) => f.kind !== 'offer')
      .slice(0, 25)
      .map((f) => `- ${f.label}: ${f.text}`.slice(0, 200))
      .join('\n');
    const today = new Date().toISOString().slice(0, 10);
    const prompt = [
      `Suggest 4 offers that ${ctx.businessName} could run in the next 6 weeks.`,
      `Business: ${[ctx.industry, ctx.description, ctx.audience].filter(Boolean).join(' · ') || 'not described'}`,
      products ? `WHAT THEY SELL\n${products}` : '',
      `Today is ${today}. Tie some ideas to festivals, wedding or building seasons coming up in India (name the occasion).`,
      'Each idea: a short title, 1–2 lines of details a customer would understand, the occasion (or empty), and how many days it should run.',
      'Use offers a business like this really gives (free cutting/polishing, delivery, a small discount on a range, a combo, a site visit). Do not state exact prices; write "X%" or "Rs X" where the owner must fill in a number.',
      `Write the title and details in ${ctx.strategy.language || 'English'}.`,
    ]
      .filter(Boolean)
      .join('\n\n');
    const out = await this.callAi(() =>
      this.ai.generateStructured<{ ideas: OfferIdea[] }>(
        organizationId,
        MARKETING_OPS.offerIdeas,
        prompt,
        OFFER_IDEAS_SCHEMA,
        writerSystemPrompt(ctx),
        'low',
      ),
    );
    const ideas = (out?.ideas ?? [])
      .filter((i) => i?.title?.trim())
      .slice(0, 4)
      .map((i) => ({
        title: i.title.trim().slice(0, 120),
        details: (i.details || '').trim().slice(0, 500),
        occasion: (i.occasion || '').trim().slice(0, 80),
        days: Math.min(60, Math.max(1, Math.round(Number(i.days) || 14))),
      }));
    return { ideas };
  }

  private allowedFormats(ctx: OrgContext): ContentFormat[] {
    const all = CONTENT_FORMATS.map((f) => f.id);
    const chosen = ctx.strategy.formats.filter((f): f is ContentFormat =>
      all.includes(f as ContentFormat),
    );
    return chosen.length ? chosen : all;
  }

  // ---------------------------------------------------------------- planner runs

  async startPlanRun(
    organizationId: string,
    input: { days?: number; count?: number },
  ): Promise<SocialPlannerRun> {
    await this.assertBudget(organizationId);
    const row = await this.loadProfileRow(organizationId);
    const last = row?.lastRun;
    if (
      last?.status === 'running' &&
      Date.now() - new Date(last.startedAt).getTime() < RUN_STALE_MS
    ) {
      throw new BadRequestException(
        'A plan is already being written; it will be ready in a minute',
      );
    }
    const strategy = this.strategyOf(row);
    if (!(await this.defaultTargets(organizationId, strategy)).length) {
      throw new BadRequestException(
        'Connect a Facebook Page or Instagram account first — drafts need somewhere to go.',
      );
    }
    const days = Math.min(28, Math.max(1, Math.round(input.days ?? 7)));
    const count = Math.min(
      MAX_POSTS_PER_RUN,
      Math.max(
        1,
        Math.round(
          input.count ?? Math.ceil((strategy.postsPerWeek * days) / 7),
        ),
      ),
    );
    const run: SocialPlannerRun = {
      id: randomUUID(),
      status: 'running',
      startedAt: new Date().toISOString(),
      requested: count,
    };
    await this.upsertProfile(organizationId, { lastRun: run });
    await this.queue.add(
      'plan',
      { organizationId, runId: run.id, days, count },
      {
        jobId: `social-plan-${run.id}`,
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 100,
      },
    );
    this.eventEmitter?.emit('social.ai.updated', {
      organizationId,
      runId: run.id,
      status: 'running',
      action: 'started',
    });
    return run;
  }

  /** Worker: write the drafts and save them as posts waiting for approval. */
  async runPlan(
    organizationId: string,
    runId: string,
    days: number,
    count: number,
  ) {
    const before = await this.monthSpend(organizationId);
    const finish = async (patch: Partial<SocialPlannerRun>) => {
      const row = await this.loadProfileRow(organizationId);
      if (row?.lastRun?.id !== runId) return;
      const costUsd = Math.max(
        0,
        (await this.monthSpend(organizationId)) - before,
      );
      await this.upsertProfile(organizationId, {
        lastRun: {
          ...row.lastRun,
          ...patch,
          costUsd,
          finishedAt: new Date().toISOString(),
        },
      });
      this.eventEmitter?.emit('social.ai.updated', {
        organizationId,
        runId,
        status: patch.status,
        created: patch.created,
        error: patch.error,
        action: 'finished',
      });
    };

    try {
      const ctx = await this.buildContext(organizationId);
      const slotsAt = planSlots(count, {
        from: new Date(),
        days,
        times: ctx.strategy.postingTimes,
        timeZone: ctx.timeZone,
      });
      const { weights, factors } = await this.applyLearning(
        organizationId,
        ctx,
      );
      const formats = planFormats(slotsAt.length, {
        allowed: this.allowedFormats(ctx),
        available: ctx.available,
        weights,
        recent: ctx.recentFormats,
      });
      if (!formats.length) {
        throw new Error(
          'Not enough business data for any post format. Add products, testimonials or photos.',
        );
      }
      const slots: WriterSlot[] = formats.map((format, i) => ({
        index: i + 1,
        format,
        hook: hookFor(i, ctx.recentCaptions.length),
      }));
      const targets = await this.defaultTargets(organizationId, ctx.strategy);
      ctx.channels = [...new Set(targets.map((t) => t.channel))];
      const { drafts, dropped } = await this.generateDrafts(
        organizationId,
        ctx,
        slots,
      );

      let created = 0;
      for (const draft of drafts) {
        const at = slotsAt[draft.index - 1];
        const offerIds = [
          ...new Set(
            draft.factIds
              .map((f) => ctx.offerFacts.get(f))
              .filter((id): id is string => Boolean(id)),
          ),
        ];
        if (offerIds.length && this.offers) {
          const cited = await this.offers.byIds(organizationId, offerIds);
          if (cited.some((o) => !isLiveAt(o, at ?? new Date()))) {
            dropped.push({
              format: draft.format,
              reason: 'The offer ends before this post would go out',
            });
            continue;
          }
        }
        const savedId = await this.saveDraft(
          organizationId,
          draft,
          targets,
          at,
          runId,
          ctx.embeddingModel,
          offerIds,
        );
        if (savedId) created += 1;
        else
          dropped.push({
            format: draft.format,
            reason: 'No account can take this post (check media and accounts)',
          });
      }
      await finish({
        status: 'done',
        created,
        dropped: dropped.map(({ format, reason }) => ({ format, reason })),
        ...(Object.keys(factors).length ? { learned: factors } : {}),
      });
      if (created)
        await this.posts.notifyApproversOfDrafts(organizationId, created);
    } catch (err) {
      this.logger.warn(
        `Social plan ${runId} for ${organizationId} failed: ${(err as Error).message}`,
      );
      await finish({ status: 'failed', error: (err as Error).message });
    }
  }

  private async defaultTargets(
    organizationId: string,
    strategy: SocialContentStrategy,
  ) {
    const channels = (await this.posts.listChannels(organizationId)).filter(
      (c) => c.connected,
    );
    if (!strategy.defaultTargets?.length) {
      return channels.map((c) => ({
        channel: c.channel,
        instanceId: c.instanceId,
      }));
    }
    return strategy.defaultTargets.filter((t) =>
      channels.some(
        (c) => c.channel === t.channel && c.instanceId === t.instanceId,
      ),
    );
  }

  /**
   * Save one AI draft as a post waiting for approval. Accounts the draft can't go to (e.g.
   * Instagram without a JPEG/video) are left off rather than failing at publish time.
   */
  private async saveDraft(
    organizationId: string,
    draft: DraftResult,
    targets: { channel: SocialChannel; instanceId: string }[],
    scheduledAt: Date | undefined,
    runId: string,
    embeddingModel: string,
    offerIds: string[] = [],
    extraMetadata: Record<string, unknown> = {},
  ): Promise<string | null> {
    const media: SocialPostMedia[] = [];
    if (draft.mediaIds.length) {
      const rows = await this.db
        .select({
          id: marketingMaterials.id,
          url: marketingMaterials.url,
          mediaType: marketingMaterials.mediaType,
          mimeType: marketingMaterials.mimeType,
        })
        .from(marketingMaterials)
        .where(
          and(
            eq(marketingMaterials.organizationId, organizationId),
            inArray(marketingMaterials.id, draft.mediaIds),
          ),
        );
      for (const id of draft.mediaIds) {
        const r = rows.find((x) => x.id === id);
        if (r)
          media.push({
            url: r.url,
            mediaType: r.mediaType,
            mimeType: r.mimeType,
            marketingMaterialId: r.id,
          });
      }
    }
    const usable = targets.filter(
      (t) =>
        validatePostForChannels(draft.caption, media, [{ channel: t.channel }])
          .length === 0,
    );
    if (!usable.length) return null;

    return this.db.transaction(async (tx) => {
      const [post] = await tx
        .insert(socialPosts)
        .values({
          organizationId,
          status: 'pending_approval',
          caption: draft.caption,
          media,
          scheduledAt: scheduledAt ?? null,
          source: 'ai',
          format: draft.format,
          embedding: draft.embedding,
          embeddingModel: draft.embedding ? embeddingModel : null,
          metadata: {
            aiOriginal: draft.caption,
            runId,
            factIds: draft.factIds,
            ...(offerIds.length ? { offerIds } : {}),
            factLabels: draft.factLabels,
            ...(draft.scores ? { scores: draft.scores } : {}),
            ...extraMetadata,
          },
        })
        .returning({ id: socialPosts.id });
      await tx
        .insert(socialPostTargets)
        .values(usable.map((t) => ({ ...t, organizationId, postId: post.id })));
      return post.id;
    });
  }

  /**
   * G2.3: one draft post from an operations update (e.g. "Block arrival" with yard photos).
   * The update is a fact the writer must cite, the photos are attached as-is, and the draft
   * waits for approval like any AI draft. Returns the post id, or null when it was dropped.
   */
  async draftFromOperations(
    organizationId: string,
    input: {
      formName: string;
      lines: string[];
      materialIds: string[];
      submissionId: string;
      formId: string;
    },
  ): Promise<{ postId: string | null; reason?: string }> {
    return this.draftFromEvent(organizationId, {
      fact: {
        id: 'U1',
        kind: 'business',
        label: input.formName,
        text: input.lines.join('; '),
      },
      format: 'behind_the_scenes',
      brief: `Something just happened at our business — "${input.formName}": ${input.lines.join('; ')}. Write a short post about it for customers, citing U1. Do not mention what we paid, who supplied it, vehicles or anyone's contact details.`,
      materialIds: input.materialIds,
      runId: `ops:${input.submissionId}`,
      metadata: {
        origin: 'operations',
        submissionId: input.submissionId,
        formId: input.formId,
      },
    });
  }

  /** G2.4: a customer's own words and photos (they agreed to sharing) as a customer story. */
  async draftFromReview(
    organizationId: string,
    input: {
      firstName: string | null;
      product: string | null;
      text: string;
      materialIds: string[];
      requestId: string;
    },
  ): Promise<{ postId: string | null; reason?: string }> {
    const who = input.firstName || 'A customer';
    return this.draftFromEvent(organizationId, {
      fact: {
        id: 'R1',
        kind: 'testimonial',
        label: `${who}${input.product ? ` — ${input.product}` : ''}`,
        text:
          input.text ||
          `${who} sent us photos of their ${input.product || 'order'}.`,
      },
      format: 'customer_story',
      brief: `${who} bought ${input.product || 'from us'} and sent us this, citing R1. Write a short customer story post in their words. Use only the first name, never their phone number, address or surname.`,
      materialIds: input.materialIds,
      runId: `review:${input.requestId}`,
      metadata: { origin: 'review', reviewRequestId: input.requestId },
    });
  }

  /** One draft about one real event, with that event's own photos. Waits for approval. */
  private async draftFromEvent(
    organizationId: string,
    input: {
      fact: OrgContext['facts'][number];
      format: ContentFormat;
      brief: string;
      materialIds: string[];
      runId: string;
      metadata: Record<string, unknown>;
    },
  ): Promise<{ postId: string | null; reason?: string }> {
    await this.assertBudget(organizationId);
    const ctx = await this.buildContext(organizationId);
    ctx.facts.push(input.fact);
    const targets = await this.defaultTargets(organizationId, ctx.strategy);
    ctx.channels = [...new Set(targets.map((t) => t.channel))];
    const { drafts, dropped } = await this.generateDrafts(organizationId, ctx, [
      {
        index: 1,
        format: input.format,
        hook: hookFor(ctx.recentCaptions.length),
        brief: input.brief,
      },
    ]);
    const draft = drafts[0];
    if (!draft) return { postId: null, reason: dropped[0]?.reason };
    // The photos are the point of the post: use the event's own photos, not library picks.
    if (input.materialIds.length) draft.mediaIds = input.materialIds;
    const postId = await this.saveDraft(
      organizationId,
      draft,
      targets,
      undefined,
      input.runId,
      ctx.embeddingModel,
      [],
      input.metadata,
    );
    if (postId) await this.posts.notifyApproversOfDrafts(organizationId, 1);
    return postId
      ? { postId }
      : { postId: null, reason: 'No connected account can take this post' };
  }

  /** Weekly auto-plan: orgs that switched it on and haven't planned in the last 6 days. */
  async autoPlanDue(): Promise<number> {
    const rows = await this.db
      .select({
        organizationId: socialContentProfiles.organizationId,
        lastRun: socialContentProfiles.lastRun,
      })
      .from(socialContentProfiles)
      .where(eq(socialContentProfiles.autoPlan, true));
    let started = 0;
    for (const row of rows) {
      const last = row.lastRun?.startedAt
        ? new Date(row.lastRun.startedAt).getTime()
        : 0;
      if (Date.now() - last < 6 * 86_400_000) continue;
      try {
        await this.startPlanRun(row.organizationId, { days: 7 });
        started += 1;
      } catch (err) {
        this.logger.warn(
          `Auto-plan skipped for ${row.organizationId}: ${(err as Error).message}`,
        );
      }
    }
    return started;
  }
}

function normalizeHashtag(tag: string): string {
  const t = tag.trim().replace(/^#+/, '').replace(/\s+/g, '');
  return t ? `#${t}` : '';
}

/** "stone-expert-jaipur" → "Stone Expert Jaipur", for orgs without a business profile yet. */
function humanizeSlug(slug: string | null | undefined): string {
  return (slug || '')
    .split(/[-_]+/)
    .filter((w) => w && !/^[0-9a-f]{6,}$/i.test(w))
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** Price as a customer reads it; the unit only for per-unit or recurring pricing. */
function formatPrice(p: {
  basePrice: string;
  currency: string;
  unit: string | null;
  pricingType: string;
}): string {
  const amount = Number(p.basePrice);
  const shown = Number.isInteger(amount) ? String(amount) : amount.toFixed(2);
  const per =
    p.pricingType === 'unit' && p.unit
      ? `/${p.unit}`
      : p.pricingType === 'recurring'
        ? ` (recurring${p.unit ? `, per ${p.unit}` : ''})`
        : '';
  return `${p.currency} ${shown}${per}`;
}
