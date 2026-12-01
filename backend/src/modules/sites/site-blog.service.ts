import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, desc, eq, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import {
  marketingLinks,
  type WebsitePlatform,
} from '../../core/database/schema/marketing_growth.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import { products } from '../../core/database/schema/products.js';
import {
  siteAuthors,
  sitePostRevisions,
  sitePosts,
  sites,
  type SiteBlock,
  type PostSeo,
  type SiteSeo,
  type SitePostShare,
} from '../../core/database/schema/sites.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { MarketingLinksService } from '../social/growth/marketing-links.service.js';
import {
  cleanBody,
  cleanBodyReport,
  postPhotos,
  resolveSeoTemplate,
  cleanTags,
  excerptFrom,
  postSlug,
  postState,
  readingMinutes,
  tagSlug,
  wordCount,
  type blogRoute,
} from './site-blog.util.js';
import { fillInsLeft } from './site-blog-ai.util.js';
import {
  blogPublishing,
  postTextHash,
  ventaiqCanonical,
  websiteRedirect,
  type BlogPublishing,
} from './blog-publishing.util.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { addLinkInHtml, linkPlace } from './site-blog-health.util.js';
import {
  escapeHtml,
  fillProductCards,
  headingAnchors,
  numberSources,
  postFaqs,
  productIds,
  type ProductCard,
} from './site-blog-blocks.util.js';
import { firstImage, formatPrice } from './site-products.util.js';

export interface PostInput {
  title?: string;
  slug?: string;
  excerpt?: string | null;
  bodyHtml?: string;
  bodyJson?: Record<string, unknown> | null;
  coverMaterialId?: string | null;
  tags?: string[];
  authorName?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  /** G10.1: what the cover photo shows. */
  coverAlt?: string | null;
  /** G10.2: SEO settings (Yoast/Rank Math style). */
  focusKeyphrase?: string | null;
  relatedKeyphrases?: string[];
  ogTitle?: string | null;
  ogDescription?: string | null;
  ogImageMaterialId?: string | null;
  canonical?: string | null;
  noindex?: boolean;
  nofollow?: boolean;
  cornerstone?: boolean;
  /** G9.3: YYYY-MM-DD the draft is planned for; null clears it. */
  plannedFor?: string | null;
  /** G10.3: the author's profile, the primary category, the table of contents, the schema type. */
  authorId?: string | null;
  category?: string | null;
  showToc?: boolean;
  schemaType?: 'BlogPosting' | 'Article' | 'NewsArticle' | null;
}

/** G10.3: why a version of a post was kept. */
export type RevisionReason =
  | 'autosave'
  | 'save'
  | 'publish'
  | 'restore'
  /** G11.2: a link to another post was added to this one. */
  | 'link';
/** Saves within this time make one version; a post keeps this many. */
const REVISION_WINDOW_MS = 10 * 60_000;
const MAX_REVISIONS = 50;
export const SCHEMA_TYPES = ['BlogPosting', 'Article', 'NewsArticle'] as const;

type PostRow = typeof sitePosts.$inferSelect;

/** A photo of a post, ready to upload to another site (G10.1). src = where it is in the text. */
export interface ExportMedia {
  /** Which photo it is (cover or a library photo in the text), to find it again (G10.6). */
  key: string;
  src: string | null;
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  alt: string;
  title: string;
  caption: string;
  description: string;
  featured: boolean;
}

const MAX_EXPORT_PHOTOS = 15;
/** G10.5: how long a shared preview link works. */
const PREVIEW_DAYS = 7;
const MAX_EXPORT_BYTES = 8 * 1024 * 1024;
const MAX_EXPORT_TOTAL = 40 * 1024 * 1024;
type BlogRoute = NonNullable<ReturnType<typeof blogRoute>>;

const MAX_LIST = 60;

/** Same key the site service caches a published site under. */
export const sitePublicCacheKey = (subdomain: string) =>
  `site:pub:v1:${subdomain}`;

/**
 * G9.1: the blog behind every Leadhood site (/blog), and Leadhood's own blog (the posts of
 * Leadhood's organization). Posts are written in the dashboard, cleaned before saving, and
 * shown with the site's own header, footer and style. Each published post gets its own
 * tracked WhatsApp link (G1), so the owner sees which article brought enquiries.
 */
@Injectable()
export class SiteBlogService {
  private readonly logger = new Logger(SiteBlogService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly links: MarketingLinksService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private mediaUrl(value: string): string {
    return /^https?:\/\//i.test(value)
      ? value
      : this.storage.getPublicUrl(value);
  }

  /** The published site shows the change (nav, sitemap) at once, not after its cache. */
  private async refreshSite(organizationId: string) {
    const [site] = await this.db
      .select({ subdomain: sites.subdomain })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (!site) return;
    await this.redis
      .getClient()
      .del(sitePublicCacheKey(site.subdomain))
      .catch((err: Error) =>
        this.logger.warn(`Site cache not cleared: ${err.message}`),
      );
  }

  // ---------------------------------------------------------------- dashboard

  private async row(organizationId: string, id: string): Promise<PostRow> {
    const [post] = await this.db
      .select()
      .from(sitePosts)
      .where(
        and(eq(sitePosts.id, id), eq(sitePosts.organizationId, organizationId)),
      );
    if (!post) throw new NotFoundException('Post not found');
    return post;
  }

  private async coverUrls(organizationId: string, ids: string[]) {
    if (!ids.length) return new Map<string, { url: string; alt: string }>();
    const rows = await this.db
      .select({
        id: marketingMaterials.id,
        url: marketingMaterials.url,
        name: marketingMaterials.name,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          inArray(marketingMaterials.id, ids),
        ),
      );
    return new Map(
      rows.map((r) => [r.id, { url: this.mediaUrl(r.url), alt: r.name }]),
    );
  }

  private view(post: PostRow, cover?: { url: string; alt: string }) {
    return {
      id: post.id,
      slug: post.slug,
      title: post.title,
      excerpt: post.excerpt,
      bodyHtml: post.bodyHtml,
      bodyJson: post.bodyJson,
      coverMaterialId: post.coverMaterialId,
      coverUrl: cover?.url ?? null,
      coverAlt: post.coverAlt ?? null,
      tags: post.tags,
      authorName: post.authorName,
      seoTitle: post.seo.title ?? null,
      seoDescription: post.seo.description ?? null,
      focusKeyphrase: post.seo.focusKeyphrase ?? null,
      relatedKeyphrases: post.seo.relatedKeyphrases ?? [],
      ogTitle: post.seo.ogTitle ?? null,
      ogDescription: post.seo.ogDescription ?? null,
      ogImageMaterialId: post.seo.ogImageMaterialId ?? null,
      canonical: post.seo.canonical ?? null,
      noindex: post.seo.noindex ?? false,
      nofollow: post.seo.nofollow ?? false,
      cornerstone: post.seo.cornerstone ?? false,
      schemaType: post.seo.schemaType ?? 'BlogPosting',
      authorId: post.authorId ?? null,
      category: post.category ?? null,
      showToc: post.showToc,
      state: postState(post),
      publishedAt: post.publishedAt,
      updatedAt: post.updatedAt,
      createdAt: post.createdAt,
      words: post.words,
      readingMinutes: readingMinutes(post.words),
      path: `/blog/${post.slug}`,
      ai: post.ai ?? null,
      plannedFor: post.plannedFor ?? null,
      shared: post.shared ?? [],
      fillInsLeft: fillInsLeft(post.bodyHtml),
    };
  }

  /** The business's posts, newest first, with views, WhatsApp clicks, enquiries and sales. */
  async list(organizationId: string) {
    const posts = await this.db
      .select()
      .from(sitePosts)
      .where(eq(sitePosts.organizationId, organizationId))
      .orderBy(desc(sitePosts.updatedAt));
    const covers = await this.coverUrls(
      organizationId,
      posts.map((p) => p.coverMaterialId).filter((id): id is string => !!id),
    );
    const stats = (await this.db.execute(sql`
      SELECT p.id,
        coalesce((SELECT sum(s.count) FROM site_daily_stats s
                  WHERE s.organization_id = p.organization_id AND s.kind = 'view'
                    AND s.path = '/blog/' || p.slug), 0)::int AS views,
        coalesce(l.clicks, 0)::int AS clicks,
        (SELECT count(*) FROM marketing_attributions a WHERE a.link_id = p.link_id)::int AS enquiries,
        -- G9.6: enquiries from the post that became sales (won stage or a recorded purchase).
        (SELECT count(DISTINCT ld.id) FROM marketing_attributions a
           JOIN leads ld ON ld.id = a.lead_id AND ld.deleted_at IS NULL
           LEFT JOIN lead_stages st ON st.id = ld.stage_id
           LEFT JOIN customer_purchases cp ON cp.lead_id = ld.id
         WHERE a.link_id = p.link_id AND (st.kind = 'won' OR cp.id IS NOT NULL))::int AS sales
      FROM site_posts p LEFT JOIN marketing_links l ON l.id = p.link_id
      WHERE p.organization_id = ${organizationId}
    `)) as unknown as {
      id: string;
      views: number;
      clicks: number;
      enquiries: number;
      sales: number;
    }[];
    const byId = new Map(stats.map((s) => [s.id, s]));
    return posts.map((p) => {
      const s = byId.get(p.id);
      return {
        ...this.view(
          p,
          p.coverMaterialId ? covers.get(p.coverMaterialId) : undefined,
        ),
        views: Number(s?.views ?? 0),
        whatsappClicks: Number(s?.clicks ?? 0),
        enquiries: Number(s?.enquiries ?? 0),
        sales: Number(s?.sales ?? 0),
      };
    });
  }

  async get(organizationId: string, id: string) {
    const post = await this.row(organizationId, id);
    const covers = await this.coverUrls(
      organizationId,
      post.coverMaterialId ? [post.coverMaterialId] : [],
    );
    return this.view(
      post,
      post.coverMaterialId ? covers.get(post.coverMaterialId) : undefined,
    );
  }

  /** A free address: the wanted one, or with -2, -3… added. */
  private async freeSlug(
    organizationId: string,
    wanted: string,
    exceptId?: string,
  ) {
    const base = wanted || 'post';
    for (let n = 1; n < 50; n++) {
      const slug = n === 1 ? base : `${base}-${n}`.slice(0, 120);
      const [taken] = await this.db
        .select({ id: sitePosts.id })
        .from(sitePosts)
        .where(
          and(
            eq(sitePosts.organizationId, organizationId),
            eq(sitePosts.slug, slug),
            exceptId ? ne(sitePosts.id, exceptId) : undefined,
          ),
        )
        .limit(1);
      if (!taken) return slug;
    }
    return `${base}-${randomUUID().slice(0, 6)}`;
  }

  private async cleanInput(
    organizationId: string,
    input: PostInput,
    current: PostRow | null,
  ) {
    const out: Partial<typeof sitePosts.$inferInsert> = {};
    if (input.title !== undefined) {
      const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!title) throw new BadRequestException('Give the post a title');
      out.title = title;
    }
    if (input.slug !== undefined) {
      const slug = postSlug(input.slug);
      if (!slug)
        throw new BadRequestException('The address needs letters or numbers');
      if ((await this.freeSlug(organizationId, slug, current?.id)) !== slug) {
        throw new BadRequestException('Another post already uses this address');
      }
      out.slug = slug;
    }
    if (input.excerpt !== undefined)
      out.excerpt =
        input.excerpt?.replace(/\s+/g, ' ').trim().slice(0, 400) || null;
    if (input.bodyHtml !== undefined) {
      out.bodyHtml = cleanBody(input.bodyHtml);
      out.words = wordCount(out.bodyHtml);
    }
    if (input.bodyJson !== undefined) out.bodyJson = input.bodyJson ?? null;
    if (input.coverMaterialId !== undefined) {
      if (input.coverMaterialId) {
        const covers = await this.coverUrls(organizationId, [
          input.coverMaterialId,
        ]);
        if (!covers.size)
          throw new BadRequestException('Pick a photo from your library');
      }
      out.coverMaterialId = input.coverMaterialId || null;
    }
    if (input.tags !== undefined) out.tags = cleanTags(input.tags);
    if (input.coverAlt !== undefined)
      out.coverAlt =
        input.coverAlt?.replace(/\s+/g, ' ').trim().slice(0, 300) || null;
    if (input.plannedFor !== undefined) {
      const day = input.plannedFor?.slice(0, 10) || null;
      if (day && Number.isNaN(Date.parse(`${day}T00:00:00Z`)))
        throw new BadRequestException('Pick a valid day');
      out.plannedFor = day;
    }
    if (input.authorName !== undefined)
      out.authorName = input.authorName?.trim().slice(0, 120) || null;
    if (input.authorId !== undefined) {
      if (input.authorId) {
        const [a] = await this.db
          .select({ id: siteAuthors.id })
          .from(siteAuthors)
          .where(
            and(
              eq(siteAuthors.id, input.authorId),
              eq(siteAuthors.organizationId, organizationId),
            ),
          );
        if (!a) throw new BadRequestException('Pick one of your authors');
      }
      out.authorId = input.authorId || null;
    }
    if (input.category !== undefined)
      out.category =
        input.category?.replace(/\s+/g, ' ').trim().slice(0, 60) || null;
    if (input.showToc !== undefined) out.showToc = Boolean(input.showToc);
    const seoKeys: (keyof PostInput)[] = [
      'seoTitle',
      'seoDescription',
      'focusKeyphrase',
      'relatedKeyphrases',
      'ogTitle',
      'ogDescription',
      'ogImageMaterialId',
      'canonical',
      'noindex',
      'nofollow',
      'cornerstone',
      'schemaType',
    ];
    if (seoKeys.some((k) => input[k] !== undefined)) {
      const seo: PostSeo = { ...(current?.seo ?? {}) };
      const text = (
        key: keyof PostSeo,
        value: string | null | undefined,
        max: number,
      ) => {
        if (value === undefined) return;
        const v = value?.replace(/\s+/g, ' ').trim().slice(0, max);
        if (v) (seo as Record<string, unknown>)[key] = v;
        else delete seo[key];
      };
      text('focusKeyphrase', input.focusKeyphrase, 100);
      text('ogTitle', input.ogTitle, 100);
      text('ogDescription', input.ogDescription, 200);
      if (input.relatedKeyphrases !== undefined) {
        const related = [
          ...new Set(
            input.relatedKeyphrases
              .map((k) => k.replace(/\s+/g, ' ').trim().slice(0, 100))
              .filter(Boolean),
          ),
        ].slice(0, 4);
        if (related.length) seo.relatedKeyphrases = related;
        else delete seo.relatedKeyphrases;
      }
      if (input.canonical !== undefined) {
        const c = input.canonical?.trim();
        if (c && !/^https:\/\/[^\s]+$/i.test(c))
          throw new BadRequestException(
            'The main address must start with https://',
          );
        if (c) seo.canonical = c.slice(0, 500);
        else delete seo.canonical;
      }
      if (input.ogImageMaterialId !== undefined) {
        if (input.ogImageMaterialId) {
          const found = await this.coverUrls(organizationId, [
            input.ogImageMaterialId,
          ]);
          if (!found.size)
            throw new BadRequestException('Pick a photo from your library');
          seo.ogImageMaterialId = input.ogImageMaterialId;
        } else delete seo.ogImageMaterialId;
      }
      for (const flag of ['noindex', 'nofollow', 'cornerstone'] as const) {
        if (input[flag] === undefined) continue;
        if (input[flag]) seo[flag] = true;
        else delete seo[flag];
      }
      if (input.schemaType !== undefined) {
        if (input.schemaType && input.schemaType !== 'BlogPosting') {
          if (!SCHEMA_TYPES.includes(input.schemaType))
            throw new BadRequestException('Unknown schema type');
          seo.schemaType = input.schemaType;
        } else delete seo.schemaType;
      }
      if (input.seoTitle !== undefined) {
        const t = input.seoTitle?.trim().slice(0, 120);
        if (t) seo.title = t;
        else delete seo.title;
      }
      if (input.seoDescription !== undefined) {
        const d = input.seoDescription?.trim().slice(0, 170);
        if (d) seo.description = d;
        else delete seo.description;
      }
      out.seo = seo;
    }
    return out;
  }

  async create(
    organizationId: string,
    userId: string | null,
    input: PostInput,
  ) {
    const values = await this.cleanInput(
      organizationId,
      { ...input, slug: undefined },
      null,
    );
    if (!values.title) throw new BadRequestException('Give the post a title');
    const slug = input.slug
      ? postSlug(input.slug)
      : await this.freeSlug(organizationId, postSlug(values.title));
    if (input.slug && (await this.freeSlug(organizationId, slug)) !== slug) {
      throw new BadRequestException('Another post already uses this address');
    }
    const warnings = this.photoWarnings(input);
    const [post] = await this.db
      .insert(sitePosts)
      .values({
        ...values,
        title: values.title,
        slug,
        organizationId,
        createdBy: userId,
      })
      .returning();
    await this.recordRevision(post, userId, 'save');
    return { ...(await this.get(organizationId, post.id)), warnings };
  }

  async update(
    organizationId: string,
    id: string,
    input: PostInput,
    opts: { userId?: string | null; reason?: RevisionReason } = {},
  ) {
    const current = await this.row(organizationId, id);
    const values = await this.cleanInput(organizationId, input, current);
    // G10.3: autosave keeps drafts safe; a live post changes only when it is saved on purpose.
    if (opts.reason === 'autosave' && postState(current) === 'published') {
      throw new BadRequestException(
        'A published post is not saved automatically. Save it to update the site.',
      );
    }
    await this.baselineRevision(current);
    const [saved] = await this.db
      .update(sitePosts)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(sitePosts.id, id))
      .returning();
    await this.recordRevision(
      saved,
      opts.userId ?? null,
      opts.reason ?? 'save',
    );
    if (postState(current) !== 'draft') await this.refreshSite(organizationId);
    return {
      ...(await this.get(organizationId, id)),
      warnings: this.photoWarnings(input),
    };
  }

  /** G10.3: a post saved before version history existed keeps its old text as the first version. */
  private async baselineRevision(post: PostRow) {
    const [any] = await this.db
      .select({ id: sitePostRevisions.id })
      .from(sitePostRevisions)
      .where(eq(sitePostRevisions.postId, post.id))
      .limit(1);
    if (any) return;
    await this.db.insert(sitePostRevisions).values({
      postId: post.id,
      organizationId: post.organizationId,
      title: post.title,
      excerpt: post.excerpt,
      bodyHtml: post.bodyHtml,
      bodyJson: post.bodyJson,
      words: post.words,
      reason: 'save',
      createdBy: post.createdBy,
      createdAt: post.updatedAt,
      updatedAt: post.updatedAt,
    });
  }

  /**
   * G10.3: keeps the post's text as a version. Saves by the same person within 10 minutes make
   * one version (so autosave doesn't flood the history); publishing and restoring always start a
   * new one. Only the newest 50 are kept.
   */
  async recordRevision(
    post: PostRow,
    userId: string | null,
    reason: RevisionReason,
  ) {
    const [last] = await this.db
      .select()
      .from(sitePostRevisions)
      .where(eq(sitePostRevisions.postId, post.id))
      .orderBy(desc(sitePostRevisions.createdAt))
      .limit(1);
    const same =
      last &&
      last.title === post.title &&
      last.bodyHtml === post.bodyHtml &&
      (last.excerpt ?? null) === (post.excerpt ?? null);
    if (same && reason !== 'publish') return;
    const now = new Date();
    const values = {
      title: post.title,
      excerpt: post.excerpt,
      bodyHtml: post.bodyHtml,
      bodyJson: post.bodyJson,
      words: post.words,
      updatedAt: now,
    };
    const ordinary = (r: string) => r === 'autosave' || r === 'save';
    if (
      last &&
      ordinary(reason) &&
      ordinary(last.reason) &&
      last.createdBy === userId &&
      now.getTime() - last.createdAt.getTime() < REVISION_WINDOW_MS
    ) {
      await this.db
        .update(sitePostRevisions)
        .set({
          ...values,
          reason:
            last.reason === 'save' || reason === 'save' ? 'save' : 'autosave',
        })
        .where(eq(sitePostRevisions.id, last.id));
      return;
    }
    await this.db.insert(sitePostRevisions).values({
      ...values,
      postId: post.id,
      organizationId: post.organizationId,
      reason,
      createdBy: userId,
      createdAt: now,
    });
    await this.db.execute(sql`
      DELETE FROM site_post_revisions WHERE post_id = ${post.id} AND id NOT IN (
        SELECT id FROM site_post_revisions WHERE post_id = ${post.id}
        ORDER BY created_at DESC LIMIT ${MAX_REVISIONS})`);
  }

  /** G10.1: photos the safety filter had to remove are reported, never dropped silently. */
  private photoWarnings(input: PostInput): string[] {
    if (input.bodyHtml === undefined) return [];
    const { droppedImages: n } = cleanBodyReport(input.bodyHtml);
    return n
      ? [
          `${n} photo${n === 1 ? ' was' : 's were'} removed: ${n === 1 ? 'its' : 'their'} address is not secure (https). Add ${n === 1 ? 'it' : 'them'} again from your photo library.`,
        ]
      : [];
  }

  private async businessName(organizationId: string) {
    const [p] = await this.db
      .select({ name: businessProfiles.companyName })
      .from(businessProfiles)
      .where(eq(businessProfiles.organizationId, organizationId));
    return p?.name?.trim() || null;
  }

  /** Publishes now, or at a later time (scheduled). A post needs a title and some text. */
  async publish(
    organizationId: string,
    id: string,
    at?: string | null,
    userId: string | null = null,
  ) {
    const post = await this.row(organizationId, id);
    if (wordCount(post.bodyHtml) < 20) {
      throw new BadRequestException(
        'Write the post first (at least a few sentences).',
      );
    }
    const left = fillInsLeft(post.bodyHtml);
    if (left) {
      throw new BadRequestException(
        `Finish the ${left} "Fill in" line${left === 1 ? '' : 's'} first: they mark what only you can say or check.`,
      );
    }
    const when = at ? new Date(at) : new Date();
    if (Number.isNaN(when.getTime()))
      throw new BadRequestException('Pick a valid time');
    const publishAt = when.getTime() > Date.now() ? when : new Date();
    let linkId = post.linkId;
    if (!linkId) {
      const name = await this.businessName(organizationId);
      const link = await this.links.blogLink(
        organizationId,
        post.title,
        `${name ? `Hi ${name}` : 'Hi'}, I read your article "${post.title.slice(0, 80)}" and would like to know more`,
      );
      linkId = link?.id ?? null;
    }
    await this.db
      .update(sitePosts)
      .set({
        status: 'published',
        publishedAt: publishAt,
        // A post published for the first time gets a summary if it had none.
        excerpt: post.excerpt || excerptFrom(post.bodyHtml) || null,
        linkId,
        updatedAt: new Date(),
      })
      .where(eq(sitePosts.id, id));
    await this.baselineRevision(post);
    await this.recordRevision(
      await this.row(organizationId, id),
      userId,
      'publish',
    );
    await this.refreshSite(organizationId);
    return this.get(organizationId, id);
  }

  /**
   * G9.7: what goes to the business's own WordPress/Shopify site: the cleaned text, the cover
   * and the post's tracked WhatsApp link (made now if the post was never published here).
   */
  async exportable(organizationId: string, id: string) {
    const post = await this.row(organizationId, id);
    if (wordCount(post.bodyHtml) < 20) {
      throw new BadRequestException(
        'Write the post first (at least a few sentences).',
      );
    }
    const left = fillInsLeft(post.bodyHtml);
    if (left) {
      throw new BadRequestException(
        `Finish the ${left} "Fill in" line${left === 1 ? '' : 's'} first: they mark what only you can say or check.`,
      );
    }
    let linkId = post.linkId;
    if (!linkId) {
      const name = await this.businessName(organizationId);
      const link = await this.links.blogLink(
        organizationId,
        post.title,
        `${name ? `Hi ${name}` : 'Hi'}, I read your article "${post.title.slice(0, 80)}" and would like to know more`,
      );
      linkId = link?.id ?? null;
      if (linkId)
        await this.db
          .update(sitePosts)
          .set({ linkId })
          .where(eq(sitePosts.id, id));
    }
    const [link] = linkId
      ? await this.db
          .select({ code: marketingLinks.code })
          .from(marketingLinks)
          .where(eq(marketingLinks.id, linkId))
      : [];
    const covers = await this.coverUrls(
      organizationId,
      post.coverMaterialId ? [post.coverMaterialId] : [],
    );
    const cover = post.coverMaterialId
      ? covers.get(post.coverMaterialId)
      : undefined;
    const whatsappUrl = link ? this.links.linkUrl(link.code) : null;
    return {
      post,
      html: await this.exportBody(organizationId, post.bodyHtml, whatsappUrl),
      cover: cover ? { ...cover, alt: post.coverAlt || cover.alt } : null,
      whatsappUrl,
      authorName: post.authorName || (await this.businessName(organizationId)),
      media: await this.exportMedia(organizationId, post),
    };
  }

  /**
   * G10.6: the post's text for another site: product cards filled in from the CRM, and the
   * WhatsApp buttons pointing at the post's tracked link (dropped when it has none).
   */
  private async exportBody(
    organizationId: string,
    html: string,
    whatsappUrl: string | null,
  ) {
    const filled = fillProductCards(
      numberSources(html),
      await this.productCards(organizationId, productIds(html)),
    );
    return whatsappUrl
      ? filled
          .split('href="#whatsapp"')
          .join(
            `href="${escapeHtml(whatsappUrl)}" target="_blank" rel="noopener noreferrer"`,
          )
      : filled.replace(/<p data-wa-button[^>]*>[\s\S]*?<\/p>/g, '');
  }

  /**
   * G10.1: the post's photos for another site, with their bytes read from Leadhood's own storage
   * (only the business's own library photos; other photos stay linked). The cover comes first.
   */
  private async exportMedia(
    organizationId: string,
    post: PostRow,
  ): Promise<ExportMedia[]> {
    const photos = postPhotos(post.bodyHtml)
      .filter((p) => p.materialId)
      .slice(0, MAX_EXPORT_PHOTOS);
    const ids = [
      ...new Set(
        [post.coverMaterialId, ...photos.map((p) => p.materialId)].filter(
          (x): x is string => !!x,
        ),
      ),
    ];
    if (!ids.length) return [];
    const rows = await this.db
      .select({
        id: marketingMaterials.id,
        name: marketingMaterials.name,
        description: marketingMaterials.description,
        storageKey: marketingMaterials.storageKey,
        fileName: marketingMaterials.fileName,
        mimeType: marketingMaterials.mimeType,
        mediaType: marketingMaterials.mediaType,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          inArray(marketingMaterials.id, ids),
        ),
      );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const bytesOf = new Map<
      string,
      { bytes: Buffer; mimeType: string } | null
    >();
    let total = 0;
    const load = async (id: string) => {
      if (bytesOf.has(id)) return bytesOf.get(id) ?? null;
      const row = byId.get(id);
      let out: { bytes: Buffer; mimeType: string } | null = null;
      if (row?.storageKey && row.mediaType === 'image') {
        const obj = await this.storage
          .readObject(row.storageKey)
          .catch(() => null);
        const bytes =
          obj?.buffer ??
          (obj?.path ? await readFile(obj.path).catch(() => null) : null);
        if (
          bytes &&
          bytes.length <= MAX_EXPORT_BYTES &&
          total + bytes.length <= MAX_EXPORT_TOTAL
        ) {
          total += bytes.length;
          out = {
            bytes,
            mimeType: row.mimeType || obj?.mimeType || 'image/jpeg',
          };
        }
      }
      bytesOf.set(id, out);
      return out;
    };
    const media: ExportMedia[] = [];
    if (post.coverMaterialId) {
      const row = byId.get(post.coverMaterialId);
      const file = await load(post.coverMaterialId);
      if (row && file) {
        media.push({
          key: `cover:${post.coverMaterialId}`,
          src: null,
          ...file,
          fileName: row.fileName || `${row.name}.jpg`,
          alt: post.coverAlt || row.name,
          title: row.name,
          caption: '',
          description: row.description || '',
          featured: true,
        });
      }
    }
    for (const p of photos) {
      const row = byId.get(p.materialId!);
      const file = await load(p.materialId!);
      if (!row || !file) continue;
      media.push({
        key: `photo:${p.materialId}`,
        src: p.src,
        ...file,
        fileName: row.fileName || `${row.name}.jpg`,
        alt: p.alt || row.name,
        title: p.title || row.name,
        caption: p.caption,
        description: p.description || row.description || '',
        featured: false,
      });
    }
    return media;
  }

  /** Remembers where a post was sent or shared. */
  /**
   * G10.6: the post's copy on the business's own site: replaces the record of the same article
   * (sent again = updated), else adds one.
   */
  async upsertSiteShare(
    organizationId: string,
    id: string,
    share: Extract<SitePostShare, { externalId: string }>,
  ) {
    const post = await this.row(organizationId, id);
    const others = post.shared.filter(
      (x) =>
        !(
          x.kind === share.kind &&
          'externalId' in x &&
          x.externalId === share.externalId
        ),
    );
    await this.db
      .update(sitePosts)
      .set({ shared: [...others, share] })
      .where(eq(sitePosts.id, id));
  }

  /** G11.5: "wordpress:123" for every post that has a copy on the business's site. */
  async siteCopyKeys(organizationId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ shared: sitePosts.shared })
      .from(sitePosts)
      .where(eq(sitePosts.organizationId, organizationId));
    const keys = new Set<string>();
    for (const r of rows)
      for (const s of r.shared)
        if ('externalId' in s && s.kind) keys.add(`${s.kind}:${s.externalId}`);
    return keys;
  }

  /**
   * G11.5: an article already live (or scheduled) on the business's own site, brought in as a
   * Leadhood post linked to that copy: live here too, its canonical pointing at the site's copy,
   * and updates going to the same article there.
   */
  async importPost(
    organizationId: string,
    userId: string | null,
    item: {
      platform: WebsitePlatform;
      externalId: string;
      title: string;
      html: string;
      excerpt: string | null;
      slug: string;
      link: string | null;
      editUrl: string | null;
      scheduled: boolean;
      /** A draft there: a draft here too; publishing it here publishes that post. */
      draft?: boolean;
      publishedAt: string | null;
      tags: string[];
      category: string | null;
      coverMaterialId: string | null;
      coverAlt: string | null;
      /** The cover in the site's media library (WordPress), so it is not uploaded again. */
      coverMedia: { id: number; url: string } | null;
      seoDescription: string | null;
    },
  ) {
    const values = await this.cleanInput(
      organizationId,
      {
        title: item.title.slice(0, 200) || 'Untitled',
        excerpt: item.excerpt,
        bodyHtml: item.html,
        tags: item.tags,
        category: item.category,
        coverMaterialId: item.coverMaterialId,
        coverAlt: item.coverAlt,
        seoDescription: item.seoDescription?.slice(0, 300) ?? null,
        // Google's main copy is the site's article (only an https address is accepted).
        ...(item.link?.startsWith('https://') ? { canonical: item.link } : {}),
      },
      null,
    );
    const slug = await this.freeSlug(
      organizationId,
      postSlug(item.slug || values.title || 'post') ||
        postSlug(values.title || 'post'),
    );
    const at = item.publishedAt ? new Date(item.publishedAt) : new Date();
    const now = new Date().toISOString();
    const [post] = await this.db
      .insert(sitePosts)
      .values({
        ...values,
        title: values.title ?? 'Untitled',
        slug,
        organizationId,
        createdBy: userId,
        status: item.draft ? 'draft' : 'published',
        publishedAt: item.draft
          ? null
          : Number.isNaN(at.getTime())
            ? new Date()
            : at,
        shared: [
          {
            kind: item.platform,
            externalId: item.externalId,
            editUrl: item.editUrl,
            at: now,
            published: !item.scheduled && !item.draft,
            link: item.draft ? null : item.link,
            checkedAt: now,
            media:
              item.coverMedia && item.coverMaterialId
                ? { [`cover:${item.coverMaterialId}`]: item.coverMedia }
                : {},
            imported: true,
            importedText: postTextHash(values.bodyHtml ?? ''),
          },
        ],
      })
      .returning();
    await this.recordRevision(post, userId, 'save');
    return post;
  }

  /** G11.5: after an import, the public site picks up the new posts. */
  async afterImport(organizationId: string) {
    await this.refreshSite(organizationId);
  }

  async recordShare(organizationId: string, id: string, share: SitePostShare) {
    await this.db
      .update(sitePosts)
      .set({
        shared: sql`${sitePosts.shared} || ${JSON.stringify([share])}::jsonb`,
      })
      .where(
        and(eq(sitePosts.id, id), eq(sitePosts.organizationId, organizationId)),
      );
  }

  /** G11.2: the words in other posts that should link to this one. */
  private linkPhrases(post: PostRow): string[] {
    const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
    return [
      post.seo.focusKeyphrase ?? '',
      ...(post.seo.relatedKeyphrases ?? []),
      post.title,
    ]
      .map((p) => p.replace(/\s+/g, ' ').trim())
      .filter(
        (p, i, all) =>
          p && words(p) >= 2 && words(p) <= 8 && all.indexOf(p) === i,
      );
  }

  /**
   * G11.2: older live posts that mention this post's keyphrase or title but don't link to it
   * yet, with the sentence where the link would go.
   */
  async inboundSuggestions(organizationId: string, id: string) {
    const target = await this.row(organizationId, id);
    const phrases = this.linkPhrases(target);
    if (!phrases.length) return [];
    const path = `/blog/${target.slug}`;
    const out: {
      postId: string;
      title: string;
      phrase: string;
      sentence: string;
    }[] = [];
    for (const { post } of await this.livePosts(organizationId, 200)) {
      if (post.id === id) continue;
      if (
        post.bodyHtml.includes(`href="${path}"`) ||
        post.bodyHtml.includes(`${path}"`)
      )
        continue;
      const place = linkPlace(post.bodyHtml, phrases);
      if (place) out.push({ postId: post.id, title: post.title, ...place });
      if (out.length >= 8) break;
    }
    return out;
  }

  /** G11.2: adds the link to this post in an older post (kept in its history; the owner approved it). */
  async addInboundLink(
    organizationId: string,
    id: string,
    fromPostId: string,
    userId: string | null,
  ) {
    const target = await this.row(organizationId, id);
    const from = await this.row(organizationId, fromPostId);
    if (from.id === target.id)
      throw new BadRequestException('A post cannot link to itself');
    const path = `/blog/${target.slug}`;
    if (from.bodyHtml.includes(`href="${path}"`))
      return { ok: true, added: false };
    let html: string | null = null;
    for (const phrase of this.linkPhrases(target)) {
      const r = addLinkInHtml(from.bodyHtml, phrase, path);
      if (r.changed) {
        html = r.html;
        break;
      }
    }
    if (!html)
      throw new BadRequestException(
        'That post no longer mentions this one. Add the link by hand.',
      );
    await this.baselineRevision(from);
    const [saved] = await this.db
      .update(sitePosts)
      // The editor reads the text again from the HTML (its saved document is now older).
      .set({ bodyHtml: cleanBody(html), bodyJson: null, updatedAt: new Date() })
      .where(eq(sitePosts.id, from.id))
      .returning();
    await this.recordRevision(saved, userId, 'link');
    if (postState(from) !== 'draft') await this.refreshSite(organizationId);
    return { ok: true, added: true };
  }

  /** G9.3: the owner checked the post and it is still right: it counts as updated now. */
  async touch(organizationId: string, id: string) {
    await this.row(organizationId, id);
    await this.db
      .update(sitePosts)
      .set({ updatedAt: new Date() })
      .where(eq(sitePosts.id, id));
    await this.refreshSite(organizationId);
    return this.get(organizationId, id);
  }

  async unpublish(organizationId: string, id: string) {
    await this.row(organizationId, id);
    await this.db
      .update(sitePosts)
      .set({ status: 'draft', publishedAt: null, updatedAt: new Date() })
      .where(eq(sitePosts.id, id));
    await this.refreshSite(organizationId);
    return this.get(organizationId, id);
  }

  async remove(organizationId: string, id: string) {
    const post = await this.row(organizationId, id);
    await this.db.delete(sitePosts).where(eq(sitePosts.id, id));
    if (postState(post) !== 'draft') await this.refreshSite(organizationId);
    return { ok: true };
  }

  // ---------------------------------------------------------------- public

  private live(organizationId: string) {
    return and(
      eq(sitePosts.organizationId, organizationId),
      eq(sitePosts.status, 'published'),
      lte(sitePosts.publishedAt, new Date()),
    );
  }

  /** G12.3: whether a live post has this address (for counting its visits). */
  async isLiveSlug(organizationId: string, slug: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: sitePosts.id })
      .from(sitePosts)
      .where(and(this.live(organizationId), eq(sitePosts.slug, slug)))
      .limit(1);
    return Boolean(row);
  }

  async hasLive(organizationId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: sitePosts.id })
      .from(sitePosts)
      .where(this.live(organizationId))
      .limit(1);
    return Boolean(row);
  }

  /** For the sitemap: the blog and each live post. */
  /** G11.4: the newest live posts for the blog's RSS/JSON feed. */
  async feed(organizationId: string, limit = 30) {
    const all = await this.livePosts(organizationId, limit);
    return all.map(({ post, cover, away }) => ({
      title: post.title,
      // G11.5: a post whose page sends readers to the website links there.
      path: away || `/blog/${post.slug}`,
      excerpt: post.excerpt || excerptFrom(post.bodyHtml),
      publishedAt: (post.publishedAt ?? post.updatedAt).toISOString(),
      updatedAt: post.updatedAt.toISOString(),
      coverUrl: cover?.url ?? null,
      category: post.category ?? null,
      tags: post.tags,
      author: post.authorName ?? null,
    }));
  }

  async sitemap(organizationId: string) {
    const rows = await this.db
      .select({
        slug: sitePosts.slug,
        updatedAt: sitePosts.updatedAt,
        seo: sitePosts.seo,
        shared: sitePosts.shared,
      })
      .from(sitePosts)
      .where(this.live(organizationId))
      .orderBy(desc(sitePosts.publishedAt));
    if (!rows.length) return [];
    // G11.5: pages that send readers to the website are not listed (they are not pages here).
    const publishing = await this.publishing(organizationId);
    const posts = rows.filter(
      (p) => !websiteRedirect(p.seo.canonical, p.shared ?? [], publishing),
    );
    if (!posts.length)
      return [{ path: '/blog', updatedAt: rows[0].updatedAt.toISOString() }];
    return [
      { path: '/blog', updatedAt: posts[0].updatedAt.toISOString() },
      ...posts.map((p) => ({
        path: `/blog/${p.slug}`,
        updatedAt: p.updatedAt.toISOString(),
      })),
    ];
  }

  private async livePosts(organizationId: string, limit = MAX_LIST) {
    const posts = await this.db
      .select()
      .from(sitePosts)
      .where(this.live(organizationId))
      .orderBy(desc(sitePosts.publishedAt))
      .limit(limit);
    const covers = await this.coverUrls(
      organizationId,
      posts.map((p) => p.coverMaterialId).filter((id): id is string => !!id),
    );
    const publishing = await this.publishing(organizationId);
    return posts.map((p) => {
      const cover = p.coverMaterialId
        ? covers.get(p.coverMaterialId)
        : undefined;
      // The post's own alt text for its cover wins over the photo's name (G10.1).
      return {
        post: p,
        cover: cover && p.coverAlt ? { ...cover, alt: p.coverAlt } : cover,
        // G11.5: live on the business's website, where its page sends readers.
        away: websiteRedirect(p.seo.canonical, p.shared ?? [], publishing),
      };
    });
  }

  /**
   * G11.5: the business's website address the Leadhood page of this post sends readers to
   * (permanent redirect), or null when the page is shown here.
   */
  async postRedirect(organizationId: string, slug: string) {
    const [p] = await this.db
      .select({ seo: sitePosts.seo, shared: sitePosts.shared })
      .from(sitePosts)
      .where(and(this.live(organizationId), eq(sitePosts.slug, slug)));
    if (!p) return null;
    return websiteRedirect(
      p.seo.canonical,
      p.shared ?? [],
      await this.publishing(organizationId),
    );
  }

  private card(
    p: PostRow,
    cover?: { url: string; alt: string },
    /** G11.5: the website copy readers are sent to (cards link straight there). */
    away?: string | null,
  ) {
    return {
      title: p.title,
      path: away || `/blog/${p.slug}`,
      excerpt: p.excerpt || excerptFrom(p.bodyHtml),
      coverUrl: cover?.url ?? null,
      coverAlt: cover?.alt ?? '',
      // A draft being previewed has no date yet: it shows today's.
      publishedAt: (p.publishedAt ?? new Date()).toISOString(),
      readingMinutes: readingMinutes(p.words),
      tags: p.tags.map((t) => ({ label: t, path: `/blog/tag/${tagSlug(t)}` })),
      category: p.category
        ? { label: p.category, path: `/blog/category/${tagSlug(p.category)}` }
        : null,
    };
  }

  /**
   * G10.2: what the post tells Google and social apps: its title template filled in, its own
   * description, share title/description/photo, main address, and noindex/nofollow.
   */
  /** G11.4: the business's publishing settings. */
  async publishing(organizationId: string): Promise<BlogPublishing> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return blogPublishing(org?.settings);
  }

  /** G11.4: the post's public address on the Leadhood site (null when the business has no site). */
  async publicPostUrl(
    organizationId: string,
    slug: string,
  ): Promise<string | null> {
    const [site] = await this.db
      .select({
        subdomain: sites.subdomain,
        customDomain: sites.customDomain,
        domainState: sites.domainState,
      })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (!site) return null;
    const root = (process.env.SITES_ROOT_DOMAIN || '').trim();
    const path = `/blog/${slug}`;
    // G11.6: the own domain is the address once it is live.
    if (site.customDomain && site.domainState?.status === 'live')
      return `https://${site.customDomain}${path}`;
    if (root) return `https://${site.subdomain}.${root}${path}`;
    const app = (process.env.FRONTEND_URL || 'https://ventaiq.ai').replace(
      /\/+$/,
      '',
    );
    return `${app}/site/${site.subdomain}${path}`;
  }

  private async publicSeo(
    organizationId: string,
    post: PostRow,
    siteName: string,
    excerpt: string,
    coverUrl: string | null,
  ): Promise<SiteSeo> {
    const s = post.seo;
    const title = resolveSeoTemplate(s.title || '%title% %sep% %site%', {
      title: post.title,
      site: siteName,
      excerpt,
    }).slice(0, 120);
    const description = (s.description || excerpt).slice(0, 170);
    const og = s.ogImageMaterialId
      ? (await this.coverUrls(organizationId, [s.ogImageMaterialId])).get(
          s.ogImageMaterialId,
        )?.url
      : null;
    const ogImage = og || coverUrl;
    const canonical = ventaiqCanonical(
      s.canonical,
      post.shared ?? [],
      await this.publishing(organizationId),
    );
    return {
      title,
      description,
      ...(ogImage ? { ogImage } : {}),
      ...(s.ogTitle ? { ogTitle: s.ogTitle } : {}),
      ...(s.ogDescription ? { ogDescription: s.ogDescription } : {}),
      // G11.4: when articles live on the business's website, the Leadhood copy points there.
      ...(canonical ? { canonical } : {}),
      ...(s.noindex ? { noindex: true } : {}),
      ...(s.nofollow ? { nofollow: true } : {}),
    };
  }

  /** A blog page as a site page (sections the site renderer knows), or null when there's none. */
  async publicPage(
    organizationId: string,
    route: BlogRoute,
    siteName: string,
  ): Promise<{
    title: string;
    seo: SiteSeo;
    blocks: SiteBlock[];
    updatedAt: string;
  } | null> {
    const all = await this.livePosts(organizationId);
    if (
      route.kind === 'list' ||
      route.kind === 'tag' ||
      route.kind === 'category'
    ) {
      let label: string | null = null;
      const shown =
        route.kind === 'tag'
          ? all.filter(({ post }) => {
              const hit = post.tags.find((t) => tagSlug(t) === route.tag);
              if (hit && !label) label = hit;
              return Boolean(hit);
            })
          : route.kind === 'category'
            ? all.filter(({ post }) => {
                const hit =
                  post.category && tagSlug(post.category) === route.category;
                if (hit && !label) label = post.category;
                return Boolean(hit);
              })
            : all;
      if (!shown.length) return null;
      const heading = label ? `Posts about ${label}` : 'Blog';
      return {
        title: heading,
        seo: {
          title: `${heading} | ${siteName}`.slice(0, 70),
          description: label
            ? `Articles from ${siteName} about ${label}.`
            : `Articles, guides and news from ${siteName}.`,
        },
        blocks: [
          {
            id: 'blog-list',
            type: 'blog_list',
            heading,
            posts: shown.map(({ post, cover, away }) =>
              this.card(post, cover, away),
            ),
          },
        ],
        updatedAt: shown[0].post.updatedAt.toISOString(),
      };
    }

    const found = all.find(({ post }) => post.slug === route.slug);
    if (!found) return null;
    return this.articlePage(
      organizationId,
      found.post,
      found.cover,
      all,
      siteName,
    );
  }

  /** G10.3: the products in a post's product cards, as the CRM has them now. */
  private async productCards(organizationId: string, ids: string[]) {
    const out = new Map<string, ProductCard>();
    if (!ids.length) return out;
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        pricingType: products.pricingType,
        images: products.images,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, ids),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );
    for (const p of rows) {
      const price = Number(p.basePrice);
      const image = firstImage(p.images);
      out.set(p.id.toLowerCase(), {
        name: p.name,
        price:
          price > 0
            ? formatPrice(price, p.currency, p.unit, p.pricingType)
            : null,
        description: (p.description || '').replace(/\s+/g, ' ').trim(),
        imageUrl: image ? this.mediaUrl(image) : null,
      });
    }
    return out;
  }

  /** G10.3: the author box under a post (name, role, bio, photo). */
  private async authorProfile(organizationId: string, authorId: string | null) {
    if (!authorId) return null;
    const [a] = await this.db
      .select({
        name: siteAuthors.name,
        jobTitle: siteAuthors.jobTitle,
        bio: siteAuthors.bio,
        photoUrl: marketingMaterials.url,
      })
      .from(siteAuthors)
      .leftJoin(
        marketingMaterials,
        and(
          eq(marketingMaterials.id, siteAuthors.photoMaterialId),
          eq(marketingMaterials.organizationId, organizationId),
        ),
      )
      .where(
        and(
          eq(siteAuthors.id, authorId),
          eq(siteAuthors.organizationId, organizationId),
        ),
      );
    if (!a) return null;
    return {
      name: a.name,
      jobTitle: a.jobTitle,
      bio: a.bio,
      photoUrl: a.photoUrl ? this.mediaUrl(a.photoUrl) : null,
    };
  }

  /** The article page of a post (also used for its preview, G10.5). */
  private async articlePage(
    organizationId: string,
    post: PostRow,
    cover: { url: string; alt: string } | undefined,
    all: {
      post: PostRow;
      cover?: { url: string; alt: string };
      away?: string | null;
    }[],
    siteName: string,
  ) {
    const [link] = post.linkId
      ? await this.db
          .select({ code: marketingLinks.code })
          .from(marketingLinks)
          .where(eq(marketingLinks.id, post.linkId))
      : [];
    const tagKeys = new Set(post.tags.map(tagSlug));
    const others = all.filter(({ post: p }) => p.id !== post.id);
    const related = [
      ...others.filter(({ post: p }) =>
        p.tags.some((t) => tagKeys.has(tagSlug(t))),
      ),
      ...others,
    ]
      .filter(
        (x, i, arr) => arr.findIndex((y) => y.post.id === x.post.id) === i,
      )
      .slice(0, 3)
      .map(({ post: p, cover: c, away }) => this.card(p, c, away));
    const excerpt = post.excerpt || excerptFrom(post.bodyHtml);
    // G10.3: section anchors (and a table of contents), the FAQ for Google, live product cards.
    const anchored = headingAnchors(numberSources(post.bodyHtml));
    const html = fillProductCards(
      anchored.html,
      await this.productCards(organizationId, productIds(anchored.html)),
    );
    const author = await this.authorProfile(organizationId, post.authorId);
    return {
      title: post.title,
      seo: await this.publicSeo(
        organizationId,
        post,
        siteName,
        excerpt,
        cover?.url ?? null,
      ),
      blocks: [
        {
          id: 'blog-article',
          type: 'article',
          ...this.card(post, cover),
          html,
          toc: post.showToc && anchored.toc.length >= 2 ? anchored.toc : [],
          faqs: postFaqs(post.bodyHtml),
          author,
          schemaType: post.seo.schemaType ?? 'BlogPosting',
          updatedAt: post.updatedAt.toISOString(),
          authorName: author?.name || post.authorName || siteName,
          whatsappUrl: link ? this.links.linkUrl(link.code) : null,
          related,
        },
      ],
      updatedAt: post.updatedAt.toISOString(),
    };
  }

  /**
   * G10.5: a post as it will look on the site — the saved post with the editor's unsaved changes
   * on top (cleaned like a save, nothing is saved). Its address stays the saved one.
   */
  async previewArticle(
    organizationId: string,
    id: string,
    input: PostInput,
    siteName: string,
  ) {
    const row = await this.row(organizationId, id);
    const { slug: _slug, ...rest } = input;
    void _slug;
    const changes = await this.cleanInput(organizationId, rest, row);
    const post = { ...row, ...changes, updatedAt: new Date() };
    const covers = await this.coverUrls(
      organizationId,
      post.coverMaterialId ? [post.coverMaterialId] : [],
    );
    const found = post.coverMaterialId
      ? covers.get(post.coverMaterialId)
      : undefined;
    const cover =
      found && post.coverAlt ? { ...found, alt: post.coverAlt } : found;
    const all = (await this.livePosts(organizationId)).filter(
      (x) => x.post.id !== id,
    );
    return {
      path: `/blog/${row.slug}`,
      page: await this.articlePage(organizationId, post, cover, all, siteName),
    };
  }

  /** G10.5: a link anyone can open for 7 days, to see the post before it is published. */
  async sharePreview(organizationId: string, id: string) {
    await this.row(organizationId, id);
    const key = randomBytes(18).toString('base64url');
    const until = new Date(Date.now() + PREVIEW_DAYS * 86_400_000);
    await this.db
      .update(sitePosts)
      .set({ previewKey: key, previewUntil: until })
      .where(eq(sitePosts.id, id));
    return { token: `${id}.${key}`, expiresAt: until.toISOString() };
  }

  async stopSharingPreview(organizationId: string, id: string) {
    await this.row(organizationId, id);
    await this.db
      .update(sitePosts)
      .set({ previewKey: null, previewUntil: null })
      .where(eq(sitePosts.id, id));
    return { ok: true };
  }

  /** The post a shared preview link points at, while it is valid. */
  async resolvePreviewToken(token: string) {
    const [id, key] = String(token ?? '').split('.');
    if (!id || !key || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    const [row] = await this.db
      .select({
        organizationId: sitePosts.organizationId,
        previewKey: sitePosts.previewKey,
        previewUntil: sitePosts.previewUntil,
      })
      .from(sitePosts)
      .where(eq(sitePosts.id, id));
    if (!row?.previewKey || !row.previewUntil || row.previewUntil < new Date())
      return null;
    const a = Buffer.from(row.previewKey);
    const b = Buffer.from(key);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    return { organizationId: row.organizationId, id };
  }
}
