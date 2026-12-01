import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { WebsitePlatform } from '../../core/database/schema/marketing_growth.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { MarketingMaterialsService } from '../marketing-materials/marketing-materials.service.js';
import { SiteBlogService } from '../sites/site-blog.service.js';
import { extractPage } from './page-extract.util.js';
import { safeFetch, safeFetchImage } from './safe-fetch.util.js';
import { WebsiteApplyService } from './website-apply.service.js';
import type { SiteArticle } from './website-platforms.js';

/** Most articles brought in at once (newest first). */
export const IMPORT_MAX = 300;
const STATE_TTL = 7 * 24 * 3600;
const LOCK_TTL = 30 * 60;

export interface BlogImportState {
  state: 'running' | 'done' | 'failed';
  platform: WebsitePlatform | null;
  startedAt: string;
  finishedAt: string | null;
  /** Articles found on the site. */
  found: number;
  imported: number;
  /** Already in Leadhood (written here and sent, or brought in before). */
  skipped: number;
  failed: number;
  /** Covers that could not be copied (the post is still imported). */
  coversMissing: number;
  error: string | null;
  /** A few of the imported titles, to show. */
  titles: string[];
}

const stateKey = (org: string) => `blog-import:state:${org}`;
const lockKey = (org: string) => `blog-import:lock:${org}`;

/**
 * G11.5: brings the articles already on the business's website (WordPress, Shopify, Ghost,
 * Webflow, Blogger) into Leadhood — drafts too, as drafts —
 * so link suggestions, the blog check and "update everywhere" cover the whole blog. Each one
 * becomes a live Leadhood post linked to its copy on the site (its canonical points there); the
 * featured image becomes the cover. Runs in the background; progress is kept for a week.
 */
@Injectable()
export class BlogImportService {
  private readonly logger = new Logger(BlogImportService.name);

  constructor(
    private readonly redis: RedisService,
    private readonly blog: SiteBlogService,
    private readonly apply: WebsiteApplyService,
    private readonly materials: MarketingMaterialsService,
  ) {}

  async status(organizationId: string): Promise<BlogImportState | null> {
    const raw = await this.redis.get(stateKey(organizationId));
    return raw ? (JSON.parse(raw) as BlogImportState) : null;
  }

  private async save(organizationId: string, state: BlogImportState) {
    await this.redis.set(
      stateKey(organizationId),
      JSON.stringify(state),
      STATE_TTL,
    );
  }

  /** Starts bringing the posts in (returns at once); one run per business at a time. */
  async start(organizationId: string, userId: string | null) {
    const conn = await this.apply.connection(organizationId);
    if (!conn || conn.status !== 'connected')
      throw new BadRequestException('Connect your website first.');
    const claimed = await this.redis.setIfNotExists(
      lockKey(organizationId),
      new Date().toISOString(),
      LOCK_TTL,
    );
    if (!claimed) return (await this.status(organizationId))!;
    const state: BlogImportState = {
      state: 'running',
      platform: conn.platform,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      found: 0,
      imported: 0,
      skipped: 0,
      failed: 0,
      coversMissing: 0,
      error: null,
      titles: [],
    };
    await this.save(organizationId, state);
    void this.run(organizationId, userId, state, conn.seoPlugin);
    return state;
  }

  /** The whole run; exported for tests (they await it). */
  async run(
    organizationId: string,
    userId: string | null,
    state: BlogImportState,
    seoPlugin: string | null,
  ) {
    try {
      const { platform, articles } = await this.apply.listArticles(
        organizationId,
        IMPORT_MAX,
      );
      state.found = articles.length;
      await this.save(organizationId, state);
      const have = await this.blog.siteCopyKeys(organizationId);
      const todo = articles.filter((a) => {
        const known = have.has(`${platform}:${a.externalId}`);
        if (known) state.skipped += 1;
        return !known;
      });
      // Oldest first, so the newest posts end up newest here too.
      todo.reverse();
      const queue = [...todo];
      const worker = async () => {
        for (let a = queue.shift(); a; a = queue.shift()) {
          try {
            await this.importOne(organizationId, userId, platform, a, state, {
              readDescription:
                platform === 'wordpress' && seoPlugin === 'rankmath',
            });
            state.imported += 1;
            if (state.titles.length < 5) state.titles.push(a.title);
          } catch (err) {
            state.failed += 1;
            this.logger.warn(
              `Blog import of ${a.link ?? a.externalId} failed: ${(err as Error).message}`,
            );
          }
          if ((state.imported + state.failed) % 5 === 0)
            await this.save(organizationId, state);
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      if (state.imported) await this.blog.afterImport(organizationId);
      state.state = 'done';
    } catch (err) {
      state.state = 'failed';
      state.error = (err as Error).message;
    } finally {
      state.finishedAt = new Date().toISOString();
      await this.save(organizationId, state).catch(() => undefined);
      await this.redis.del(lockKey(organizationId)).catch(() => 0);
    }
    return state;
  }

  private async importOne(
    organizationId: string,
    userId: string | null,
    platform: WebsitePlatform,
    a: SiteArticle,
    state: BlogImportState,
    opts: { readDescription: boolean },
  ) {
    let coverMaterialId: string | null = null;
    if (a.cover) {
      coverMaterialId = await this.copyCover(organizationId, userId, a);
      if (!coverMaterialId) state.coversMissing += 1;
    }
    let seoDescription = a.seoDescription;
    // Rank Math keeps no readable copy over the API: read the description the page shows.
    if (!seoDescription && opts.readDescription && a.link && !a.scheduled) {
      try {
        const page = await safeFetch(a.link);
        if (page.body)
          seoDescription =
            extractPage(page.body, page.finalUrl, page.status).description ||
            null;
      } catch {
        // the post still comes in without it
      }
    }
    await this.blog.importPost(organizationId, userId, {
      platform,
      externalId: a.externalId,
      title: a.title,
      html: a.html,
      excerpt: a.excerpt,
      slug: a.slug,
      link: a.link,
      editUrl: a.editUrl,
      scheduled: a.scheduled,
      draft: Boolean(a.draft),
      publishedAt: a.publishedAt,
      tags: a.tags,
      category: a.category,
      coverMaterialId,
      coverAlt: a.cover?.alt || null,
      // The site's own copy of the cover, so an update does not upload it again
      // (WordPress media id; Ghost keeps it by its address).
      coverMedia:
        coverMaterialId && a.cover && (a.cover.mediaId || platform === 'ghost')
          ? { id: a.cover.mediaId ?? 0, url: a.cover.url }
          : null,
      seoDescription,
    });
  }

  /** The featured image into the library (inactive: the sales AI won't send it). */
  private async copyCover(
    organizationId: string,
    userId: string | null,
    a: SiteArticle,
  ): Promise<string | null> {
    try {
      const got = await safeFetchImage(a.cover!.url);
      if (!got) return null;
      const file =
        decodeURIComponent(
          new URL(a.cover!.url).pathname.split('/').pop() || '',
        ) || 'cover.jpg';
      const material = await this.materials.create(organizationId, userId, {
        name: (a.cover!.alt || a.title).slice(0, 200),
        description:
          `Cover of "${a.title}" from ${a.link ?? 'the website'}`.slice(0, 500),
        tags: ['blog-import'],
        isActive: false,
        fileName: file,
        mimeType: got.mimeType,
        fileData: got.bytes.toString('base64'),
      });
      return material.id;
    } catch (err) {
      this.logger.warn(
        `Cover not copied (${a.cover?.url}): ${(err as Error).message}`,
      );
      return null;
    }
  }
}
