import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { and, desc, eq, gte, isNotNull, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import {
  searchConsoleStats,
  socialInboxInsights,
} from '../../core/database/schema/marketing_growth.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { sitePosts } from '../../core/database/schema/sites.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import { searchOverview } from '../website-check/search-console.util.js';
import { packFor } from './site-packs.util.js';
import { SiteBlogService } from './site-blog.service.js';
import {
  AI_DRAFTS_PER_WEEK,
  BLOG_LANGUAGES,
  buildDraftHtml,
  rankIdeas,
  topicOverlap,
  type AiDraft,
  type BlogLanguage,
} from './site-blog-ai.util.js';

const MAX_FACTS = 40;
const LOCK_SECONDS = 120;

export interface IdeaPick {
  source: string;
  title: string;
  target?: string;
}

export interface Brief {
  target: string;
  audience: string;
  angle: string;
  outline: string[];
}

const BRIEF_SCHEMA = {
  type: 'object',
  properties: {
    target: { type: 'string' },
    audience: { type: 'string' },
    angle: { type: 'string' },
    outline: { type: 'array', items: { type: 'string' } },
  },
  required: ['target', 'audience', 'angle', 'outline'],
};

const PARAGRAPH = {
  type: 'object',
  properties: {
    text: { type: 'string' },
    factIds: { type: 'array', items: { type: 'string' } },
  },
  required: ['text', 'factIds'],
};

const DRAFT_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          paragraphs: { type: 'array', items: PARAGRAPH },
          bullets: { type: 'array', items: PARAGRAPH },
        },
        required: ['heading', 'paragraphs', 'bullets'],
      },
    },
    fillIns: { type: 'array', items: { type: 'string' } },
  },
  required: ['title', 'summary', 'sections', 'fillIns'],
};

const SYSTEM =
  'You write helpful blog posts for a small Indian business website. You write like the owner explaining to a customer: plain, specific and honest. You never invent prices, sizes, stock, delivery times, guarantees, certifications, customer names or numbers.';

const languageOf = (value: unknown): BlogLanguage =>
  BLOG_LANGUAGES.includes(value as BlogLanguage)
    ? (value as BlogLanguage)
    : 'English';

const languageRule = (language: BlogLanguage) =>
  language === 'Hindi'
    ? 'Write in Hindi (Devanagari script). Product names and units may stay in English.'
    : language === 'Hinglish'
      ? 'Write in Hinglish: Hindi in Latin letters, mixed with everyday English words, the way customers type on WhatsApp.'
      : 'Write in simple Indian English.';

/**
 * G9.2: AI blog drafts from what customers ask and search. Ideas are ranked from the inbox
 * (G2.2), Search Console (G7.4), the products, the season and the industry pack; the owner picks
 * one, sees a short brief, then gets a draft built only on the CRM's facts. A draft is never
 * published by itself, its "fill in" lines must be finished first, and there are at most
 * AI_DRAFTS_PER_WEEK of them.
 */
@Injectable()
export class SiteBlogAiService {
  private readonly logger = new Logger(SiteBlogAiService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly content: SocialContentService,
    private readonly blog: SiteBlogService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** AI drafts made in the last 7 days, and when the oldest of them stops counting. */
  private async weekUsage(organizationId: string) {
    const since = new Date(Date.now() - 7 * 86_400_000);
    const rows = await this.db
      .select({ createdAt: sitePosts.createdAt })
      .from(sitePosts)
      .where(
        and(
          eq(sitePosts.organizationId, organizationId),
          isNotNull(sitePosts.ai),
          gte(sitePosts.createdAt, since),
        ),
      )
      .orderBy(sitePosts.createdAt);
    const used = rows.length;
    return {
      used,
      cap: AI_DRAFTS_PER_WEEK,
      nextAt:
        used >= AI_DRAFTS_PER_WEEK
          ? new Date(rows[0].createdAt.getTime() + 7 * 86_400_000).toISOString()
          : null,
    };
  }

  /** Searches the site is on page two for, from the stored Search Console rows. */
  async nearPageOne(organizationId: string) {
    const since = new Date(Date.now() - 60 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const rows = await this.db
      .select({
        date: searchConsoleStats.date,
        kind: searchConsoleStats.kind,
        key: searchConsoleStats.key,
        clicks: searchConsoleStats.clicks,
        impressions: searchConsoleStats.impressions,
        position: searchConsoleStats.position,
      })
      .from(searchConsoleStats)
      .where(
        and(
          eq(searchConsoleStats.organizationId, organizationId),
          gte(searchConsoleStats.date, since),
          inArray(searchConsoleStats.kind, ['page', 'query']),
        ),
      );
    return rows.length ? searchOverview(rows).nearPageOne : [];
  }

  /** Ranked post ideas, and how many AI drafts are left this week. */
  async ideas(organizationId: string, now = new Date()) {
    const [ctx, insight, nearPageOne, existing, usage] = await Promise.all([
      this.content.buildContext(organizationId),
      this.db
        .select({ topics: socialInboxInsights.topics })
        .from(socialInboxInsights)
        .where(eq(socialInboxInsights.organizationId, organizationId))
        .then((r) => r[0]),
      this.nearPageOne(organizationId),
      this.db
        .select({ title: sitePosts.title, tags: sitePosts.tags })
        .from(sitePosts)
        .where(eq(sitePosts.organizationId, organizationId)),
      this.weekUsage(organizationId),
    ]);
    const ideas = rankIdeas({
      questions: insight?.topics ?? [],
      nearPageOne,
      products: ctx.facts.filter((f) => f.kind === 'product'),
      pack: packFor(ctx.industry, ctx.description, ctx.businessName),
      now,
      existing,
    });
    return { ideas, usage, hasSearchConsole: nearPageOne.length > 0 };
  }

  private cleanPick(pick: IdeaPick): Required<IdeaPick> {
    const title = String(pick?.title ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    if (!title) throw new BadRequestException('Pick an idea first');
    return {
      source: String(pick.source ?? 'manual').slice(0, 20),
      title,
      target: String(pick.target || title)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 200),
    };
  }

  private async assertCap(organizationId: string) {
    const usage = await this.weekUsage(organizationId);
    if (usage.used >= usage.cap) {
      throw new BadRequestException(
        `${usage.cap} AI drafts a week is the limit, so each post gets proper attention. The next one is free on ${usage.nextAt?.slice(0, 10)}. You can still write posts yourself.`,
      );
    }
  }

  private aiFailed(organizationId: string, err: unknown): never {
    if (err instanceof HttpException) throw err;
    this.logger.warn(
      `Blog AI failed for ${organizationId}: ${(err as Error).message}`,
    );
    throw new ServiceUnavailableException(
      'The AI did not respond. Check AI Orchestration → AI settings (provider, API key and model), then try again.',
    );
  }

  /** A short brief for an idea: the search it answers, who it's for, and an outline. */
  async brief(
    organizationId: string,
    pickInput: IdeaPick,
    languageInput?: string,
  ): Promise<Brief> {
    const pick = this.cleanPick(pickInput);
    const language = languageOf(languageInput);
    await this.assertCap(organizationId);
    await this.content.assertBudget(organizationId);
    const ctx = await this.content.buildContext(organizationId);
    try {
      const out = await this.ai.generateStructured<Brief>(
        organizationId,
        MARKETING_OPS.blogBrief,
        [
          `Business: ${ctx.businessName}${ctx.industry ? ` (${ctx.industry})` : ''}.`,
          ctx.description ? `About: ${ctx.description}` : '',
          ctx.audience ? `Customers: ${ctx.audience}` : '',
          `Post idea: ${pick.title}`,
          `The search or question it should answer: ${pick.target}`,
          '',
          'Write a short brief for one helpful blog post:',
          '- target: the search phrase a buyer would type (short, in the words customers use);',
          '- audience: who is reading and what they need to decide;',
          '- angle: in one sentence, what makes this post useful rather than generic;',
          '- outline: 4 to 6 section headings that answer the question in order. No "Introduction" or "Conclusion" headings.',
          languageRule(language),
        ]
          .filter(Boolean)
          .join('\n'),
        BRIEF_SCHEMA,
        SYSTEM,
        'low',
      );
      const outline = (out?.outline ?? [])
        .map((h) => String(h).replace(/\s+/g, ' ').trim().slice(0, 120))
        .filter(Boolean)
        .slice(0, 6);
      if (!outline.length) throw new Error('empty outline');
      return {
        target: String(out.target || pick.target).slice(0, 200),
        audience: String(out.audience ?? '').slice(0, 300),
        angle: String(out.angle ?? '').slice(0, 300),
        outline,
      };
    } catch (err) {
      this.aiFailed(organizationId, err);
    }
  }

  /** Library photos that match the topic, best first (none if nothing matches). */
  private async photosFor(organizationId: string, topic: string) {
    const rows = await this.db
      .select({
        id: marketingMaterials.id,
        name: marketingMaterials.name,
        description: marketingMaterials.description,
        tags: marketingMaterials.tags,
        url: marketingMaterials.url,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.mediaType, 'image'),
          eq(marketingMaterials.isActive, true),
        ),
      )
      .orderBy(desc(marketingMaterials.createdAt))
      .limit(200);
    return rows
      .map((r) => ({
        ...r,
        score: topicOverlap(topic, `${r.name} ${r.tags.join(' ')}`),
      }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((r) => ({
        id: r.id,
        alt: r.name,
        url: /^https?:\/\//i.test(r.url)
          ? r.url
          : this.storage.getPublicUrl(r.url),
      }));
  }

  /**
   * Writes the draft and saves it as a draft post. Numbers must come from a cited fact; what the
   * CRM can't answer becomes a "fill in" line; the owner's own experience goes in its own section.
   */
  async draft(
    organizationId: string,
    userId: string | null,
    input: {
      idea: IdeaPick;
      brief: Brief;
      language?: string;
      experience?: string | null;
    },
  ) {
    const pick = this.cleanPick(input.idea);
    const language = languageOf(input.language);
    const outline = (input.brief?.outline ?? [])
      .map((h) => String(h).replace(/\s+/g, ' ').trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 8);
    if (!outline.length)
      throw new BadRequestException('The outline needs at least one heading');
    const experience =
      String(input.experience ?? '')
        .trim()
        .slice(0, 1500) || null;

    // One draft at a time per business, so a double click can't pass the weekly limit.
    const lock = `site:blog:ai:${organizationId}`;
    if (!(await this.redis.setIfNotExists(lock, '1', LOCK_SECONDS))) {
      throw new BadRequestException('A draft is already being written');
    }
    try {
      await this.assertCap(organizationId);
      await this.content.assertBudget(organizationId);
      const ctx = await this.content.buildContext(organizationId);
      const facts = ctx.facts
        .filter((f) => f.text?.trim() || f.label?.trim())
        .slice(0, MAX_FACTS);
      const prompt = [
        `Business: ${ctx.businessName}${ctx.industry ? ` (${ctx.industry})` : ''}.`,
        ctx.audience ? `Customers: ${ctx.audience}` : '',
        ctx.tone ? `Tone: ${ctx.tone}` : '',
        `Post: ${pick.title}`,
        `It answers the search: ${input.brief.target || pick.target}`,
        input.brief.audience ? `Reader: ${input.brief.audience}` : '',
        input.brief.angle ? `Angle: ${input.brief.angle}` : '',
        `Sections, in this order (use these headings): ${outline.map((h, i) => `${i + 1}. ${h}`).join(' ')}`,
        '',
        'Rules:',
        '- 2 to 4 short paragraphs per section, plus bullets where a list helps. 700 to 1,100 words in all.',
        '- Any price, size, thickness, quantity, time, place served or claim about THIS business must come from the FACTS below: put the ids of the facts a paragraph uses in its factIds.',
        '- General knowledge of the trade (how a material behaves, what to check when buying) is fine without a fact, but give no numbers for it.',
        '- When the post needs something the facts do not hold (their prices, delivery areas, how long a job takes), do not guess: add a short line to fillIns saying what the owner should write.',
        '- No stock phrases ("look no further", "one-stop shop", "top-notch", "unparalleled", "in today\'s world"). No hype. No headings called Introduction or Conclusion.',
        '- The summary: one or two sentences for Google, under 160 characters.',
        '- Write the post title in the words a buyer searches with, under 70 characters.',
        languageRule(language),
        '',
        `FACTS\n${facts.map((f) => `[${f.id}] ${f.label} — ${f.text}`).join('\n') || '(none: use fillIns for anything specific)'}`,
      ]
        .filter(Boolean)
        .join('\n');

      let draft: AiDraft;
      try {
        draft = await this.ai.generateStructured<AiDraft>(
          organizationId,
          MARKETING_OPS.blogDraft,
          prompt,
          DRAFT_SCHEMA,
          SYSTEM,
        );
        if (!draft?.sections?.length) throw new Error('empty draft');
      } catch (err) {
        this.aiFailed(organizationId, err);
      }

      const photos = await this.photosFor(
        organizationId,
        `${pick.title} ${pick.target}`,
      );
      const built = buildDraftHtml(draft, {
        facts,
        business: ctx.businessName,
        experience,
        // The first matching photo is the cover; the others go in the text.
        photos: photos.slice(1),
        bannedPhrases: ctx.bannedPhrases,
      });
      const factLabels = new Map(facts.map((f) => [f.id, f.label]));
      const title =
        String(draft.title || pick.title)
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 200) || pick.title;
      const post = await this.blog.create(organizationId, userId, {
        title,
        bodyHtml: built.html,
        excerpt: built.summary || null,
        coverMaterialId: photos[0]?.id ?? null,
        seoDescription: built.summary ? built.summary.slice(0, 170) : null,
        authorName: ctx.businessName,
      });
      await this.db
        .update(sitePosts)
        .set({
          ai: {
            source: pick.source,
            idea: pick.title,
            target: input.brief.target || pick.target,
            language,
            outline,
            facts: built.factIds.map((id) => ({
              id,
              label: factLabels.get(id) ?? id,
            })),
            fillIns: built.fillIns,
            stockPhrases: built.stockPhrases,
            createdAt: new Date().toISOString(),
          },
        })
        .where(
          and(
            eq(sitePosts.id, post.id),
            eq(sitePosts.organizationId, organizationId),
          ),
        );
      return this.blog.get(organizationId, post.id);
    } finally {
      await this.redis.del(lock);
    }
  }

  /** For tests and the screen: how many AI drafts were made this week. */
  usage(organizationId: string) {
    return this.weekUsage(organizationId);
  }
}
