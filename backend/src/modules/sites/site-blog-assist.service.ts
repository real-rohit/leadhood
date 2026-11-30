import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { readFile } from 'node:fs/promises';
import { and, eq, isNotNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import {
  sitePages,
  sitePosts,
  sites,
} from '../../core/database/schema/sites.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { SocialContentService } from '../social/content/social-content.service.js';
import { MARKETING_OPS } from '../social/content/social-spend.service.js';
import { topicOverlap } from './site-blog-ai.util.js';
import { textOf } from './site-blog.util.js';
import {
  ASSIST_ACTIONS,
  ASSIST_PER_MONTH,
  MAX_BODY,
  MAX_SELECTION,
  assistPrompt,
  assistSchema,
  isSelectionAction,
  shapeResult,
  type AssistInput,
} from './site-blog-assist.util.js';

const SYSTEM =
  'You are a careful writing assistant for a small Indian business blog. You write plainly and specifically, like the owner explaining to a customer. You never invent prices, sizes, stock, delivery times, guarantees, certifications or customer names.';

const monthKey = (organizationId: string, now = new Date()) =>
  `blog:assist:${organizationId}:${now.toISOString().slice(0, 7)}`;

/**
 * G10.4: the AI writing assistant in the blog editor — rewrite, translate, outline, intro,
 * FAQ, TL;DR, keyphrase/title/description options, photo alt text — and link suggestions
 * (no AI). Results come back with the numbers and stock phrases to check; nothing is saved.
 */
@Injectable()
export class SiteBlogAssistService {
  private readonly logger = new Logger(SiteBlogAssistService.name);

  constructor(
    private readonly database: DatabaseService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly content: SocialContentService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
  ) {}

  private get db() {
    return this.database.db;
  }

  async usage(organizationId: string) {
    const used = Number((await this.redis.get(monthKey(organizationId))) ?? 0);
    return { used, cap: ASSIST_PER_MONTH };
  }

  private async takeOne(organizationId: string) {
    const { used, cap } = await this.usage(organizationId);
    if (used >= cap) {
      throw new BadRequestException(
        `The writing assistant has been used ${cap} times this month, which is the limit. It starts again next month; you can keep writing yourself.`,
      );
    }
    await this.content.assertBudget(organizationId);
  }

  private async count(organizationId: string) {
    const client = this.redis.getClient();
    const key = monthKey(organizationId);
    await client.incr(key);
    await client.expire(key, 40 * 86_400);
  }

  private aiFailed(organizationId: string, err: unknown): never {
    if (err instanceof HttpException) throw err;
    this.logger.warn(
      `Blog assistant failed for ${organizationId}: ${(err as Error).message}`,
    );
    throw new ServiceUnavailableException(
      'The AI did not respond. Check AI Orchestration → AI settings (provider, API key and model), then try again.',
    );
  }

  async assist(organizationId: string, input: AssistInput) {
    if (!ASSIST_ACTIONS.includes(input.action))
      throw new BadRequestException('Unknown action');
    const text = (input.text ?? '').trim().slice(0, MAX_SELECTION);
    if (isSelectionAction(input.action) && !text) {
      throw new BadRequestException('Select some text first');
    }
    if (input.action === 'custom' && !input.instruction?.trim()) {
      throw new BadRequestException('Say what the AI should do with the text');
    }
    const body = (input.body ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, MAX_BODY);
    if (
      !isSelectionAction(input.action) &&
      body.split(' ').length < 20 &&
      !input.title?.trim()
    ) {
      throw new BadRequestException('Write a title or a few sentences first');
    }
    await this.takeOne(organizationId);
    const ctx = await this.content.buildContext(organizationId);
    const facts = ctx.facts.filter((f) => f.text?.trim()).slice(0, 30);
    const prompt = assistPrompt(
      {
        ...input,
        text,
        body,
        title: input.title?.slice(0, 200),
        focusKeyphrase: input.focusKeyphrase?.slice(0, 100),
      },
      { business: ctx.businessName, industry: ctx.industry, facts },
    );
    try {
      const raw = await this.ai.generateStructured<Record<string, unknown>>(
        organizationId,
        MARKETING_OPS.blogAssist,
        prompt,
        assistSchema(input.action),
        SYSTEM,
        'low',
      );
      const result = shapeResult(
        input.action,
        raw,
        [
          text,
          body,
          input.title ?? '',
          ...facts.map((f) => `${f.label} ${f.text}`),
        ],
        ctx.bannedPhrases,
      );
      await this.count(organizationId);
      return { ...result, usage: await this.usage(organizationId) };
    } catch (err) {
      this.aiFailed(organizationId, err);
    }
  }

  /** Alt text for a library photo, written from the photo itself (needs a Gemini key). */
  async altText(
    organizationId: string,
    materialId: string,
    context: { title?: string; focusKeyphrase?: string },
  ) {
    const [m] = await this.db
      .select({
        name: marketingMaterials.name,
        storageKey: marketingMaterials.storageKey,
        mimeType: marketingMaterials.mimeType,
        mediaType: marketingMaterials.mediaType,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.id, materialId),
          eq(marketingMaterials.organizationId, organizationId),
        ),
      );
    if (!m || m.mediaType !== 'image')
      throw new BadRequestException('Pick a photo from your library');
    if (!m.storageKey)
      throw new BadRequestException(
        'This photo is not stored in Leadhood, so the AI cannot look at it',
      );
    const obj = await this.storage.readObject(m.storageKey).catch(() => null);
    const bytes =
      obj?.buffer ??
      (obj?.path ? await readFile(obj.path).catch(() => null) : null);
    if (!bytes || bytes.length > 8 * 1024 * 1024)
      throw new BadRequestException('The photo could not be read');
    await this.takeOne(organizationId);
    try {
      const out = await this.ai.generateStructuredFromMedia(
        organizationId,
        MARKETING_OPS.blogAssist,
        [
          'Write alt text for this photo on a business blog: what the photo shows, in plain words, under 125 characters.',
          context.title
            ? `The post is about: ${context.title.slice(0, 200)}`
            : '',
          context.focusKeyphrase
            ? `Use the words "${context.focusKeyphrase.slice(0, 100)}" only if they truly describe the photo.`
            : '',
          'No "image of" or "photo of". No prices or claims.',
        ]
          .filter(Boolean)
          .join('\n'),
        [
          {
            mimeType: m.mimeType || obj?.mimeType || 'image/jpeg',
            base64: bytes.toString('base64'),
          },
        ],
        { alt: 'The alt text, under 125 characters.' },
        SYSTEM,
      );
      const alt = String(out?.alt ?? '')
        .replace(/\s+/g, ' ')
        .replace(/^(an? )?(image|photo|picture) of /i, '')
        .trim()
        .slice(0, 125);
      if (!alt) throw new Error('empty');
      await this.count(organizationId);
      return { alt, usage: await this.usage(organizationId) };
    } catch (err) {
      if ((err as Error).message?.includes('Gemini')) {
        throw new BadRequestException(
          'Writing alt text from a photo needs a Gemini API key in AI Orchestration → AI settings.',
        );
      }
      this.aiFailed(organizationId, err);
    }
  }

  /** Pages and posts of the site worth linking from this text (word overlap; no AI, no cost). */
  async linkSuggestions(organizationId: string, postId: string, text: string) {
    const [site] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const [posts, pages] = await Promise.all([
      this.db
        .select({
          id: sitePosts.id,
          title: sitePosts.title,
          slug: sitePosts.slug,
          tags: sitePosts.tags,
          body: sitePosts.bodyHtml,
          cornerstone: sitePosts.seo,
        })
        .from(sitePosts)
        .where(
          and(
            eq(sitePosts.organizationId, organizationId),
            eq(sitePosts.status, 'published'),
            isNotNull(sitePosts.publishedAt),
          ),
        ),
      site
        ? this.db
            .select({ title: sitePages.title, slug: sitePages.slug })
            .from(sitePages)
            .where(
              and(
                eq(sitePages.siteId, site.id),
                eq(sitePages.hidden, false),
                isNotNull(sitePages.publishedAt),
              ),
            )
        : Promise.resolve([] as { title: string; slug: string }[]),
    ]);
    const words = text.slice(0, MAX_BODY);
    const candidates = [
      ...posts
        .filter((p) => p.id !== postId)
        .map((p) => ({
          kind: 'post' as const,
          title: p.title,
          path: `/blog/${p.slug}`,
          cornerstone: Boolean(p.cornerstone?.cornerstone),
          score: topicOverlap(
            words,
            `${p.title} ${p.tags.join(' ')} ${textOf(p.body).slice(0, 600)}`,
          ),
        })),
      ...pages
        .filter((p) => p.slug)
        .map((p) => ({
          kind: 'page' as const,
          title: p.title,
          path: `/${p.slug}`,
          cornerstone: false,
          score: topicOverlap(words, p.title),
        })),
    ];
    return (
      candidates
        .filter((c) => c.score > 0 || c.cornerstone)
        // Cornerstone posts first among equals: they are the ones other posts should link to.
        .sort(
          (a, b) =>
            b.score +
            (b.cornerstone ? 0.2 : 0) -
            (a.score + (a.cornerstone ? 0.2 : 0)),
        )
        .slice(0, 8)
        .map(({ kind, title, path, cornerstone }) => ({
          kind,
          title,
          path,
          cornerstone,
        }))
    );
  }
}
