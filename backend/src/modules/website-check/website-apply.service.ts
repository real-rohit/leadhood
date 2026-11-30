import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  websiteChanges,
  websiteChecks,
  websiteConnections,
  type WebsiteChangeField,
  type WebsitePlatform,
} from '../../core/database/schema/marketing_growth.js';
import {
  decryptToken,
  encryptToken,
} from '../social/accounts/social-crypto.util.js';
import { checkableUrl, safeFetch } from './safe-fetch.util.js';
import type { FixPack } from './website-fix.util.js';
import {
  ShopifySite,
  WebsiteApiError,
  WordPressSite,
  sameHost,
  shopDomain,
  wordpressRestRoot,
  type SeoField,
  type DraftArticle,
  type SiteApi,
} from './website-platforms.js';
import { GhostSite, ghostApiRoot } from './ghost-site.js';
import { WebflowSite, mapWebflowFields } from './webflow-site.js';
import { BloggerSite } from './blogger-site.js';
import { BloggerOAuthService } from './blogger-oauth.service.js';

export interface ConnectInput {
  platform: WebsitePlatform;
  siteUrl?: string;
  /** WordPress */
  username?: string;
  password?: string;
  /** Shopify */
  shop?: string;
  /** Shopify access token, Ghost Admin API key, Webflow site API token. */
  token?: string;
  /** G11.5 Webflow: the blog collection. */
  collectionId?: string;
}

type Connection = typeof websiteConnections.$inferSelect;
type Change = typeof websiteChanges.$inferSelect;

/** The fixes this step can make for the owner; everything else stays copy-paste (G7.2). */
const SEO_FIELDS: SeoField[] = ['title', 'description'];
const MAX_ALTS = 30;

/**
 * G7.3: makes the G7.2 fixes on the business's own WordPress or Shopify site. Nothing changes
 * until the owner (or an admin) approves each change; each change keeps what was there before,
 * so it can be undone, and is only undone if nobody has changed that field since.
 */
@Injectable()
export class WebsiteApplyService {
  private readonly logger = new Logger(WebsiteApplyService.name);

  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly blogger?: BloggerOAuthService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private view(c: Connection | undefined) {
    if (!c) return null;
    return {
      id: c.id,
      platform: c.platform,
      siteUrl: c.siteUrl,
      account: c.account,
      seoPlugin: c.seoPlugin,
      status: c.status,
      lastError: c.lastError,
      createdAt: c.createdAt,
      /** G11.5 Blogger: the blogs the Google account can post on, and the one in use. */
      blogs:
        c.platform === 'blogger' ? (c.settings?.blogger?.blogs ?? []) : null,
      blogId: c.platform === 'blogger' ? c.apiBase : null,
    };
  }

  private async connectionRow(organizationId: string) {
    const [c] = await this.db
      .select()
      .from(websiteConnections)
      .where(eq(websiteConnections.organizationId, organizationId));
    return c;
  }

  async connection(organizationId: string) {
    return this.view(await this.connectionRow(organizationId));
  }

  /** The platform client for a saved connection. */
  private client(c: Connection): SiteApi {
    const secret = decryptToken(c.secretEnc);
    if (!secret) {
      throw new BadRequestException(
        'The saved login could not be read. Connect the website again.',
      );
    }
    switch (c.platform) {
      case 'wordpress':
        return new WordPressSite(
          c.apiBase,
          c.account,
          secret,
          c.seoPlugin as 'rankmath' | 'yoast' | null,
        );
      case 'shopify':
        return new ShopifySite(c.apiBase, secret);
      case 'ghost':
        return new GhostSite(c.apiBase, secret);
      case 'webflow':
        return new WebflowSite(secret, c.settings?.webflow ?? null);
      case 'blogger': {
        const blogger = this.blogger;
        if (!blogger)
          throw new BadRequestException('Blogger is not available here.');
        return new BloggerSite(c.apiBase, () => blogger.accessToken(c));
      }
      default:
        throw new BadRequestException(
          `Publishing to ${c.platform} is not available yet.`,
        );
    }
  }

  async connect(organizationId: string, userId: string, input: ConnectInput) {
    let row: Omit<
      typeof websiteConnections.$inferInsert,
      'organizationId' | 'connectedBy'
    >;
    try {
      row =
        input.platform === 'wordpress'
          ? await this.verifyWordPress(input)
          : input.platform === 'ghost'
            ? await this.verifyGhost(input)
            : input.platform === 'webflow'
              ? await this.verifyWebflow(input)
              : await this.verifyShopify(input);
    } catch (err) {
      if (err instanceof WebsiteApiError)
        throw new BadRequestException(err.message);
      if (isNetworkError(err))
        throw new BadRequestException(
          `Could not reach ${input.platform === 'webflow' ? 'Webflow' : 'the website'} (${(err as Error).message}). Check the address and try again.`,
        );
      throw err;
    }
    const values = {
      ...row,
      // G11.5: another platform's settings never carry over.
      settings: row.settings ?? {},
      organizationId,
      connectedBy: userId,
      status: 'connected' as const,
      lastError: null,
      updatedAt: new Date(),
    };
    const [saved] = await this.db
      .insert(websiteConnections)
      .values(values)
      .onConflictDoUpdate({
        target: websiteConnections.organizationId,
        set: values,
      })
      .returning();
    return this.view(saved);
  }

  private async verifyWordPress(input: ConnectInput) {
    const site = checkableUrl(input.siteUrl ?? '');
    const user = input.username?.trim();
    const password = input.password?.trim();
    if (!site || !user || !password) {
      throw new BadRequestException(
        'Enter the website address, the WordPress user name and an application password.',
      );
    }
    // The site's pages say where its API lives (it differs without pretty links).
    let html: string | null = null;
    let finalUrl = site.toString();
    try {
      const page = await safeFetch(site.toString());
      html = page.body;
      finalUrl = page.finalUrl;
    } catch (err) {
      throw new BadRequestException(
        `Could not open the website: ${(err as Error).message}`,
      );
    }
    const root = wordpressRestRoot(html, finalUrl);
    const info = await new WordPressSite(root, user, password, null).verify();
    if (info.home && !sameHost(info.home, finalUrl)) {
      throw new BadRequestException(
        `This WordPress login is for ${info.home}, not ${finalUrl}.`,
      );
    }
    if (!info.canEdit) {
      throw new BadRequestException(
        'This WordPress user cannot edit pages. Use an Editor or Administrator account.',
      );
    }
    return {
      platform: 'wordpress' as const,
      siteUrl: info.home || finalUrl,
      apiBase: root,
      account: user,
      secretEnc: encryptToken(password),
      seoPlugin: info.seoPlugin,
    };
  }

  /**
   * G11.5: what a Webflow token can reach: its site(s) and their CMS collections, each with the
   * fields Leadhood would fill (the owner picks the blog collection before connecting).
   */
  async webflowCollections(token: string) {
    const key = token?.trim();
    if (!key)
      throw new BadRequestException('Paste the Webflow site API token.');
    try {
      const wf = new WebflowSite(key, null);
      const sites = await wf.sites();
      return {
        sites: await Promise.all(
          sites.map(async (site) => ({
            ...site,
            collections: await Promise.all(
              (await wf.collections(site.id)).map(async (c) => {
                const full = await wf.collection(c.id);
                const { map, unfilled } = mapWebflowFields(full.fields ?? []);
                return {
                  id: c.id,
                  displayName: c.displayName,
                  slug: c.slug,
                  fields: map,
                  unfilled,
                  usable: Boolean(map) && !unfilled.length,
                };
              }),
            ),
          })),
        ),
      };
    } catch (err) {
      if (err instanceof WebsiteApiError)
        throw new BadRequestException(err.message);
      if (isNetworkError(err))
        throw new BadRequestException(
          `Could not reach Webflow (${(err as Error).message}). Try again in a minute.`,
        );
      throw err;
    }
  }

  private async verifyWebflow(input: ConnectInput) {
    const token = input.token?.trim();
    const collectionId = input.collectionId?.trim();
    if (!token || !collectionId)
      throw new BadRequestException(
        'Paste the Webflow site API token and pick the blog collection.',
      );
    const { sites } = await this.webflowCollections(token);
    const site = sites.find((s) =>
      s.collections.some((c) => c.id === collectionId),
    );
    const collection = site?.collections.find((c) => c.id === collectionId);
    if (!site || !collection)
      throw new BadRequestException('This token cannot reach that collection.');
    if (!collection.fields)
      throw new BadRequestException(
        `"${collection.displayName}" has no rich text field for the post. Pick the blog collection.`,
      );
    if (collection.unfilled.length)
      throw new BadRequestException(
        `"${collection.displayName}" has required fields Leadhood can't fill (${collection.unfilled.join(', ')}). Make them optional in Webflow, or pick another collection.`,
      );
    return {
      platform: 'webflow' as const,
      siteUrl: site.url,
      apiBase: `webflow:${site.id}`,
      account: `${site.displayName} · ${collection.displayName}`.slice(0, 200),
      secretEnc: encryptToken(token),
      seoPlugin: null,
      settings: {
        webflow: {
          siteId: site.id,
          collectionId: collection.id,
          collectionSlug: collection.slug,
          siteUrl: site.url,
          fields: collection.fields,
        },
      },
    };
  }

  /** G11.5: Ghost with a custom integration's Admin API key (Settings → Integrations). */
  private async verifyGhost(input: ConnectInput) {
    const site = checkableUrl(input.siteUrl ?? '');
    const key = input.token?.trim();
    if (!site || !key) {
      throw new BadRequestException(
        'Enter the Ghost site address (the API URL) and the Admin API key.',
      );
    }
    const root = ghostApiRoot(site.toString());
    const info = await new GhostSite(root, key).verify();
    return {
      platform: 'ghost' as const,
      siteUrl: info.url || site.origin,
      apiBase: root,
      account: info.title.slice(0, 200),
      secretEnc: encryptToken(key),
      seoPlugin: null,
    };
  }

  private async verifyShopify(input: ConnectInput) {
    const shop = shopDomain(input.shop ?? '');
    const token = input.token?.trim();
    if (!shop || !token) {
      throw new BadRequestException(
        'Enter the shop address (your-shop.myshopify.com) and the Admin API access token.',
      );
    }
    const info = await new ShopifySite(shop, token).verify();
    if (info.missingScopes.length) {
      throw new BadRequestException(
        `The Shopify app needs these permissions too: ${info.missingScopes.join(', ')}.`,
      );
    }
    if (
      input.siteUrl?.trim() &&
      !info.hosts.some((h) => sameHost(h, input.siteUrl!))
    ) {
      throw new BadRequestException(
        `This token is for ${info.home}, not ${input.siteUrl}.`,
      );
    }
    return {
      platform: 'shopify' as const,
      siteUrl: info.home,
      apiBase: shop,
      account: info.name,
      secretEnc: encryptToken(token),
      seoPlugin: null,
    };
  }

  async disconnect(organizationId: string) {
    await this.db
      .delete(websiteConnections)
      .where(eq(websiteConnections.organizationId, organizationId));
    return { ok: true };
  }

  private async checkWithPack(organizationId: string, checkId: string) {
    const [check] = await this.db
      .select()
      .from(websiteChecks)
      .where(
        and(
          eq(websiteChecks.id, checkId),
          eq(websiteChecks.organizationId, organizationId),
        ),
      );
    if (!check) throw new NotFoundException('Website check not found');
    return check;
  }

  async list(organizationId: string, checkId: string) {
    await this.checkWithPack(organizationId, checkId);
    return this.db
      .select()
      .from(websiteChanges)
      .where(
        and(
          eq(websiteChanges.organizationId, organizationId),
          eq(websiteChanges.checkId, checkId),
        ),
      )
      .orderBy(websiteChanges.createdAt, websiteChanges.url);
  }

  /**
   * Turns the check's fix pack into changes waiting for approval: each finds its page or photo
   * on the site and records what is there now. What can't be done here is listed as "paste it
   * yourself", with the reason.
   */
  async prepare(organizationId: string, checkId: string) {
    const check = await this.checkWithPack(organizationId, checkId);
    const pack = check.fixPack as FixPack | null;
    if (!pack)
      throw new BadRequestException('Write the fixes first, then apply them.');
    const conn = await this.connectionRow(organizationId);
    if (!conn) throw new BadRequestException('Connect your website first.');
    const checked =
      (check.report as { finalUrl?: string } | null)?.finalUrl ?? check.url;
    if (!sameHost(checked, conn.siteUrl)) {
      throw new BadRequestException(
        `This check is for ${checked}, but the connected website is ${conn.siteUrl}.`,
      );
    }
    const site = this.client(conn);

    type Draft = Omit<typeof websiteChanges.$inferInsert, 'organizationId'>;
    const drafts: Draft[] = [];
    const base = {
      connectionId: conn.id,
      checkId: check.id,
      platform: conn.platform,
    };
    const manual = (
      url: string,
      field: WebsiteChangeField,
      after: string,
      reason: string,
    ): Draft => ({
      ...base,
      url,
      field,
      after,
      target: { type: 'none', id: '', label: '' },
      status: 'skipped',
      error: reason,
    });

    try {
      for (const page of pack.pages) {
        const wanted = SEO_FIELDS.filter(
          (f) => page[f] && page[f] !== page.current[f],
        );
        if (!wanted.length) continue;
        const found = await site.findPage(page.url);
        for (const field of wanted) {
          if ('reason' in found) {
            drafts.push(manual(page.url, field, page[field], found.reason));
          } else if ((found.current[field] ?? '') !== page[field]) {
            drafts.push({
              ...base,
              url: page.url,
              field,
              target: found.target,
              before: found.current[field],
              after: page[field],
            });
          }
        }
      }
      for (const alt of pack.altTexts
        .filter((a) => a.suggestion)
        .slice(0, MAX_ALTS)) {
        const found = await site.findImage(alt.image);
        if ('reason' in found) {
          drafts.push(manual(alt.image, 'alt', alt.suggestion!, found.reason));
        } else if (!found.current) {
          // Only fills empty descriptions: one the owner wrote is never replaced.
          drafts.push({
            ...base,
            url: alt.image,
            field: 'alt',
            target: found.target,
            before: null,
            after: alt.suggestion!,
          });
        }
      }
    } catch (err) {
      await this.failed(conn, err);
      throw new BadRequestException(
        `The website did not answer as expected: ${(err as Error).message}`,
      );
    }

    // A fresh list replaces the one waiting for approval; applied changes stay in the log.
    await this.db
      .delete(websiteChanges)
      .where(
        and(
          eq(websiteChanges.organizationId, organizationId),
          eq(websiteChanges.checkId, check.id),
          inArray(websiteChanges.status, ['proposed', 'skipped', 'failed']),
        ),
      );
    if (drafts.length) {
      await this.db
        .insert(websiteChanges)
        .values(drafts.map((d) => ({ ...d, organizationId })));
    }
    return this.list(organizationId, check.id);
  }

  private async failed(conn: Connection, err: unknown) {
    if (err instanceof WebsiteApiError && err.kind === 'auth') {
      await this.db
        .update(websiteConnections)
        .set({
          status: 'failed',
          lastError: err.message,
          updatedAt: new Date(),
        })
        .where(eq(websiteConnections.id, conn.id));
    }
  }

  private read(site: SiteApi, change: Change): Promise<string | null> {
    const target = change.target;
    if (change.field === 'alt') return site.readAlt(target);
    return site
      .readSeo(target, change.url)
      .then((seo) => seo[change.field as SeoField]);
  }

  private write(site: SiteApi, change: Change, value: string | null) {
    const target = change.target;
    if (change.field === 'alt') return site.writeAlt(target, value);
    return site.writeSeo(target, change.field, value);
  }

  /**
   * G9.7: saves a blog article as a draft on the business's own WordPress or Shopify site. It is
   * never published from here; the owner publishes it there.
   */
  async sendDraftArticle(organizationId: string, article: DraftArticle) {
    const conn = await this.connectionRow(organizationId);
    if (!conn) {
      throw new BadRequestException(
        'Connect your website first (Blog → Publishing settings → Your website).',
      );
    }
    if (conn.status !== 'connected') {
      throw new BadRequestException(
        conn.lastError || 'Connect your website again first.',
      );
    }
    const site = this.client(conn);
    try {
      const out = await site.createDraftArticle(article);
      return { platform: conn.platform, siteUrl: conn.siteUrl, ...out };
    } catch (err) {
      await this.failed(conn, err);
      throw new BadRequestException(
        `Could not save the draft on your website: ${(err as Error).message}`,
      );
    }
  }

  /**
   * G10.6: whether an article sent before is still on the site (null = gone) and published.
   * undefined when it can't be checked now (not connected, or the site did not answer).
   */
  async articleStatus(organizationId: string, id: string) {
    const conn = await this.connectionRow(organizationId);
    if (!conn || conn.status !== 'connected') return undefined;
    try {
      return await this.client(conn).articleStatus(id);
    } catch (err) {
      this.logger.warn(
        `Article status for ${organizationId} failed: ${(err as Error).message}`,
      );
      if (err instanceof WebsiteApiError && err.kind === 'auth')
        await this.failed(conn, err);
      return undefined;
    }
  }

  /** G11.4: takes the article off the website (back to a draft there). False when it is gone. */
  async unpublishArticle(organizationId: string, id: string): Promise<boolean> {
    const conn = await this.connectionRow(organizationId);
    if (!conn || conn.status !== 'connected')
      throw new BadRequestException('Connect your website again first.');
    try {
      return await this.client(conn).unpublishArticle(id);
    } catch (err) {
      await this.failed(conn, err);
      throw new BadRequestException(
        `Could not unpublish it on your website: ${(err as Error).message}`,
      );
    }
  }

  /**
   * G11.5: logs in again with the saved login and says whether it still works (and what it may
   * do). Saves the result, so a fixed site shows as connected again.
   */
  async test(organizationId: string) {
    const conn = await this.connectionRow(organizationId);
    if (!conn) throw new BadRequestException('No website is connected.');
    let ok = true;
    let problem: string | null = null;
    let canUpload: boolean | null = null;
    try {
      const site = this.client(conn);
      if (site instanceof WordPressSite) {
        const info = await site.verify();
        if (!info.canEdit) {
          ok = false;
          problem =
            'This WordPress user cannot edit posts. Use an Editor or Administrator account.';
        }
        canUpload = info.canUpload;
      } else if (site instanceof GhostSite) {
        await site.verify();
      } else if (site instanceof WebflowSite) {
        await site.sites();
      } else if (site instanceof BloggerSite) {
        await site.blogs();
      } else if (site instanceof ShopifySite) {
        const info = await site.verify();
        if (info.missingScopes.length) {
          ok = false;
          problem = `The Shopify app needs these permissions too: ${info.missingScopes.join(', ')}.`;
        }
      }
    } catch (err) {
      ok = false;
      problem = (err as Error).message;
    }
    const [saved] = await this.db
      .update(websiteConnections)
      .set({
        status: ok ? 'connected' : 'failed',
        lastError: problem,
        updatedAt: new Date(),
      })
      .where(eq(websiteConnections.id, conn.id))
      .returning();
    return { ok, problem, canUpload, connection: this.view(saved) };
  }

  /** G11.5: the articles already on the business's site (for bringing them into Leadhood). */
  async listArticles(organizationId: string, max: number) {
    const conn = await this.connectionRow(organizationId);
    if (!conn || conn.status !== 'connected')
      throw new BadRequestException('Connect your website first.');
    try {
      return {
        platform: conn.platform,
        articles: await this.client(conn).listArticles(max),
      };
    } catch (err) {
      await this.failed(conn, err);
      throw new BadRequestException(
        `Could not read the posts on your website: ${(err as Error).message}`,
      );
    }
  }

  /** Makes the approved changes, one by one; a failure is recorded and the rest go on. */
  async apply(organizationId: string, userId: string, ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.db
      .select()
      .from(websiteChanges)
      .where(
        and(
          eq(websiteChanges.organizationId, organizationId),
          inArray(websiteChanges.id, ids),
          inArray(websiteChanges.status, ['proposed', 'failed', 'undone']),
        ),
      );
    if (!rows.length) return [];
    const conn = await this.connectionRow(organizationId);
    if (!conn) throw new BadRequestException('Connect your website first.');
    const site = this.client(conn);
    for (const change of rows) {
      try {
        // What is there right now is what undo puts back.
        const before = await this.read(site, change);
        await this.write(site, change, change.after);
        await this.db
          .update(websiteChanges)
          .set({
            status: 'applied',
            before,
            error: null,
            appliedBy: userId,
            appliedAt: new Date(),
            undoneBy: null,
            undoneAt: null,
          })
          .where(eq(websiteChanges.id, change.id));
      } catch (err) {
        this.logger.warn(
          `Website change ${change.id} failed: ${(err as Error).message}`,
        );
        await this.db
          .update(websiteChanges)
          .set({
            status: 'failed',
            error: (err as Error).message.slice(0, 500),
          })
          .where(eq(websiteChanges.id, change.id));
        if (err instanceof WebsiteApiError && err.kind === 'auth') {
          await this.failed(conn, err);
          break;
        }
      }
    }
    return this.db
      .select()
      .from(websiteChanges)
      .where(
        and(
          eq(websiteChanges.organizationId, organizationId),
          inArray(websiteChanges.id, ids),
        ),
      )
      .orderBy(desc(websiteChanges.appliedAt));
  }

  /**
   * G7.4: a new title and description for one page (from the Google numbers), made on the site
   * at once — clicking "make this change" after seeing both is the approval. Logged like any
   * other change, so it can be undone.
   */
  async applyForPage(
    organizationId: string,
    userId: string,
    url: string,
    values: Record<SeoField, string>,
  ) {
    const conn = await this.connectionRow(organizationId);
    if (!conn || conn.status !== 'connected') {
      throw new BadRequestException(
        'Connect your WordPress or Shopify website first (on the website check screen).',
      );
    }
    if (!sameHost(url, conn.siteUrl)) {
      throw new BadRequestException(
        `This page is not on the connected website (${conn.siteUrl}).`,
      );
    }
    const site = this.client(conn);
    let found: Awaited<ReturnType<SiteApi['findPage']>>;
    try {
      found = await site.findPage(url);
    } catch (err) {
      await this.failed(conn, err);
      throw new BadRequestException(
        `The website did not answer as expected: ${(err as Error).message}`,
      );
    }
    if ('reason' in found) {
      // The screen turns this into the reason in the owner's language.
      throw new BadRequestException(`manual:${found.reason}`);
    }
    const drafts = SEO_FIELDS.filter(
      (f) => values[f]?.trim() && (found.current[f] ?? '') !== values[f],
    ).map((field) => ({
      organizationId,
      connectionId: conn.id,
      checkId: null,
      platform: conn.platform,
      field,
      url,
      target: found.target,
      before: found.current[field],
      after: values[field].trim(),
    }));
    if (!drafts.length) return [];
    const rows = await this.db
      .insert(websiteChanges)
      .values(drafts)
      .returning({ id: websiteChanges.id });
    return this.apply(
      organizationId,
      userId,
      rows.map((r) => r.id),
    );
  }

  /** Puts back what was there, unless the field was changed again on the site since. */
  async undo(organizationId: string, userId: string, id: string) {
    const [change] = await this.db
      .select()
      .from(websiteChanges)
      .where(
        and(
          eq(websiteChanges.id, id),
          eq(websiteChanges.organizationId, organizationId),
        ),
      );
    if (!change) throw new NotFoundException('Change not found');
    if (change.status !== 'applied') {
      throw new BadRequestException('Only an applied change can be undone.');
    }
    const conn = await this.connectionRow(organizationId);
    if (!conn || conn.id !== change.connectionId) {
      throw new BadRequestException(
        'The website this change was made on is no longer connected.',
      );
    }
    const site = this.client(conn);
    try {
      // Rank Math is read from the live page, which a cache may still show as it was before.
      const now = (await this.read(site, change)) ?? '';
      if (now !== change.after && now !== (change.before ?? '')) {
        throw new ConflictException(
          'This was changed on the website since, so it was left as it is.',
        );
      }
      await this.write(site, change, change.before);
    } catch (err) {
      if (err instanceof ConflictException) throw err;
      await this.failed(conn, err);
      throw new BadRequestException(
        `Could not undo: ${(err as Error).message}`,
      );
    }
    const [saved] = await this.db
      .update(websiteChanges)
      .set({ status: 'undone', undoneBy: userId, undoneAt: new Date() })
      .where(eq(websiteChanges.id, change.id))
      .returning();
    return saved;
  }
}

/** A failure to reach the other site at all (DNS, refused, timeout, TLS), not an API answer. */
function isNetworkError(err: unknown): boolean {
  const e = err as {
    code?: string;
    message?: string;
    cause?: { code?: string };
  };
  const code = e?.code ?? e?.cause?.code ?? '';
  return (
    /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|CERT_|UNABLE_TO|DEPTH_ZERO|ERR_TLS)/.test(
      code,
    ) ||
    /getaddrinfo|timed? ?out|socket hang up|certificate|not a website address we can reach/i.test(
      e?.message ?? '',
    )
  );
}
