import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { createHmac, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { sites } from '../../core/database/schema/sites.js';
import { SiteBlogService } from '../sites/site-blog.service.js';
import { SiteBlogPlanService } from '../sites/site-blog-plan.service.js';
import {
  indexNowKey,
  type BlogPublishing,
} from '../sites/blog-publishing.util.js';
import { BlogExportService, lastSiteShare } from './blog-export.service.js';
import { WebsiteApplyService } from './website-apply.service.js';
import { checkableUrl, safeRequest } from './safe-fetch.util.js';

export type PublishTarget = 'ventaiq' | 'website' | 'social';
export interface PublishResult {
  target: PublishTarget;
  ok: boolean;
  /** live | scheduled | draft (website), or what went wrong in plain words. */
  state?: string;
  message?: string;
  link?: string | null;
}

export interface PublishInput {
  /** Later than now = scheduled (everywhere); empty = now. */
  at?: string | null;
  /** Send to the connected WordPress/Shopify site too. */
  website?: boolean;
  /** Publish it there too, or leave a draft (default: the business's setting). */
  websiteMode?: 'draft' | 'publish';
  /** Make a social post draft from it (only when it goes live now). */
  social?: boolean;
}

export interface PublishingSettingsInput {
  mainAddress?: 'website' | 'ventaiq';
  websiteMode?: 'draft' | 'publish';
  /** G11.5: send readers of the Leadhood copy on to the live website copy. */
  redirectToWebsite?: boolean;
  webhookUrl?: string | null;
  /** Make a new signing secret (the old one stops working). */
  newSecret?: boolean;
}

type Actor = { userId: string | null; role: string };
type Event = 'post.published' | 'post.updated' | 'post.unpublished' | 'ping';

/** The signature header of a webhook body: sha256=<hex HMAC of the raw body>. */
export const webhookSignature = (secret: string, body: string) =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

/**
 * G11.4: one publish for every destination — the Leadhood site, the business's own website
 * (draft or published there), and a social post draft — then "update everywhere" and
 * "unpublish everywhere". After each, search engines that take pings (IndexNow: Bing and others)
 * and the business's own webhook are told.
 */
@Injectable()
export class BlogPublishService {
  private readonly logger = new Logger(BlogPublishService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly blog: SiteBlogService,
    private readonly plan: SiteBlogPlanService,
    private readonly exporter: BlogExportService,
    private readonly apply: WebsiteApplyService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- settings

  /** The settings as the owner sees them (the secret only shown, never sent elsewhere). */
  async settings(organizationId: string) {
    const s = await this.blog.publishing(organizationId);
    const connection = await this.apply.connection(organizationId);
    return {
      ...s,
      website: connection
        ? {
            platform: connection.platform,
            siteUrl: connection.siteUrl,
            status: connection.status,
          }
        : null,
      feedUrl: await this.blog
        .publicPostUrl(organizationId, '')
        // The site serves its feed at /rss.xml (next to /sitemap.xml).
        .then((u) => (u ? u.replace(/\/blog\/$/, '/rss.xml') : null)),
    };
  }

  async updateSettings(organizationId: string, input: PublishingSettingsInput) {
    const current = await this.blog.publishing(organizationId);
    const next: BlogPublishing = { ...current };
    if (input.mainAddress)
      next.mainAddress =
        input.mainAddress === 'ventaiq' ? 'ventaiq' : 'website';
    if (input.websiteMode)
      next.websiteMode = input.websiteMode === 'publish' ? 'publish' : 'draft';
    if (typeof input.redirectToWebsite === 'boolean')
      next.redirectToWebsite = input.redirectToWebsite;
    if (input.webhookUrl !== undefined) {
      const url = input.webhookUrl?.trim() || null;
      if (url) {
        const parsed = checkableUrl(url);
        if (
          !parsed ||
          (parsed.protocol !== 'https:' &&
            process.env.NODE_ENV === 'production')
        )
          throw new BadRequestException(
            'The webhook address must be a public https:// address',
          );
      }
      next.webhookUrl = url;
    }
    if (next.webhookUrl && (!next.webhookSecret || input.newSecret))
      next.webhookSecret = randomBytes(24).toString('base64url');
    if (!next.webhookUrl) next.webhookSecret = null;
    await this.db
      .update(organizations)
      .set({
        settings: sql`coalesce(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ blogPublishing: next })}::jsonb`,
      })
      .where(eq(organizations.id, organizationId));
    return this.settings(organizationId);
  }

  // ---------------------------------------------------------------- publish

  async publishEverywhere(
    organizationId: string,
    postId: string,
    actor: Actor,
    input: PublishInput,
  ) {
    const settings = await this.blog.publishing(organizationId);
    const results: PublishResult[] = [];
    // The Leadhood site first: its checks ("Fill in" lines, enough text) stop everything. A post
    // that is already live keeps its date.
    const current = await this.blog.get(organizationId, postId);
    const post =
      current.state === 'published'
        ? current
        : await this.blog.publish(
            organizationId,
            postId,
            input.at ?? null,
            actor.userId,
          );
    const live = post.state === 'published';
    const url = await this.blog.publicPostUrl(organizationId, post.slug);
    results.push({
      target: 'ventaiq',
      ok: true,
      state: live ? 'live' : 'scheduled',
      link: url,
    });

    if (input.website) {
      const mode = input.websiteMode ?? settings.websiteMode;
      try {
        const out = await this.exporter.send(organizationId, postId, {
          mode,
          at: live
            ? null
            : post.publishedAt
              ? new Date(post.publishedAt).toISOString()
              : null,
        });
        results.push({
          target: 'website',
          ok: true,
          state: out.published ? 'live' : out.scheduled ? 'scheduled' : 'draft',
          link: out.published ? (out.link ?? out.editUrl) : out.editUrl,
          message: out.warnings?.length ? out.warnings.join(' ') : undefined,
        });
      } catch (err) {
        results.push({
          target: 'website',
          ok: false,
          message: (err as Error).message,
        });
      }
    }

    if (input.social) {
      if (!live || !url) {
        results.push({
          target: 'social',
          ok: false,
          message: live
            ? 'The business has no Leadhood site to link to.'
            : 'A social post is made when the post goes live; share it then.',
        });
      } else {
        try {
          const social = await this.plan.share(
            organizationId,
            actor,
            postId,
            url,
          );
          results.push({
            target: 'social',
            ok: true,
            state: 'draft',
            link: `/dashboard/social?post=${social.socialPostId}&edit=1`,
          });
        } catch (err) {
          results.push({
            target: 'social',
            ok: false,
            message: (err as Error).message,
          });
        }
      }
    }

    if (live) void this.notify(organizationId, postId, 'post.published');
    return { post: await this.blog.get(organizationId, postId), results };
  }

  /** After editing a live post: the website copy gets the same text (and keeps its status there). */
  async updateEverywhere(organizationId: string, postId: string) {
    const post = await this.blog.get(organizationId, postId);
    if (post.state !== 'published')
      throw new BadRequestException('Publish the post first');
    const results: PublishResult[] = [
      {
        target: 'ventaiq',
        ok: true,
        state: 'live',
        link: await this.blog.publicPostUrl(organizationId, post.slug),
      },
    ];
    const connection = await this.apply.connection(organizationId);
    const copy = connection
      ? lastSiteShare(post.shared, connection.platform)
      : null;
    if (copy) {
      try {
        const out = await this.exporter.send(organizationId, postId);
        results.push({
          target: 'website',
          ok: true,
          state: out.published ? 'live' : out.scheduled ? 'scheduled' : 'draft',
          link: out.published ? (out.link ?? out.editUrl) : out.editUrl,
          message: out.warnings?.length ? out.warnings.join(' ') : undefined,
        });
      } catch (err) {
        results.push({
          target: 'website',
          ok: false,
          message: (err as Error).message,
        });
      }
    }
    void this.notify(organizationId, postId, 'post.updated');
    return { post: await this.blog.get(organizationId, postId), results };
  }

  /** Takes the post off the Leadhood site and, when asked, off the website (a draft there). */
  async unpublishEverywhere(
    organizationId: string,
    postId: string,
    input: { website?: boolean },
  ) {
    const before = await this.blog.get(organizationId, postId);
    const results: PublishResult[] = [];
    await this.blog.unpublish(organizationId, postId);
    results.push({ target: 'ventaiq', ok: true, state: 'draft' });
    if (input.website) {
      const connection = await this.apply.connection(organizationId);
      const copy = connection
        ? lastSiteShare(before.shared, connection.platform)
        : null;
      if (copy) {
        try {
          const found = await this.apply.unpublishArticle(
            organizationId,
            copy.externalId,
          );
          await this.blog.upsertSiteShare(organizationId, postId, {
            ...copy,
            published: false,
            checkedAt: new Date().toISOString(),
          });
          results.push({
            target: 'website',
            ok: true,
            state: found ? 'draft' : 'missing',
            link: copy.editUrl,
          });
        } catch (err) {
          results.push({
            target: 'website',
            ok: false,
            message: (err as Error).message,
          });
        }
      }
    }
    if (before.state === 'published')
      void this.notify(organizationId, postId, 'post.unpublished');
    return { post: await this.blog.get(organizationId, postId), results };
  }

  // ---------------------------------------------------------------- telling others

  /** IndexNow (Bing, Yandex and others; Google does not take it) and the business's webhook. */
  async notify(organizationId: string, postId: string, event: Event) {
    try {
      const post = await this.blog.get(organizationId, postId);
      const url = await this.blog.publicPostUrl(organizationId, post.slug);
      await Promise.allSettled([
        url && event !== 'ping'
          ? this.indexNow(organizationId, url)
          : Promise.resolve(),
        this.webhook(organizationId, event, { ...post, url }),
      ]);
    } catch (err) {
      this.logger.warn(
        `Blog notify failed for ${organizationId}: ${(err as Error).message}`,
      );
    }
  }

  private async indexNow(organizationId: string, url: string) {
    // Only for Leadhood's public site hosts (or the site's live own domain), only on production.
    const root = (process.env.SITES_ROOT_DOMAIN || '').trim();
    if (process.env.NODE_ENV !== 'production' || !root) return;
    const [site] = await this.db
      .select({
        id: sites.id,
        customDomain: sites.customDomain,
        domainState: sites.domainState,
      })
      .from(sites)
      .where(eq(sites.organizationId, organizationId));
    const host = new URL(url).host;
    const ownLive =
      site?.domainState?.status === 'live' && host === site.customDomain;
    if (!site || !(host.endsWith(root) || ownLive)) return;
    const key = indexNowKey(site.id);
    const res = await safeRequest('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        host,
        key,
        // G11.6: a blog at company.com/blog only reaches /blog there: a key file in a folder
        // covers the addresses under that folder.
        keyLocation:
          ownLive && site.domainState?.mode === 'path'
            ? `https://${host}/blog/indexnow.txt`
            : `https://${host}/indexnow.txt`,
        urlList: [url, `https://${host}/blog`],
      }),
      timeoutMs: 10_000,
    });
    if (res.status >= 300)
      this.logger.warn(`IndexNow answered ${res.status} for ${host}`);
  }

  /** The business's own webhook, signed with its secret. Returns what happened (for "send a test"). */
  async webhook(
    organizationId: string,
    event: Event,
    post: Record<string, unknown> | null,
  ): Promise<{ sent: boolean; status?: number; error?: string }> {
    const s = await this.blog.publishing(organizationId);
    if (!s.webhookUrl || !s.webhookSecret)
      return { sent: false, error: 'No webhook address' };
    const body = JSON.stringify({
      event,
      sentAt: new Date().toISOString(),
      post: post
        ? {
            id: post.id,
            title: post.title,
            slug: post.slug,
            url: post.url ?? null,
            excerpt: post.excerpt ?? null,
            html: post.bodyHtml ?? null,
            category: post.category ?? null,
            tags: post.tags ?? [],
            publishedAt: post.publishedAt ?? null,
            updatedAt: post.updatedAt ?? null,
          }
        : null,
    });
    try {
      const res = await safeRequest(s.webhookUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-ventaiq-event': event,
          'x-ventaiq-signature': webhookSignature(s.webhookSecret, body),
        },
        body,
        timeoutMs: 10_000,
      });
      if (res.status >= 300)
        this.logger.warn(
          `Blog webhook answered ${res.status} for ${organizationId}`,
        );
      return { sent: res.status < 300, status: res.status };
    } catch (err) {
      this.logger.warn(
        `Blog webhook failed for ${organizationId}: ${(err as Error).message}`,
      );
      return { sent: false, error: (err as Error).message };
    }
  }

  /** "Send a test" from the settings: a ping event to the webhook. */
  testWebhook(organizationId: string) {
    return this.webhook(organizationId, 'ping', null);
  }
}
