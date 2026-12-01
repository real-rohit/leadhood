import { BadRequestException, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { products } from '../../core/database/schema/products.js';
import { sitePosts } from '../../core/database/schema/sites.js';
import {
  SocialPostsService,
  type SocialActor,
} from '../social/social-posts.service.js';
import { SiteBlogService } from './site-blog.service.js';
import { SiteBlogAiService } from './site-blog-ai.service.js';
import { searchConsoleConnections } from '../../core/database/schema/marketing_growth.js';
import {
  mergeSuggestions,
  searchesByPost,
  writeSuggestions,
  type PageQueryRow,
  type PostSearch,
} from './site-blog-seo.util.js';
import { postState, textOf } from './site-blog.util.js';
import {
  calendarWeeks,
  refreshReasons,
  shareCaption,
  type RefreshReason,
} from './site-blog-plan.util.js';

/** Posts a week the calendar aims for, unless the owner picks another number. */
export const DEFAULT_POSTS_PER_WEEK = 1;
const MAX_POSTS_PER_WEEK = 3;

type OrgSettings = { blog?: { postsPerWeek?: number } } & Record<
  string,
  unknown
>;

/**
 * G9.3: the blog's calendar (a weekly target, planned drafts, empty weeks), sharing a post as a
 * social post, and which published posts need a refresh.
 */
@Injectable()
export class SiteBlogPlanService {
  constructor(
    private readonly database: DatabaseService,
    private readonly blog: SiteBlogService,
    private readonly social: SocialPostsService,
    private readonly blogAi: SiteBlogAiService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async settings(organizationId: string): Promise<OrgSettings> {
    const [org] = await this.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    return (org?.settings ?? {}) as OrgSettings;
  }

  async target(organizationId: string): Promise<number> {
    const n = (await this.settings(organizationId)).blog?.postsPerWeek;
    return typeof n === 'number' ? n : DEFAULT_POSTS_PER_WEEK;
  }

  async setTarget(organizationId: string, postsPerWeek: number) {
    if (
      !Number.isInteger(postsPerWeek) ||
      postsPerWeek < 0 ||
      postsPerWeek > MAX_POSTS_PER_WEEK
    ) {
      throw new BadRequestException(
        `Pick 0 to ${MAX_POSTS_PER_WEEK} posts a week`,
      );
    }
    // Merge in SQL, so a concurrent change to other settings isn't lost.
    await this.db
      .update(organizations)
      .set({
        settings: sql`jsonb_set(coalesce(${organizations.settings}, '{}'::jsonb), '{blog}', coalesce(${organizations.settings}->'blog', '{}'::jsonb) || ${JSON.stringify({ postsPerWeek })}::jsonb)`,
      })
      .where(eq(organizations.id, organizationId));
    return { postsPerWeek };
  }

  /** Google clicks per post path: the last 28 days with data, and the 28 before. */
  private async clicksByPath(organizationId: string) {
    const rows = (await this.db.execute(sql`
      WITH last AS (
        SELECT max(date) AS d FROM search_console_stats
        WHERE organization_id = ${organizationId} AND kind = 'page'
      )
      SELECT key,
        coalesce(sum(clicks) FILTER (WHERE date > last.d - 28), 0)::int AS now,
        coalesce(sum(clicks) FILTER (WHERE date <= last.d - 28 AND date > last.d - 56), 0)::int AS before
      FROM search_console_stats, last
      WHERE organization_id = ${organizationId} AND kind = 'page'
        AND key LIKE '%/blog/%' AND date > last.d - 56
      GROUP BY key
    `)) as unknown as { key: string; now: number; before: number }[];
    const out = new Map<string, { now: number; before: number }>();
    for (const r of rows) {
      let path: string;
      try {
        path = new URL(r.key).pathname.replace(/\/+$/, '');
      } catch {
        continue;
      }
      const m = path.match(/\/blog\/[^/]+$/);
      if (!m) continue;
      const prev = out.get(m[0]) ?? { now: 0, before: 0 };
      out.set(m[0], { now: prev.now + r.now, before: prev.before + r.before });
    }
    return out;
  }

  /** Published posts that may need a refresh, by post id. */
  async refreshNeeded(
    organizationId: string,
    now = new Date(),
  ): Promise<Record<string, RefreshReason[]>> {
    const posts = (
      await this.db
        .select()
        .from(sitePosts)
        .where(
          and(
            eq(sitePosts.organizationId, organizationId),
            eq(sitePosts.status, 'published'),
          ),
        )
        .orderBy(desc(sitePosts.publishedAt))
        .limit(100)
    ).filter((p) => postState(p, now) === 'published');
    if (!posts.length) return {};
    const oldest = new Date(
      Math.min(...posts.map((p) => p.updatedAt.getTime())),
    );
    const [clicks, changed] = await Promise.all([
      this.clicksByPath(organizationId),
      this.db
        .select({ name: products.name, updatedAt: products.updatedAt })
        .from(products)
        .where(
          and(
            eq(products.organizationId, organizationId),
            isNull(products.deletedAt),
            gt(products.updatedAt, oldest),
          ),
        )
        .orderBy(desc(products.updatedAt))
        .limit(500),
    ]);
    const out: Record<string, RefreshReason[]> = {};
    for (const p of posts) {
      const reasons = refreshReasons(
        {
          updatedAt: p.updatedAt,
          publishedAt: p.publishedAt,
          text: `${p.title} ${textOf(p.bodyHtml)}`,
        },
        { clicks: clicks.get(`/blog/${p.slug}`), products: changed, now },
      );
      if (reasons.length) out[p.id] = reasons;
    }
    return out;
  }

  /** Search + page rows for blog posts over the last 28 days with data. */
  private async blogSearchRows(
    organizationId: string,
  ): Promise<PageQueryRow[]> {
    const rows = (await this.db.execute(sql`
      WITH last AS (
        SELECT max(date) AS d FROM search_console_stats
        WHERE organization_id = ${organizationId} AND kind = 'pq'
      )
      SELECT split_part(key, E'\t', 1) AS query, split_part(key, E'\t', 2) AS page,
        sum(clicks)::int AS clicks, sum(impressions)::int AS impressions,
        sum(position * impressions)::float AS weighted
      FROM search_console_stats, last
      WHERE organization_id = ${organizationId} AND kind = 'pq'
        AND date > last.d - 28 AND key LIKE '%/blog/%'
      GROUP BY 1, 2
    `)) as unknown as PageQueryRow[];
    return rows.map((r) => ({
      ...r,
      clicks: Number(r.clicks),
      impressions: Number(r.impressions),
      weighted: Number(r.weighted),
    }));
  }

  /**
   * G9.6: Google numbers per post (searches, clicks, position) and what to do next: write about
   * a search no post answers, or merge two posts that compete for one search. From the business's
   * own Search Console, else Leadhood's (for its Leadhood address).
   */
  async search(organizationId: string) {
    const [[own], rows, near, posts] = await Promise.all([
      this.db
        .select({ status: searchConsoleConnections.status })
        .from(searchConsoleConnections)
        .where(eq(searchConsoleConnections.organizationId, organizationId)),
      this.blogSearchRows(organizationId),
      this.blogAi.nearPageOne(organizationId),
      this.db
        .select({
          id: sitePosts.id,
          slug: sitePosts.slug,
          title: sitePosts.title,
          tags: sitePosts.tags,
        })
        .from(sitePosts)
        .where(eq(sitePosts.organizationId, organizationId)),
    ]);
    const hasData = rows.length > 0 || near.length > 0;
    const source =
      own?.status === 'connected' ? 'own' : hasData ? 'platform' : null;
    const byPath = new Map(posts.map((p) => [`/blog/${p.slug}`, p]));
    const perPath = searchesByPost(rows);
    const byPost: Record<string, PostSearch> = {};
    for (const [path, stats] of perPath) {
      const post = byPath.get(path);
      if (post) byPost[post.id] = stats;
    }
    const merge = mergeSuggestions(rows).flatMap((m) => {
      const list = m.posts.flatMap((p) => {
        const post = byPath.get(p.path);
        return post ? [{ id: post.id, title: post.title, ...p }] : [];
      });
      return list.length >= 2 ? [{ query: m.query, posts: list }] : [];
    });
    return {
      source,
      byPost,
      merge,
      write: writeSuggestions(near, posts),
    };
  }

  /** The calendar, the weekly target and the refresh hints, for the blog screen. */
  async overview(organizationId: string, now = new Date()) {
    const [target, posts, refresh, search] = await Promise.all([
      this.target(organizationId),
      this.db
        .select({
          id: sitePosts.id,
          title: sitePosts.title,
          status: sitePosts.status,
          publishedAt: sitePosts.publishedAt,
          plannedFor: sitePosts.plannedFor,
        })
        .from(sitePosts)
        .where(eq(sitePosts.organizationId, organizationId))
        .limit(500),
      this.refreshNeeded(organizationId, now),
      this.search(organizationId),
    ]);
    const { weeks, unplanned } = calendarWeeks(
      posts.map((p) => ({
        id: p.id,
        title: p.title,
        state: postState(p, now),
        publishedAt: p.publishedAt,
        plannedFor: p.plannedFor,
      })),
      now,
      target,
    );
    return { postsPerWeek: target, weeks, unplanned, refresh, search };
  }

  /**
   * Makes a social post draft from a published blog post (title, summary, link, cover photo)
   * for the owner to finish in the composer. The tracked WhatsApp line is added there as usual.
   */
  async share(
    organizationId: string,
    actor: SocialActor,
    id: string,
    url: string,
  ) {
    const post = await this.blog.get(organizationId, id);
    if (post.state !== 'published') {
      throw new BadRequestException('Publish the post first, then share it');
    }
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new BadRequestException('Not a valid address');
    }
    // On the site's own host the post is /blog/x; in path mode it is /site/{sub}/blog/x.
    const path = parsed.pathname.replace(/\/+$/, '');
    const own =
      path === post.path || new RegExp(`^/site/[^/]+${post.path}$`).test(path);
    if (!/^https?:$/.test(parsed.protocol) || !own) {
      throw new BadRequestException("That isn't this post's address");
    }
    const social = await this.social.create(organizationId, actor, {
      caption: shareCaption({
        title: post.title,
        excerpt: post.excerpt,
        url: parsed.toString(),
      }),
      media: post.coverMaterialId
        ? [{ marketingMaterialId: post.coverMaterialId }]
        : [],
    });
    await this.db
      .update(sitePosts)
      .set({
        shared: sql`${sitePosts.shared} || ${JSON.stringify([{ socialPostId: social.id, at: new Date().toISOString() }])}::jsonb`,
      })
      .where(
        and(eq(sitePosts.id, id), eq(sitePosts.organizationId, organizationId)),
      );
    return { socialPostId: social.id };
  }

  markFresh(organizationId: string, id: string) {
    return this.blog.touch(organizationId, id);
  }
}
