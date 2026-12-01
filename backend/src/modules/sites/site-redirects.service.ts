import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, desc, eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import {
  siteNotFound,
  sitePages,
  siteRedirects,
  sites,
} from '../../core/database/schema/sites.js';
import { SiteBlogService } from './site-blog.service.js';
import {
  MAX_NOT_FOUND,
  finalTarget,
  isJunkPath,
  normalizePath,
  suggestTarget,
} from './site-redirects.util.js';

/** Not-found writes per site per hour (a crawler hammering random addresses stays cheap). */
const NOT_FOUND_WRITES_PER_HOUR = 200;
const COUNT_WINDOW_SECONDS = 5;

/**
 * G9.4: redirects for a Leadhood site. A site import (G7.6) fills them from the old site's
 * addresses; the owner adds more, helped by a log of addresses visitors asked for that don't
 * exist. Redirects are only followed when no page matches, so they never hide a live page.
 */
@Injectable()
export class SiteRedirectsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly blog: SiteBlogService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private async siteOf(organizationId: string) {
    const [site] = await this.db
      .select({ id: sites.id })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    if (!site) throw new NotFoundException('Make your website first');
    return site;
  }

  /** Published, visible pages and live blog posts: where a redirect can usefully point. */
  private async livePaths(organizationId: string, siteId: string) {
    const pages = await this.db
      .select({ slug: sitePages.slug })
      .from(sitePages)
      .where(
        and(
          eq(sitePages.siteId, siteId),
          eq(sitePages.hidden, false),
          sql`${sitePages.publishedAt} IS NOT NULL`,
        ),
      );
    const posts = await this.blog.sitemap(organizationId);
    return [
      ...pages.map((p) => (p.slug ? `/${p.slug}` : '/')),
      ...posts.map((p) => p.path),
    ];
  }

  private async redirectMap(siteId: string) {
    const rows = await this.db
      .select({ from: siteRedirects.fromPath, to: siteRedirects.toPath })
      .from(siteRedirects)
      .where(eq(siteRedirects.siteId, siteId))
      .limit(2000);
    return new Map(rows.map((r) => [r.from, r.to]));
  }

  async list(organizationId: string) {
    const site = await this.siteOf(organizationId);
    const [redirects, missing, live] = await Promise.all([
      this.db
        .select()
        .from(siteRedirects)
        .where(eq(siteRedirects.siteId, site.id))
        .orderBy(desc(siteRedirects.createdAt)),
      this.db
        .select()
        .from(siteNotFound)
        .where(eq(siteNotFound.siteId, site.id))
        .orderBy(desc(siteNotFound.hits), desc(siteNotFound.lastSeenAt))
        .limit(50),
      this.livePaths(organizationId, site.id),
    ]);
    const redirected = new Set(redirects.map((r) => r.fromPath));
    return {
      redirects: redirects.map((r) => ({
        id: r.id,
        fromPath: r.fromPath,
        toPath: r.toPath,
        source: r.source,
        hits: r.hits,
        lastHitAt: r.lastHitAt,
        createdAt: r.createdAt,
      })),
      notFound: missing
        .filter((m) => !redirected.has(m.path))
        .map((m) => ({
          id: m.id,
          path: m.path,
          hits: m.hits,
          lastSeenAt: m.lastSeenAt,
          suggestion: suggestTarget(m.path, live),
        })),
      livePaths: live,
    };
  }

  async add(organizationId: string, fromInput: string, toInput: string) {
    const site = await this.siteOf(organizationId);
    const from = normalizePath(fromInput);
    const to = normalizePath(toInput);
    if (!from || !to) {
      throw new BadRequestException(
        'Give both addresses as paths on your site, like /old-page and /new-page',
      );
    }
    if (from === '/')
      throw new BadRequestException('The home page cannot be redirected');
    if (from === to)
      throw new BadRequestException('The two addresses are the same');
    const live = await this.livePaths(organizationId, site.id);
    if (live.includes(from)) {
      throw new BadRequestException(
        `${from} is a live page, so visitors would never be redirected. Hide or rename the page first.`,
      );
    }
    const map = await this.redirectMap(site.id);
    map.set(from, to);
    if (!finalTarget(from, map)) {
      throw new BadRequestException(
        'That would send visitors round in a circle',
      );
    }
    const [row] = await this.db
      .insert(siteRedirects)
      .values({
        siteId: site.id,
        organizationId,
        fromPath: from,
        toPath: to,
        source: 'manual',
      })
      .onConflictDoUpdate({
        target: [siteRedirects.siteId, siteRedirects.fromPath],
        set: { toPath: to, source: 'manual' },
      })
      .returning({ id: siteRedirects.id });
    // A redirected address is no longer "not found".
    await this.db
      .delete(siteNotFound)
      .where(
        and(eq(siteNotFound.siteId, site.id), eq(siteNotFound.path, from)),
      );
    return {
      id: row.id,
      fromPath: from,
      toPath: to,
      warning: live.includes(to) ? null : 'not_live',
    };
  }

  async remove(organizationId: string, id: string) {
    const deleted = await this.db
      .delete(siteRedirects)
      .where(
        and(
          eq(siteRedirects.id, id),
          eq(siteRedirects.organizationId, organizationId),
        ),
      )
      .returning({ id: siteRedirects.id });
    if (!deleted.length) throw new NotFoundException('Redirect not found');
    return { ok: true };
  }

  async dismissNotFound(organizationId: string, id: string) {
    await this.db
      .delete(siteNotFound)
      .where(
        and(
          eq(siteNotFound.id, id),
          eq(siteNotFound.organizationId, organizationId),
        ),
      );
    return { ok: true };
  }

  /**
   * After a site import: each old address that moved gets a redirect to its new page. The
   * owner's own redirects are kept as they are.
   */
  async fromImport(
    organizationId: string,
    pages: { oldUrl: string; newPath: string }[],
  ) {
    const site = await this.siteOf(organizationId);
    const values = pages.flatMap((p) => {
      const from = normalizePath(p.oldUrl);
      const to = normalizePath(p.newPath);
      return from && to && from !== '/' && from !== to
        ? [
            {
              siteId: site.id,
              organizationId,
              fromPath: from,
              toPath: to,
              source: 'import' as const,
            },
          ]
        : [];
    });
    if (!values.length) return 0;
    const added = await this.db
      .insert(siteRedirects)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: siteRedirects.id });
    return added.length;
  }

  /**
   * Public: where a missing address should go (followed through a chain), else null — and then
   * the address is counted in the not-found log.
   */
  async resolve(subdomain: string, rawPath: string) {
    const [site] = await this.db
      .select({ id: sites.id, organizationId: sites.organizationId })
      .from(sites)
      .where(
        and(
          eq(sites.subdomain, subdomain.toLowerCase()),
          eq(sites.status, 'published'),
        ),
      );
    if (!site) return null;
    const path = normalizePath(rawPath);
    if (!path || path === '/') return null;

    const map = await this.redirectMap(site.id);
    const to = map.has(path) ? finalTarget(path, map) : null;
    // The site's server can ask twice for one visit (a cached render, then a live one): an
    // address counts at most once per few seconds.
    const counted = await this.redis.setIfNotExists(
      `site:redir:seen:${site.id}:${path}`,
      '1',
      COUNT_WINDOW_SECONDS,
    );
    if (to) {
      if (!counted) return { to };
      await this.db
        .update(siteRedirects)
        .set({
          hits: sql`${siteRedirects.hits} + 1`,
          lastHitAt: new Date(),
        })
        .where(
          and(
            eq(siteRedirects.siteId, site.id),
            eq(siteRedirects.fromPath, path),
          ),
        );
      return { to };
    }
    if (counted && !isJunkPath(path)) await this.logNotFound(site, path);
    return null;
  }

  private async logNotFound(
    site: { id: string; organizationId: string },
    path: string,
  ) {
    const budgetKey = `site:404:writes:${site.id}`;
    const writes = await this.redis.getClient().incr(budgetKey);
    if (writes === 1) await this.redis.getClient().expire(budgetKey, 3600);
    if (writes > NOT_FOUND_WRITES_PER_HOUR) return;

    const bumped = await this.db
      .update(siteNotFound)
      .set({ hits: sql`${siteNotFound.hits} + 1`, lastSeenAt: new Date() })
      .where(and(eq(siteNotFound.siteId, site.id), eq(siteNotFound.path, path)))
      .returning({ id: siteNotFound.id });
    if (bumped.length) return;
    const [{ n }] = await this.db
      .select({ n: count() })
      .from(siteNotFound)
      .where(eq(siteNotFound.siteId, site.id));
    if (n >= MAX_NOT_FOUND) return;
    await this.db
      .insert(siteNotFound)
      .values({ siteId: site.id, organizationId: site.organizationId, path })
      .onConflictDoNothing();
  }
}
