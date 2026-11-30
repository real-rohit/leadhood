import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { and, eq, isNotNull, lte, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { safeFetch } from '../website-check/safe-fetch.util.js';
import { sitePosts, sites } from '../../core/database/schema/sites.js';
import { mergeSuggestions, type PageQueryRow } from './site-blog-seo.util.js';
import {
  decayingPosts,
  linkGraph,
  outsideLinks,
  sameKeyphrase,
  weekStarts,
  weeklySeries,
  type HealthPost,
  type WeekRow,
} from './site-blog-health.util.js';

const WEEKS = 12;
/** G11.2: outside links are checked once a week, at most this many per business. */
const LINK_CHECK_DAYS = 7;
const MAX_LINKS_CHECKED = 150;
const brokenKey = (organizationId: string) =>
  `blog:broken-links:v1:${organizationId}`;

export interface BrokenLink {
  postId: string;
  title: string;
  url: string;
  /** HTTP status, or null when the site could not be reached at all. */
  status: number | null;
}
export interface BrokenLinks {
  checkedAt: string | null;
  links: BrokenLink[];
}

/**
 * G10.7: measure each post (Google clicks and keyphrase position by week, enquiries, sales,
 * links) and list the older posts that need work.
 */
@Injectable()
export class SiteBlogHealthService {
  private readonly logger = new Logger(SiteBlogHealthService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** The hosts the business's own site answers on (links there are internal). */
  private async ownHosts(organizationId: string) {
    const [site] = await this.db
      .select({ subdomain: sites.subdomain, customDomain: sites.customDomain })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const root = (process.env.SITES_ROOT_DOMAIN || '').toLowerCase();
    return [
      site && root ? `${site.subdomain}.${root}` : '',
      site?.customDomain?.toLowerCase() ?? '',
      site?.customDomain ? `www.${site.customDomain.toLowerCase()}` : '',
    ].filter(Boolean);
  }

  private async livePosts(organizationId: string): Promise<HealthPost[]> {
    const rows = await this.db
      .select({
        id: sitePosts.id,
        slug: sitePosts.slug,
        title: sitePosts.title,
        bodyHtml: sitePosts.bodyHtml,
        seo: sitePosts.seo,
      })
      .from(sitePosts)
      .where(
        and(
          eq(sitePosts.organizationId, organizationId),
          eq(sitePosts.status, 'published'),
          isNotNull(sitePosts.publishedAt),
          lte(sitePosts.publishedAt, new Date()),
        ),
      );
    return rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      title: r.title,
      bodyHtml: r.bodyHtml,
      focusKeyphrase: r.seo.focusKeyphrase ?? null,
    }));
  }

  /** Clicks per blog path: the last 28 days with data, and the 28 days before. */
  private async clicksByPath(organizationId: string) {
    const rows = (await this.db.execute(sql`
      WITH last AS (
        SELECT max(date) AS d FROM search_console_stats
        WHERE organization_id = ${organizationId} AND kind = 'pq'
      )
      SELECT split_part(key, E'\t', 2) AS page,
        sum(clicks) FILTER (WHERE date > last.d - 28)::int AS now,
        sum(clicks) FILTER (WHERE date <= last.d - 28)::int AS before
      FROM search_console_stats, last
      WHERE organization_id = ${organizationId} AND kind = 'pq'
        AND date > last.d - 56 AND key LIKE '%/blog/%'
      GROUP BY 1
    `)) as unknown as {
      page: string;
      now: number | null;
      before: number | null;
    }[];
    const out = new Map<string, { now: number; before: number }>();
    for (const r of rows) {
      let path: string;
      try {
        path = new URL(r.page).pathname.replace(/\/+$/, '');
      } catch {
        continue;
      }
      const c = out.get(path) ?? { now: 0, before: 0 };
      c.now += Number(r.now ?? 0);
      c.before += Number(r.before ?? 0);
      out.set(path, c);
    }
    return out;
  }

  private async searchRows(organizationId: string): Promise<PageQueryRow[]> {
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
   * The blog's older posts that need work: losing clicks, competing for one search (same
   * keyphrase, or both shown by Google for it), and not linked from any other post; with the
   * links in and out of every live post.
   */
  async health(organizationId: string) {
    const [posts, hosts, clicks, rows] = await Promise.all([
      this.livePosts(organizationId),
      this.ownHosts(organizationId),
      this.clicksByPath(organizationId),
      this.searchRows(organizationId),
    ]);
    const title = new Map(posts.map((p) => [p.id, p.title]));
    const byPath = new Map(posts.map((p) => [`/blog/${p.slug}`, p.id]));
    const byId = new Map<string, { now: number; before: number }>();
    for (const [path, c] of clicks) {
      const id = byPath.get(path);
      if (id) byId.set(id, c);
    }
    const links = linkGraph(posts, hosts);
    const competing = [
      ...sameKeyphrase(posts).map((g) => ({
        query: g.query,
        source: 'keyphrase' as const,
        posts: g.ids.map((id) => ({ id, title: title.get(id)! })),
      })),
      ...mergeSuggestions(rows).flatMap((m) => {
        const list = m.posts.flatMap((p) => {
          const id = byPath.get(p.path);
          return id ? [{ id, title: title.get(id)! }] : [];
        });
        return list.length >= 2
          ? [{ query: m.query, source: 'google' as const, posts: list }]
          : [];
      }),
    ];
    return {
      broken: await this.brokenLinks(organizationId),
      hasSearchData: rows.length > 0 || clicks.size > 0,
      decay: decayingPosts(posts, byId),
      competing,
      // A single post can't be linked from another one yet.
      orphans:
        posts.length >= 2
          ? posts
              .filter((p) => !links[p.id].in.length)
              .map((p) => ({ id: p.id, title: p.title }))
          : [],
      links: Object.fromEntries(
        Object.entries(links).map(([id, l]) => [
          id,
          {
            in: l.in.length,
            outInternal: l.outInternal,
            outExternal: l.outExternal,
          },
        ]),
      ),
    };
  }

  /**
   * G11.2: the last check of the posts' outside links. A check older than a week starts a new one
   * in the background (at most one at a time); this call never waits for it.
   */
  async brokenLinks(organizationId: string): Promise<BrokenLinks> {
    const raw = await this.redis
      .get(brokenKey(organizationId))
      .catch(() => null);
    let last: BrokenLinks | null = null;
    try {
      last = raw ? (JSON.parse(raw) as BrokenLinks) : null;
    } catch {
      last = null;
    }
    const age = last?.checkedAt
      ? Date.now() - Date.parse(last.checkedAt)
      : Infinity;
    if (age > LINK_CHECK_DAYS * 86_400_000) {
      const free = await this.redis
        .setIfNotExists(`${brokenKey(organizationId)}:lock`, '1', 3600)
        .catch(() => false);
      if (free)
        void this.checkLinks(organizationId).catch((err: Error) =>
          this.logger.warn(
            `Link check failed for ${organizationId}: ${err.message}`,
          ),
        );
    }
    return last ?? { checkedAt: null, links: [] };
  }

  /** Checks every outside link of the live posts once; dead ones (404/410 or no such site) are kept. */
  async checkLinks(organizationId: string): Promise<BrokenLinks> {
    const [posts, hosts] = await Promise.all([
      this.livePosts(organizationId),
      this.ownHosts(organizationId),
    ]);
    const uses = posts
      .flatMap((p) =>
        outsideLinks(p.bodyHtml, hosts).map((url) => ({
          postId: p.id,
          title: p.title,
          url,
        })),
      )
      .slice(0, MAX_LINKS_CHECKED);
    const status = new Map<string, number | null | 'ok'>();
    const urls = [...new Set(uses.map((u) => u.url))];
    const worker = async () => {
      for (let url = urls.shift(); url; url = urls.shift()) {
        try {
          const res = await safeFetch(url, 8000);
          // 403/429/5xx often mean "no robots" or a short outage, not a dead page.
          status.set(
            url,
            res.status === 404 || res.status === 410 ? res.status : 'ok',
          );
        } catch (err) {
          const msg = (err as Error).message ?? '';
          status.set(
            url,
            /ENOTFOUND|EAI_AGAIN|getaddrinfo|ECONNREFUSED/i.test(msg)
              ? null
              : 'ok',
          );
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    const result: BrokenLinks = {
      checkedAt: new Date().toISOString(),
      links: uses.flatMap((u) => {
        const s = status.get(u.url);
        return s === 'ok' || s === undefined ? [] : [{ ...u, status: s }];
      }),
    };
    await this.redis.set(
      brokenKey(organizationId),
      JSON.stringify(result),
      8 * 86_400,
    );
    return result;
  }

  /** One post: Google by week (clicks, position, keyphrase position), results, and links. */
  async performance(organizationId: string, postId: string) {
    const [post] = await this.db
      .select()
      .from(sitePosts)
      .where(
        and(
          eq(sitePosts.id, postId),
          eq(sitePosts.organizationId, organizationId),
        ),
      );
    if (!post) throw new NotFoundException('Post not found');
    const slug = post.slug;
    const [[last], weekRows, [results], posts, hosts] = await Promise.all([
      this.db.execute(sql`
        SELECT max(date)::text AS d FROM search_console_stats
        WHERE organization_id = ${organizationId} AND kind = 'pq'`) as unknown as Promise<
        { d: string | null }[]
      >,
      this.db.execute(sql`
        SELECT date_trunc('week', date)::date::text AS week, split_part(key, E'\t', 1) AS query,
          sum(clicks)::int AS clicks, sum(impressions)::int AS impressions,
          sum(position * impressions)::float AS weighted
        FROM search_console_stats
        WHERE organization_id = ${organizationId} AND kind = 'pq'
          AND date > (SELECT max(date) FROM search_console_stats
                      WHERE organization_id = ${organizationId} AND kind = 'pq') - ${WEEKS * 7}::int
          AND (split_part(key, E'\t', 2) LIKE ${`%/blog/${slug}`}
               OR split_part(key, E'\t', 2) LIKE ${`%/blog/${slug}/`})
        GROUP BY 1, 2`) as unknown as Promise<WeekRow[]>,
      this.db.execute(sql`
        SELECT
          coalesce((SELECT sum(s.count) FROM site_daily_stats s
                    WHERE s.organization_id = ${organizationId} AND s.kind = 'view'
                      AND s.path = ${`/blog/${slug}`}), 0)::int AS views,
          coalesce((SELECT clicks FROM marketing_links WHERE id = ${post.linkId}), 0)::int AS whatsapp,
          (SELECT count(*) FROM marketing_attributions a WHERE a.link_id = ${post.linkId})::int AS enquiries,
          (SELECT count(DISTINCT ld.id) FROM marketing_attributions a
             JOIN leads ld ON ld.id = a.lead_id AND ld.deleted_at IS NULL
             LEFT JOIN lead_stages st ON st.id = ld.stage_id
             LEFT JOIN customer_purchases cp ON cp.lead_id = ld.id
           WHERE a.link_id = ${post.linkId} AND (st.kind = 'won' OR cp.id IS NOT NULL))::int AS sales
      `) as unknown as Promise<
        { views: number; whatsapp: number; enquiries: number; sales: number }[]
      >,
      this.livePosts(organizationId),
      this.ownHosts(organizationId),
    ]);
    const keyphrase = post.seo.focusKeyphrase ?? null;
    const weeks = last?.d
      ? weeklySeries(
          weekRows.map((r) => ({
            ...r,
            clicks: Number(r.clicks),
            impressions: Number(r.impressions),
            weighted: Number(r.weighted),
          })),
          weekStarts(last.d, WEEKS),
          keyphrase,
        )
      : [];
    const all = posts.some((p) => p.id === post.id)
      ? posts
      : [
          ...posts,
          {
            id: post.id,
            slug: post.slug,
            title: post.title,
            bodyHtml: post.bodyHtml,
            focusKeyphrase: keyphrase,
          },
        ];
    const links = linkGraph(all, hosts)[post.id];
    const title = new Map(all.map((p) => [p.id, p.title]));
    const half = (from: number, to: number) =>
      weeks.slice(from, to).reduce((n, w) => n + w.clicks, 0);
    return {
      keyphrase,
      weeks,
      clicksLast4: half(WEEKS - 4, WEEKS),
      clicksPrev4: half(WEEKS - 8, WEEKS - 4),
      views: Number(results?.views ?? 0),
      whatsappClicks: Number(results?.whatsapp ?? 0),
      enquiries: Number(results?.enquiries ?? 0),
      sales: Number(results?.sales ?? 0),
      links: {
        in: links.in.map((id) => ({ id, title: title.get(id)! })),
        outInternal: links.outInternal,
        outExternal: links.outExternal,
      },
      sameKeyphrase: keyphrase
        ? sameKeyphrase(all)
            .filter((g) => g.ids.includes(post.id))
            .flatMap((g) => g.ids.filter((id) => id !== post.id))
            .map((id) => ({ id, title: title.get(id)! }))
        : [],
    };
  }
}
