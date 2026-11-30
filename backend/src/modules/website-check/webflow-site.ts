import { safeRequest, type ApiResponse } from './safe-fetch.util.js';
import {
  WebsiteApiError,
  listInPages,
  plainText,
  plainTitle,
  type ArticleStatus,
  type DraftArticle,
  type DraftResult,
  type Found,
  type SeoField,
  type SiteApi,
  type SiteArticle,
} from './website-platforms.js';
import type {
  WebflowFieldMap,
  WebsiteConnectionSettings,
} from '../../core/database/schema/marketing_growth.js';

type WebflowSettings = NonNullable<WebsiteConnectionSettings['webflow']>;

/** Webflow's Data API (v2). Overridable in tests. */
export const webflowBase = () =>
  (process.env.WEBFLOW_API_BASE_URL || 'https://api.webflow.com').replace(
    /\/+$/,
    '',
  ) + '/v2';

export interface WebflowField {
  id?: string;
  slug: string;
  displayName?: string;
  type: string;
  isRequired?: boolean;
}

export interface WebflowCollection {
  id: string;
  displayName: string;
  slug: string;
  /** Filled in by `collection()` (the list has no fields). */
  fields?: WebflowField[];
}

const pick = (fields: WebflowField[], type: string, names: RegExp) =>
  fields.find((f) => f.type === type && names.test(f.slug)) ?? null;

/**
 * Which fields of a blog collection take what. Webflow's blog template has post-body (rich
 * text), post-summary, main-image; other collections are matched by type and name.
 */
export function mapWebflowFields(fields: WebflowField[]): {
  map: WebflowFieldMap | null;
  /** Required fields Leadhood can't fill (the owner makes them optional, or picks another collection). */
  unfilled: string[];
} {
  const body =
    pick(fields, 'RichText', /post-body|body|content|article/) ??
    fields.find((f) => f.type === 'RichText') ??
    null;
  if (!body) return { map: null, unfilled: [] };
  const map: WebflowFieldMap = { body: body.slug };
  const summary = pick(
    fields,
    'PlainText',
    /summary|excerpt|intro|description/,
  );
  const metaTitle = pick(fields, 'PlainText', /meta-title|seo-title/);
  const metaDescription = pick(
    fields,
    'PlainText',
    /meta-description|seo-description/,
  );
  if (summary && summary.slug !== metaDescription?.slug)
    map.summary = summary.slug;
  if (metaTitle) map.metaTitle = metaTitle.slug;
  if (metaDescription) map.metaDescription = metaDescription.slug;
  const image =
    pick(fields, 'Image', /main-image|cover|featured|hero|image/) ??
    pick(fields, 'Image', /thumbnail/);
  if (image) map.image = image.slug;
  const date = pick(fields, 'DateTime', /date|publish/);
  if (date) map.date = date.slug;
  const filled = new Set(['name', 'slug', ...Object.values(map)]);
  const unfilled = fields
    .filter((f) => f.isRequired && !filled.has(f.slug))
    .map((f) => f.displayName || f.slug);
  return { map, unfilled };
}

interface WebflowItem {
  id: string;
  isDraft?: boolean;
  isArchived?: boolean;
  lastPublished?: string | null;
  createdOn?: string;
  fieldData: Record<string, unknown>;
}

/**
 * G11.5: a Webflow site, for the blog: items in its blog collection, made, updated (the live
 * item directly when it is live), published, unpublished and brought in with a site API token.
 * Webflow can't schedule an item; the cover goes in the image field as an address Webflow copies.
 */
export class WebflowSite implements SiteApi {
  constructor(
    private readonly token: string,
    private readonly settings: WebflowSettings | null,
  ) {}

  private async call(
    path: string,
    opts: { method?: string; body?: unknown } = {},
  ): Promise<ApiResponse> {
    const res = await safeRequest(`${webflowBase()}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        authorization: `Bearer ${this.token}`,
        ...(opts.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401)
      throw new WebsiteApiError(
        'Webflow did not accept this API token. Make a new one in the site settings.',
        'auth',
      );
    if (res.status === 403)
      throw new WebsiteApiError(
        'This Webflow token may not do this. Give it CMS read and write and Sites read.',
        'auth',
      );
    return res;
  }

  private async ok<T>(
    path: string,
    what: string,
    opts: Parameters<WebflowSite['call']>[1] = {},
  ) {
    const res = await this.call(path, opts);
    if (res.status < 200 || res.status >= 300) {
      const body = res.json as {
        message?: string;
        details?: { message?: string }[];
      } | null;
      const detail = body?.details
        ?.map((d) => d.message)
        .filter(Boolean)
        .join('; ');
      throw new WebsiteApiError(
        `${what}: ${[body?.message, detail].filter(Boolean).join(' — ') || `HTTP ${res.status}`}`,
      );
    }
    return res.json as T;
  }

  private get s(): WebflowSettings {
    if (!this.settings)
      throw new WebsiteApiError(
        'Pick the Webflow blog collection first (connect again).',
      );
    return this.settings;
  }

  /** The site the token is for, and its CMS collections. */
  async sites(): Promise<{ id: string; displayName: string; url: string }[]> {
    const data = await this.ok<{
      sites?: {
        id: string;
        displayName?: string;
        shortName?: string;
        customDomains?: { url?: string }[];
      }[];
    }>('/sites', 'Reading the Webflow site');
    return (data.sites ?? []).map((s) => {
      const domain = s.customDomains?.find((d) => d.url)?.url;
      return {
        id: s.id,
        displayName: s.displayName || s.shortName || 'Webflow site',
        url: domain
          ? `https://${domain.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`
          : `https://${s.shortName}.webflow.io`,
      };
    });
  }

  async collections(siteId: string): Promise<WebflowCollection[]> {
    const data = await this.ok<{ collections?: WebflowCollection[] }>(
      `/sites/${encodeURIComponent(siteId)}/collections`,
      'Reading the CMS collections',
    );
    return data.collections ?? [];
  }

  async collection(id: string): Promise<WebflowCollection> {
    return this.ok<WebflowCollection>(
      `/collections/${encodeURIComponent(id)}`,
      'Reading the collection',
    );
  }

  private items(path = '') {
    return `/collections/${encodeURIComponent(this.s.collectionId)}/items${path}`;
  }

  private linkOf(slug: unknown) {
    return typeof slug === 'string' && slug
      ? `${this.s.siteUrl}/${this.s.collectionSlug}/${slug}`
      : null;
  }

  private async readItem(id: string): Promise<WebflowItem | null> {
    if (!/^[0-9a-f]{24}$/i.test(id)) return null;
    const res = await this.call(this.items(`/${id}`));
    if (res.status === 404) return null;
    if (res.status !== 200)
      throw new WebsiteApiError(`Reading the item: HTTP ${res.status}`);
    return res.json as WebflowItem;
  }

  /** Whether the item is on the live site (its live copy exists). */
  private async liveItem(id: string): Promise<WebflowItem | null> {
    const res = await this.call(this.items(`/${id}/live`));
    if (res.status === 404) return null;
    if (res.status !== 200)
      throw new WebsiteApiError(`Reading the live item: HTTP ${res.status}`);
    return res.json as WebflowItem;
  }

  async createDraftArticle(article: DraftArticle): Promise<DraftResult> {
    const { fields } = this.s;
    const warnings: string[] = [];
    const existing = article.existingId
      ? await this.readItem(article.existingId)
      : null;
    const live = existing ? await this.liveItem(existing.id) : null;
    const seo = article.seo ?? {};
    const fieldData: Record<string, unknown> = {
      name: article.title.slice(0, 256),
    };
    if (article.slug) fieldData.slug = article.slug.slice(0, 256);
    if (!(article.keepText && existing)) fieldData[fields.body] = article.html;
    if (fields.summary && article.excerpt)
      fieldData[fields.summary] = article.excerpt;
    if (fields.image && article.imageUrl)
      fieldData[fields.image] = {
        url: article.imageUrl,
        alt: article.imageAlt ?? '',
      };
    if (fields.date && !existing)
      fieldData[fields.date] = new Date().toISOString();
    const seoSent: string[] = [];
    if (fields.metaTitle && seo.title) {
      fieldData[fields.metaTitle] = plainTitle(
        seo.title,
        article.title,
        article.siteName ?? '',
      );
      seoSent.push('title');
    }
    if (fields.metaDescription && seo.description) {
      fieldData[fields.metaDescription] = seo.description;
      seoSent.push('description');
    }
    if (
      (seo.title && !fields.metaTitle) ||
      (seo.description && !fields.metaDescription)
    )
      warnings.push(
        "The blog collection has no SEO title / description fields, so Webflow's page settings decide them.",
      );
    if (seo.canonical || seo.focusKeyphrase || seo.noindex)
      warnings.push(
        'Webflow sets the canonical address and indexing in its page settings; the focus keyphrase stays in Leadhood.',
      );
    const wantLive = article.publish?.mode === 'publish';
    const later =
      article.publish?.at &&
      Date.parse(article.publish.at) > Date.now() + 60_000;
    if (wantLive && later)
      warnings.push(
        "Webflow can't schedule a post through its API: it is saved as a draft there. Publish it in Webflow at the time.",
      );
    let item: WebflowItem;
    if (existing && live && !(wantLive && later)) {
      // A live post: change the live item directly (its staged copy follows).
      item = await this.ok<WebflowItem>(
        this.items(`/${existing.id}/live`),
        'Updating the live post',
        {
          method: 'PATCH',
          body: { isDraft: false, fieldData },
        },
      );
    } else if (existing) {
      item = await this.ok<WebflowItem>(
        this.items(`/${existing.id}`),
        'Updating the post',
        {
          method: 'PATCH',
          body: { fieldData },
        },
      );
    } else {
      item = await this.ok<WebflowItem>(this.items(), 'Saving the post', {
        method: 'POST',
        body: { isArchived: false, isDraft: true, fieldData },
      });
    }
    let published = Boolean(live);
    if (wantLive && !later && !live) {
      await this.ok(this.items('/publish'), 'Publishing the post', {
        method: 'POST',
        body: { itemIds: [item.id] },
      });
      published = true;
    }
    return {
      id: item.id,
      editUrl: `https://webflow.com/dashboard/sites/${this.s.siteId}/cms`,
      updated: Boolean(existing),
      published,
      scheduled: false,
      link: published
        ? this.linkOf(item.fieldData?.slug ?? article.slug)
        : null,
      seoSent,
      media: {},
      photosUploaded: 0,
      featuredImage: Boolean(fields.image && article.imageUrl),
      warnings,
    };
  }

  async articleStatus(id: string): Promise<ArticleStatus | null> {
    const item = await this.readItem(id);
    if (!item || item.isArchived) return null;
    const live = await this.liveItem(id);
    return {
      published: Boolean(live),
      link: live ? this.linkOf(live.fieldData?.slug) : null,
    };
  }

  async unpublishArticle(id: string): Promise<boolean> {
    if (!(await this.readItem(id))) return false;
    if (!(await this.liveItem(id))) return true;
    const res = await this.call(this.items(`/${id}/live`), {
      method: 'DELETE',
    });
    if (res.status >= 300 && res.status !== 404)
      throw new WebsiteApiError(`Unpublishing the post: HTTP ${res.status}`);
    return true;
  }

  async listArticles(max: number): Promise<SiteArticle[]> {
    const live = await this.listItems(max, '/live', false);
    // G11.5: drafts are only in the staged list (it also holds the live items' staged copies).
    const seen = new Set(live.map((a) => a.externalId));
    const drafts = live.length < max ? await this.listItems(max, '', true) : [];
    return [...live, ...drafts.filter((a) => !seen.has(a.externalId))].slice(
      0,
      max,
    );
  }

  private listItems(max: number, path: string, draftsOnly: boolean) {
    const { fields } = this.s;
    return listInPages(
      max,
      0,
      async (offset, size) => {
        const data = await this.ok<{
          items?: WebflowItem[];
          pagination?: { total?: number };
        }>(
          this.items(`${path}?limit=${size}&offset=${offset}`),
          'Reading the posts',
        );
        const rows: SiteArticle[] = [];
        for (const item of data.items ?? []) {
          if (draftsOnly && !item.isDraft) continue;
          const f = item.fieldData ?? {};
          const image = fields.image
            ? (f[fields.image] as { url?: string; alt?: string } | undefined)
            : undefined;
          const str = (k?: string) =>
            k && typeof f[k] === 'string' ? f[k] : '';
          rows.push({
            externalId: item.id,
            title: str('name'),
            html: str(fields.body),
            excerpt: plainText(str(fields.summary)) || null,
            slug: str('slug'),
            link: draftsOnly ? null : this.linkOf(f.slug),
            editUrl: `https://webflow.com/dashboard/sites/${this.s.siteId}/cms`,
            scheduled: false,
            draft: draftsOnly,
            publishedAt: draftsOnly
              ? null
              : str(fields.date) ||
                item.lastPublished ||
                item.createdOn ||
                null,
            tags: [],
            category: null,
            cover: image?.url
              ? { url: image.url, alt: image.alt ?? '', mediaId: null }
              : null,
            seoDescription: str(fields.metaDescription).trim() || null,
          });
        }
        // Move on by what came back (Webflow may return fewer than asked).
        const got = (data.items ?? []).length;
        const next = offset + got;
        return {
          rows,
          next: !got || next >= (data.pagination?.total ?? 0) ? null : next,
        };
      },
      { skip: (offset) => offset + 1 },
    );
  }

  // Page and photo fixes (website check) are for WordPress and Shopify.
  findPage(): Promise<Found<Record<SeoField, string | null>>> {
    return Promise.resolve({ reason: 'blog_only' });
  }
  findImage(): Promise<Found<string | null>> {
    return Promise.resolve({ reason: 'blog_only' });
  }
  readSeo(): Promise<Record<SeoField, string | null>> {
    return Promise.reject(
      new WebsiteApiError('Webflow is connected for the blog only.'),
    );
  }
  writeSeo(): Promise<void> {
    return Promise.reject(
      new WebsiteApiError('Webflow is connected for the blog only.'),
    );
  }
  readAlt(): Promise<string | null> {
    return Promise.reject(
      new WebsiteApiError('Webflow is connected for the blog only.'),
    );
  }
  writeAlt(): Promise<void> {
    return Promise.reject(
      new WebsiteApiError('Webflow is connected for the blog only.'),
    );
  }
}
