import { createHmac, randomBytes } from 'node:crypto';
import { safeRequest, type ApiResponse } from './safe-fetch.util.js';
import {
  WebsiteApiError,
  escapeAttr,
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
  type SiteTarget,
} from './website-platforms.js';

/** Ghost's Admin API version Leadhood speaks (Ghost 5 and later). */
const ACCEPT_VERSION = 'v5.0';

const b64url = (v: Buffer | string) =>
  Buffer.from(v)
    .toString('base64')
    .replace(/=+$/, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

/**
 * Ghost's Admin API token: an HS256 JWT signed with the Admin API key's secret (hex), valid at
 * most 5 minutes, audience /admin/ (docs.ghost.org/admin-api, "Token Authentication").
 */
export function ghostToken(adminKey: string, now = Date.now()): string {
  const [id, secret] = adminKey.trim().split(':');
  if (!id || !secret || !/^[0-9a-f]+$/i.test(secret))
    throw new WebsiteApiError(
      'That is not a Ghost Admin API key (it looks like 1a2b…:3c4d…).',
      'auth',
    );
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: id }));
  const payload = b64url(
    JSON.stringify({ iat, exp: iat + 300, aud: '/admin/' }),
  );
  const signature = b64url(
    createHmac('sha256', Buffer.from(secret, 'hex'))
      .update(`${header}.${payload}`)
      .digest(),
  );
  return `${header}.${payload}.${signature}`;
}

/** "https://blog.example.com/" or "…/ghost/" → the Admin API root. */
export function ghostApiRoot(siteUrl: string): string {
  const u = new URL(siteUrl);
  const base = u.pathname.replace(/\/ghost(\/.*)?$/, '').replace(/\/+$/, '');
  return `${u.origin}${base}/ghost/api/admin`;
}

export interface GhostInfo {
  title: string;
  url: string;
  version: string | null;
}

interface GhostPost {
  id: string;
  uuid?: string;
  title: string;
  slug: string;
  html?: string | null;
  status: 'draft' | 'published' | 'scheduled' | 'sent';
  url?: string;
  updated_at: string;
  published_at?: string | null;
  custom_excerpt?: string | null;
  excerpt?: string | null;
  feature_image?: string | null;
  feature_image_alt?: string | null;
  meta_description?: string | null;
  tags?: { name: string }[];
}

/**
 * G11.5: a Ghost site, for the blog: posts made, updated, scheduled, unpublished and brought in
 * through the Admin API with a custom integration's Admin API key. Photos go into Ghost's
 * image library; the cover becomes the feature image. Page and photo fixes are not offered.
 */
export class GhostSite implements SiteApi {
  constructor(
    /** …/ghost/api/admin */
    private readonly root: string,
    private readonly adminKey: string,
  ) {}

  private async call(
    path: string,
    opts: {
      method?: string;
      body?: unknown;
      raw?: Buffer;
      contentType?: string;
    } = {},
  ): Promise<ApiResponse> {
    const res = await safeRequest(`${this.root}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        authorization: `Ghost ${ghostToken(this.adminKey)}`,
        'accept-version': ACCEPT_VERSION,
        ...(opts.body !== undefined || opts.raw
          ? { 'content-type': opts.contentType ?? 'application/json' }
          : {}),
      },
      body:
        opts.raw ??
        (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
      timeoutMs: opts.raw ? 60_000 : 15_000,
    });
    if (res.status === 401 || res.status === 403)
      throw new WebsiteApiError(
        'Ghost did not accept this Admin API key. Make a new one under Settings → Integrations.',
        'auth',
      );
    return res;
  }

  private async ok<T>(
    path: string,
    what: string,
    opts: Parameters<GhostSite['call']>[1] = {},
  ) {
    const res = await this.call(path, opts);
    if (res.status < 200 || res.status >= 300) {
      const errors = (
        res.json as { errors?: { message?: string; context?: string }[] } | null
      )?.errors;
      const message = errors
        ?.map((e) => e.context || e.message)
        .filter(Boolean)
        .join('; ');
      throw new WebsiteApiError(`${what}: ${message || `HTTP ${res.status}`}`);
    }
    return res.json as T;
  }

  async verify(): Promise<GhostInfo> {
    const data = await this.ok<{
      site?: { title?: string; url?: string; version?: string };
    }>('/site/', 'Reading the Ghost site');
    // The site endpoint is open; a post list proves the key may manage content.
    await this.ok('/posts/?limit=1&fields=id', 'Reading the posts');
    return {
      title: data.site?.title || 'Ghost',
      url: (data.site?.url || '').replace(/\/+$/, ''),
      version: data.site?.version ?? null,
    };
  }

  private async readPost(id: string): Promise<GhostPost | null> {
    if (!/^[0-9a-f]{24}$/i.test(id)) return null;
    const res = await this.call(
      `/posts/${id}/?fields=id,status,url,updated_at,slug,title`,
    );
    if (res.status === 404) return null;
    if (res.status !== 200)
      throw new WebsiteApiError(`Reading the post: HTTP ${res.status}`);
    return (res.json as { posts?: GhostPost[] } | null)?.posts?.[0] ?? null;
  }

  /** One photo into Ghost's image library; its public address. */
  private async upload(m: DraftArticle['media'][number]): Promise<string> {
    const boundary = `----ventaiq${randomBytes(8).toString('hex')}`;
    const name =
      m.fileName.replace(/[^\w.-]+/g, '-').slice(0, 100) || 'photo.jpg';
    const raw = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${m.mimeType}\r\n\r\n`,
      ),
      m.bytes,
      Buffer.from(
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="ref"\r\n\r\n${m.key}\r\n--${boundary}--\r\n`,
      ),
    ]);
    const out = await this.ok<{ images?: { url?: string }[] }>(
      '/images/upload/',
      'Uploading a photo',
      {
        method: 'POST',
        raw,
        contentType: `multipart/form-data; boundary=${boundary}`,
      },
    );
    const url = out.images?.[0]?.url;
    if (!url) throw new WebsiteApiError('Ghost did not return the photo');
    return url;
  }

  async createDraftArticle(article: DraftArticle): Promise<DraftResult> {
    const warnings: string[] = [];
    const existing = article.existingId
      ? await this.readPost(article.existingId)
      : null;
    let html = article.html;
    let featureImage: string | null = null;
    let uploaded = 0;
    const media: Record<string, { id: number; url: string }> = {};
    for (const m of article.media) {
      let url = (existing && article.knownMedia?.[m.key]?.url) || null;
      if (!url) {
        try {
          url = await this.upload(m);
          uploaded += 1;
        } catch (err) {
          if (err instanceof WebsiteApiError && err.kind === 'auth') throw err;
          warnings.push(
            `A photo (${m.fileName}) could not be uploaded, so it stays linked from Leadhood.`,
          );
          continue;
        }
      }
      media[m.key] = { id: 0, url };
      if (m.featured) featureImage = url;
      if (m.src)
        html = html
          .split(`src="${escapeAttr(m.src)}"`)
          .join(`src="${escapeAttr(url)}"`);
    }
    // Ghost has no categories: the category goes as the first tag.
    const tags = [
      ...new Set([
        ...(article.category ? [article.category] : []),
        ...article.tags,
      ]),
    ]
      .slice(0, 10)
      .map((name) => ({ name }));
    const seo = article.seo ?? {};
    const later =
      article.publish?.at &&
      Date.parse(article.publish.at) > Date.now() + 60_000
        ? new Date(article.publish.at).toISOString()
        : null;
    const status =
      article.publish?.mode === 'publish'
        ? later
          ? { status: 'scheduled', published_at: later }
          : { status: 'published' }
        : existing
          ? {}
          : { status: 'draft' };
    const seoSent: string[] = [];
    const fields: Record<string, unknown> = {
      title: article.title,
      ...(article.keepText && existing ? {} : { html }),
      ...(article.slug ? { slug: article.slug } : {}),
      ...(article.excerpt
        ? { custom_excerpt: article.excerpt.slice(0, 300) }
        : {}),
      tags,
      ...(featureImage
        ? {
            feature_image: featureImage,
            feature_image_alt: (article.imageAlt ?? '').slice(0, 191),
          }
        : article.imageUrl && !existing
          ? {
              feature_image: article.imageUrl,
              feature_image_alt: (article.imageAlt ?? '').slice(0, 191),
            }
          : {}),
    };
    const seoField = (
      label: string,
      key: string,
      value: string | null | undefined,
      max: number,
    ) => {
      if (!value) return;
      fields[key] = value.slice(0, max);
      seoSent.push(label);
    };
    seoField(
      'title',
      'meta_title',
      seo.title
        ? plainTitle(seo.title, article.title, article.siteName ?? '')
        : null,
      300,
    );
    seoField('description', 'meta_description', seo.description, 500);
    seoField('canonical', 'canonical_url', seo.canonical, 2000);
    seoField('ogTitle', 'og_title', seo.ogTitle, 300);
    seoField('ogDescription', 'og_description', seo.ogDescription, 500);
    if (seo.focusKeyphrase || seo.noindex)
      warnings.push(
        'Ghost has no place for a focus keyphrase or noindex on a post, so those stay in Leadhood.',
      );
    const out = existing
      ? await this.ok<{ posts: GhostPost[] }>(
          `/posts/${existing.id}/?source=html`,
          'Updating the post',
          {
            method: 'PUT',
            body: {
              posts: [
                { ...fields, ...status, updated_at: existing.updated_at },
              ],
            },
          },
        )
      : await this.ok<{ posts: GhostPost[] }>(
          '/posts/?source=html',
          'Saving the post',
          {
            method: 'POST',
            body: { posts: [{ ...status, ...fields }] },
          },
        );
    const post = out.posts?.[0];
    if (!post?.id) throw new WebsiteApiError('Ghost did not return the post');
    const admin = this.root.replace(/\/api\/admin$/, '');
    return {
      id: post.id,
      editUrl: `${admin}/#/editor/post/${post.id}`,
      updated: Boolean(existing),
      published: post.status === 'published',
      scheduled: post.status === 'scheduled',
      link: post.status === 'published' ? (post.url ?? null) : null,
      seoSent,
      media,
      photosUploaded: uploaded,
      featuredImage: Boolean(featureImage || fields.feature_image),
      warnings,
    };
  }

  async articleStatus(id: string): Promise<ArticleStatus | null> {
    const post = await this.readPost(id);
    if (!post) return null;
    return {
      published: post.status === 'published',
      link: post.status === 'published' ? (post.url ?? null) : null,
    };
  }

  async unpublishArticle(id: string): Promise<boolean> {
    const post = await this.readPost(id);
    if (!post) return false;
    await this.ok(`/posts/${id}/`, 'Unpublishing the post', {
      method: 'PUT',
      body: { posts: [{ status: 'draft', updated_at: post.updated_at }] },
    });
    return true;
  }

  async listArticles(max: number): Promise<SiteArticle[]> {
    const admin = this.root.replace(/\/api\/admin$/, '');
    // Page paging; the size only halves, so the offset stays a whole number of pages.
    return listInPages(
      max,
      0,
      async (offset, size) => {
        const page = Math.floor(offset / size) + 1;
        const data = await this.ok<{
          posts: GhostPost[];
          meta?: { pagination?: { next?: number | null } };
        }>(
          `/posts/?limit=${size}&page=${page}&formats=html&include=tags&order=${encodeURIComponent('published_at desc')}&filter=${encodeURIComponent('status:[published,scheduled,draft]')}`,
          'Reading the posts',
        );
        const rows = (data.posts ?? []).map((p): SiteArticle => ({
          externalId: p.id,
          title: p.title,
          html: p.html ?? '',
          excerpt: plainText(p.custom_excerpt) || null,
          slug: p.slug,
          link: p.status === 'published' ? (p.url ?? null) : null,
          editUrl: `${admin}/#/editor/post/${p.id}`,
          scheduled: p.status === 'scheduled',
          draft: p.status === 'draft',
          publishedAt: p.published_at ?? null,
          tags: (p.tags ?? [])
            .map((t) => t.name)
            .filter((n) => n && !n.startsWith('#')),
          category: null,
          cover: p.feature_image
            ? {
                url: p.feature_image,
                alt: p.feature_image_alt ?? '',
                mediaId: null,
              }
            : null,
          seoDescription: p.meta_description?.trim() || null,
        }));
        return {
          rows,
          next: data.meta?.pagination?.next ? page * size : null,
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
  readSeo(_t: SiteTarget): Promise<Record<SeoField, string | null>> {
    return Promise.reject(
      new WebsiteApiError('Ghost is connected for the blog only.'),
    );
  }
  writeSeo(): Promise<void> {
    return Promise.reject(
      new WebsiteApiError('Ghost is connected for the blog only.'),
    );
  }
  readAlt(): Promise<string | null> {
    return Promise.reject(
      new WebsiteApiError('Ghost is connected for the blog only.'),
    );
  }
  writeAlt(): Promise<void> {
    return Promise.reject(
      new WebsiteApiError('Ghost is connected for the blog only.'),
    );
  }
}
