import * as cheerio from 'cheerio';
import { extractPage } from './page-extract.util.js';
import {
  isTooLarge,
  safeFetch,
  safeRequest,
  type ApiResponse,
} from './safe-fetch.util.js';

/**
 * G7.3: the two kinds of website Leadhood can change for the business — WordPress (REST API with
 * an Application Password; SEO fields through Rank Math, or Yoast when its fields are opened to
 * the API) and Shopify (Admin GraphQL API with a custom-app token). Each finds the page or image
 * a fix is for, reads what is there now, and writes the new value (or the old one, for undo).
 */

export type SeoField = 'title' | 'description';

export interface SiteTarget {
  type: string;
  id: string;
  label: string;
}

/** Why a fix has to be pasted in by hand. Shown to the owner in plain words. */
export type ManualReason =
  | 'not_found'
  | 'home_settings'
  | 'no_seo_plugin'
  | 'yoast_locked'
  | 'shopify_home'
  | 'unsupported_page'
  | 'image_not_found'
  /** G11.5: Ghost, Webflow, Blogger are connected for the blog only (no page/photo fixes). */
  | 'blog_only';

export type Found<T> =
  { target: SiteTarget; current: T } | { reason: ManualReason };

export interface SiteApi {
  findPage(url: string): Promise<Found<Record<SeoField, string | null>>>;
  writeSeo(
    target: SiteTarget,
    field: SeoField,
    value: string | null,
  ): Promise<void>;
  readSeo(
    target: SiteTarget,
    url: string,
  ): Promise<Record<SeoField, string | null>>;
  findImage(src: string): Promise<Found<string | null>>;
  readAlt(target: SiteTarget): Promise<string | null>;
  writeAlt(target: SiteTarget, value: string | null): Promise<void>;
  /**
   * G9.7: a blog article saved as a draft; the owner publishes it on their own site.
   * G10.6: with its SEO fields, slug, category and tags; sent again, it updates the same article.
   */
  createDraftArticle(article: DraftArticle): Promise<DraftResult>;
  /** G10.6: whether an article sent before is still there, and whether it was published. */
  articleStatus(id: string): Promise<ArticleStatus | null>;
  /** G11.4: takes a published article off the site (back to a draft); false when it is gone. */
  unpublishArticle(id: string): Promise<boolean>;
  /** G11.5: the articles already live (or scheduled) on the site, newest first. */
  listArticles(max: number): Promise<SiteArticle[]>;
}

/** G11.5: an article already on the business's site, to bring into Leadhood. */
export interface SiteArticle {
  externalId: string;
  title: string;
  /** As the site shows it (rendered HTML); Leadhood cleans it on import. */
  html: string;
  excerpt: string | null;
  slug: string;
  link: string | null;
  editUrl: string | null;
  /** Set to go live later there. */
  scheduled: boolean;
  /** G11.5: a draft there (comes in as a draft; publishing it here publishes that post). */
  draft?: boolean;
  publishedAt: string | null;
  tags: string[];
  category: string | null;
  /** The featured image; mediaId is its WordPress media id (so it is not uploaded again). */
  cover: { url: string; alt: string; mediaId: number | null } | null;
  /** The SEO description set on the site (Yoast / Shopify), when the API shows it. */
  seoDescription: string | null;
}

/** Text from HTML or entity-encoded text ("Granite &#8217;s care" → "Granite ’s care"). */
export function plainText(html: string | null | undefined): string {
  if (!html) return '';
  return cheerio
    .load(`<div>${html}</div>`)('div')
    .first()
    .text()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ArticleStatus {
  published: boolean;
  link: string | null;
}

/** G10.6: the post's SEO settings, as Leadhood keeps them. */
export interface ArticleSeo {
  /** A title template (%title% %sep% %site% %excerpt%) or plain text; empty = the site's default. */
  title?: string | null;
  description?: string | null;
  focusKeyphrase?: string | null;
  canonical?: string | null;
  ogTitle?: string | null;
  ogDescription?: string | null;
  noindex?: boolean;
  nofollow?: boolean;
}

/** Leadhood's title variables in the SEO plugin's own words, so the site fills them in. */
export function pluginTitle(
  template: string,
  title: string,
  plugin: 'rankmath' | 'yoast',
): string {
  const v = (name: string) =>
    plugin === 'yoast' ? `%%${name}%%` : `%${name}%`;
  return template
    .replace(/%title%/g, title)
    .replace(/%site%/g, v('sitename'))
    .replace(/%sep%/g, v('sep'))
    .replace(/%excerpt%/g, v('excerpt'))
    .replace(/\s+/g, ' ')
    .trim();
}

/** The same title with the variables filled in (Shopify has none). */
export function plainTitle(template: string, title: string, site: string) {
  return template
    .replace(/%title%/g, title)
    .replace(/%site%/g, site)
    .replace(/%sep%/g, '|')
    .replace(/%excerpt%/g, '')
    .replace(/\s*\|\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A photo to put in the site's own media library (G10.1). src = where it is in the text. */
export interface ArticleMedia {
  /** Which photo this is (the library photo, or cover), to find it again next time. */
  key: string;
  src: string | null;
  bytes: Buffer;
  mimeType: string;
  fileName: string;
  alt: string;
  title: string;
  caption: string;
  description: string;
  /** The cover: WordPress featured image. */
  featured: boolean;
}

export interface DraftResult {
  id: string;
  editUrl: string | null;
  /** G10.6: an article sent before was updated (not a new one). */
  updated: boolean;
  /** G10.6: it is published on the site (sending again then updates the live article). */
  published: boolean;
  /** G11.4: set to go live there at a later time. */
  scheduled?: boolean;
  link: string | null;
  /** G10.6: which SEO fields went over, e.g. ['title', 'description', 'keyphrase']. */
  seoSent: string[];
  /** G10.6: photos now in the site's media library, so they are not uploaded again. */
  media: Record<string, { id: number; url: string }>;
  photosUploaded: number;
  featuredImage: boolean;
  /** Things that didn't go over, in plain words. */
  warnings: string[];
}

export interface DraftArticle {
  /** Photos to upload with the article (WordPress); empty = text only. */
  media: ArticleMedia[];
  title: string;
  /** Cleaned HTML (the Leadhood blog's allow-list). */
  html: string;
  excerpt: string | null;
  author: string | null;
  tags: string[];
  imageUrl: string | null;
  imageAlt: string | null;
  /** G10.6 */
  slug?: string;
  category?: string | null;
  seo?: ArticleSeo;
  /** The business's name, for %site% where the site has no variables (Shopify). */
  siteName?: string;
  /** The article sent before to this site: it is updated instead of making a new one. */
  existingId?: string | null;
  /**
   * G11.4: publish it there too (now, or at `at`), instead of leaving a draft. Sending again
   * with 'draft' keeps whatever status it has there.
   */
  publish?: { mode: 'draft' | 'publish'; at?: string | null };
  /** Photos uploaded before (key → media), not uploaded again. */
  knownMedia?: Record<string, { id: number; url: string }>;
  /**
   * G11.5: leave the article's text on the site as it is (an imported post whose text was not
   * changed in Leadhood: the site's own layout stays). Title, SEO, tags still go.
   */
  keepText?: boolean;
}

/** WordPress refused a photo upload: the user may not upload files (G10.1). */
export class NoUploadError extends Error {
  constructor() {
    super(
      'This WordPress user may not upload photos (it needs the Editor or Administrator role), so photos stay linked from Leadhood and there is no featured image.',
    );
  }
}

/** 'auth' = the site refused the login (reconnect); 'api' = anything else. */
export class WebsiteApiError extends Error {
  constructor(
    message: string,
    readonly kind: 'auth' | 'api' = 'api',
  ) {
    super(message);
  }
}

/** WordPress returns names HTML-escaped ("Tiles &amp; Stone"). */
const decodeEntities = (v: string) =>
  v
    .replace(/&#0?38;|&amp;/g, '&')
    .replace(/&#0?39;|&#8217;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

export const escapeAttr = (v: string) =>
  v
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const empty = (v: unknown) =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

/** Same page whatever the protocol, www or trailing slash. */
export function samePage(a: string, b: string): boolean {
  const norm = (u: string) => {
    try {
      const url = new URL(u);
      return `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}${url.search}`.toLowerCase();
    } catch {
      return u;
    }
  };
  return norm(a) === norm(b);
}

export function sameHost(a: string, b: string): boolean {
  try {
    const host = (u: string) =>
      new URL(/^https?:\/\//.test(u) ? u : `https://${u}`).hostname
        .replace(/^www\./, '')
        .toLowerCase();
    return host(a) === host(b);
  } catch {
    return false;
  }
}

/** "statuario-slab-800x600.jpg" and "statuario-slab-scaled.jpg" are the same photo. */
export function imageKey(src: string): string {
  let name = '';
  try {
    name = decodeURIComponent(new URL(src).pathname.split('/').pop() ?? '');
  } catch {
    name = src.split('/').pop() ?? '';
  }
  return name
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/(-\d+x\d+|-scaled|_\d+x\d*|@\dx)+$/i, '')
    .toLowerCase();
}

function failure(res: ApiResponse, what: string): WebsiteApiError {
  const message =
    (res.json &&
    typeof res.json === 'object' &&
    'message' in res.json &&
    typeof res.json.message === 'string'
      ? res.json.message
      : '') || `${what} failed (HTTP ${res.status})`;
  return new WebsiteApiError(
    message.replace(/<[^>]+>/g, '').slice(0, 300),
    res.status === 401 ? 'auth' : 'api',
  );
}

/** First page size when bringing posts in; halved while a page is too big to read. */
export const LIST_PAGE_SIZE = 32;

/**
 * Reads a site's posts page by page. Posts made with page builders can be heavy, so a page
 * too big to read is asked for again at half the size; a single post still too big is
 * skipped when the platform can move past it (`skip`), else it is reported plainly.
 * `read(cursor, size)` returns the posts and the cursor of the next page (null at the end).
 */
export async function listInPages<C>(
  max: number,
  start: C,
  read: (
    cursor: C,
    size: number,
  ) => Promise<{ rows: SiteArticle[]; next: C | null }>,
  opts: { skip?: (cursor: C) => C; size?: number } = {},
): Promise<SiteArticle[]> {
  const out: SiteArticle[] = [];
  let size = opts.size ?? LIST_PAGE_SIZE;
  let cursor: C | null = start;
  for (
    let round = 0;
    cursor !== null && out.length < max && round < 400;
    round++
  ) {
    let page: { rows: SiteArticle[]; next: C | null };
    try {
      page = await read(cursor, size);
    } catch (err) {
      if (!isTooLarge(err)) throw err;
      if (size > 1) {
        size = Math.floor(size / 2);
        continue;
      }
      if (!opts.skip)
        throw new WebsiteApiError(
          'A post on your website is too large to bring in (over 8 MB).',
        );
      cursor = opts.skip(cursor);
      continue;
    }
    out.push(...page.rows);
    cursor = page.next;
  }
  return out.slice(0, max);
}

/* ------------------------------------------------------------------ WordPress */

/** The REST root a WordPress site advertises in its pages (pretty or ?rest_route= style). */
export function wordpressRestRoot(
  html: string | null,
  siteUrl: string,
): string {
  const m = html?.match(/<link[^>]+rel=["']https:\/\/api\.w\.org\/["'][^>]*>/i);
  const href = m?.[0].match(/href=["']([^"']+)["']/i)?.[1];
  if (href) {
    try {
      return new URL(href.replace(/&amp;/g, '&'), siteUrl).toString();
    } catch {
      // fall through
    }
  }
  return new URL('/wp-json/', siteUrl).toString();
}

/** A REST path under the root, for both URL styles. */
export function restUrl(
  root: string,
  path: string,
  query: Record<string, string | number> = {},
): string {
  const url = new URL(root);
  if (url.searchParams.has('rest_route')) {
    url.searchParams.set('rest_route', path);
  } else {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
  }
  for (const [k, v] of Object.entries(query))
    url.searchParams.set(k, String(v));
  return url.toString();
}

/** The wp-admin edit screen of a post, from the REST root (…/wp-json or …/?rest_route=). */
export function wordpressEditUrl(root: string, id: number): string | null {
  try {
    const u = new URL(root);
    const base = u.pathname.replace(/\/wp-json\/?$/, '').replace(/\/+$/, '');
    return `${u.origin}${base}/wp-admin/post.php?post=${id}&action=edit`;
  } catch {
    return null;
  }
}

export interface WordPressInfo {
  name: string;
  home: string;
  seoPlugin: 'rankmath' | 'yoast' | null;
  canEdit: boolean;
  canUpload: boolean;
}

const WP_TYPES = ['pages', 'posts', 'product'];

export class WordPressSite implements SiteApi {
  constructor(
    private readonly root: string,
    private readonly user: string,
    private readonly password: string,
    private readonly seoPlugin: 'rankmath' | 'yoast' | null,
  ) {}

  private async call(
    path: string,
    opts: {
      method?: string;
      body?: unknown;
      query?: Record<string, string | number>;
    } = {},
  ) {
    const res = await safeRequest(restUrl(this.root, path, opts.query), {
      method: opts.method ?? 'GET',
      headers: {
        authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
        ...(opts.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    // A refused login is the same on every call: the password was revoked or changed.
    if (res.status === 401) {
      throw new WebsiteApiError(
        'WordPress did not accept this user name and application password.',
        'auth',
      );
    }
    return res;
  }

  private async ok(
    path: string,
    what: string,
    opts: Parameters<WordPressSite['call']>[1] = {},
  ) {
    const res = await this.call(path, opts);
    if (res.status < 200 || res.status >= 300) throw failure(res, what);
    return res.json;
  }

  /**
   * G9.7 + G10.1 + G10.6: a draft post (never published here). Its photos go into the WordPress
   * media library with alt text, title, caption and description; the cover becomes the featured
   * image, and the text points at the WordPress copies. The slug, category and tags go with it,
   * and the SEO fields go into Rank Math or Yoast. Sent again, the same post is updated (and
   * keeps whatever status it has there).
   */
  async createDraftArticle(article: DraftArticle): Promise<DraftResult> {
    const warnings: string[] = [];
    const existing = article.existingId
      ? await this.articleStatus(article.existingId)
      : null;
    let html = article.html;
    let featured: number | null = null;
    let uploaded = 0;
    const media: Record<string, { id: number; url: string }> = {};
    let uploadsBlocked = false;
    for (const m of article.media) {
      let item: { id: number; url: string } | null =
        (existing && article.knownMedia?.[m.key]) || null;
      if (!item && !uploadsBlocked) {
        try {
          item = await this.uploadMedia(m);
          uploaded += 1;
        } catch (err) {
          if (err instanceof WebsiteApiError && err.kind === 'auth') throw err;
          if (err instanceof NoUploadError) {
            warnings.push(err.message);
            uploadsBlocked = true;
          } else {
            warnings.push(
              `A photo (${m.fileName}) could not be uploaded, so it stays linked from Leadhood.`,
            );
          }
        }
      }
      if (!item) continue;
      media[m.key] = item;
      if (m.featured) featured = item.id;
      if (m.src) {
        html = html
          .split(`src="${escapeAttr(m.src)}"`)
          .join(`src="${escapeAttr(item.url)}"`);
      }
    }
    const tags = await this.terms('tags', article.tags, warnings);
    const categories = article.category
      ? await this.terms('categories', [article.category], warnings)
      : [];
    const body = {
      title: article.title,
      ...(article.keepText && existing ? {} : { content: html }),
      ...(article.slug ? { slug: article.slug } : {}),
      ...(article.excerpt ? { excerpt: article.excerpt } : {}),
      ...(featured ? { featured_media: featured } : {}),
      ...(tags.length ? { tags } : {}),
      ...(categories.length ? { categories } : {}),
    };
    // G11.4: published (or scheduled) there when asked; else a new post is a draft and an
    // existing one keeps its status.
    const later =
      article.publish?.at &&
      Date.parse(article.publish.at) > Date.now() + 60_000
        ? new Date(article.publish.at).toISOString()
        : null;
    const status =
      article.publish?.mode === 'publish'
        ? later
          ? { status: 'future', date_gmt: later.slice(0, 19) }
          : { status: 'publish' }
        : existing
          ? {}
          : { status: 'draft' };
    const out = (
      existing
        ? await this.ok(
            `/wp/v2/posts/${article.existingId}`,
            'Updating the post',
            { method: 'POST', body: { ...body, ...status } },
          )
        : await this.ok('/wp/v2/posts', 'Saving the draft post', {
            method: 'POST',
            body: { ...status, ...body },
          })
    ) as { id?: number; status?: string; link?: string } | null;
    if (!out?.id)
      throw new WebsiteApiError('WordPress did not return the new post');
    const seoSent = article.seo
      ? await this.articleSeo(out.id, article.title, article.seo, warnings)
      : [];
    return {
      id: String(out.id),
      editUrl: wordpressEditUrl(this.root, out.id),
      updated: Boolean(existing),
      published: out.status === 'publish',
      scheduled: out.status === 'future',
      link: out.link ?? null,
      seoSent,
      media,
      photosUploaded: uploaded,
      featuredImage: featured !== null,
      warnings,
    };
  }

  async articleStatus(id: string): Promise<ArticleStatus | null> {
    if (!/^\d+$/.test(id)) return null;
    const res = await this.call(`/wp/v2/posts/${id}`, {
      query: { context: 'edit', _fields: 'id,status,link' },
    });
    if (res.status === 404 || res.status === 410) return null;
    if (res.status !== 200) throw failure(res, 'Reading the post');
    const post = res.json as { status?: string; link?: string } | null;
    if (!post || post.status === 'trash') return null;
    return { published: post.status === 'publish', link: post.link ?? null };
  }

  async unpublishArticle(id: string): Promise<boolean> {
    if (!(await this.articleStatus(id))) return false;
    await this.ok(`/wp/v2/posts/${id}`, 'Unpublishing the post', {
      method: 'POST',
      body: { status: 'draft' },
    });
    return true;
  }

  async listArticles(max: number): Promise<SiteArticle[]> {
    type WpTerm = { taxonomy?: string; name?: string; slug?: string };
    type WpPost = {
      id: number;
      status?: string;
      date_gmt?: string;
      link?: string;
      slug?: string;
      title?: { raw?: string; rendered?: string };
      content?: { rendered?: string };
      excerpt?: { raw?: string; rendered?: string };
      yoast_head_json?: { description?: string };
      _embedded?: {
        'wp:term'?: WpTerm[][];
        'wp:featuredmedia'?: {
          id?: number;
          source_url?: string;
          alt_text?: string;
        }[];
      };
    };
    const toArticle = (p: WpPost): SiteArticle => {
      const terms = (p._embedded?.['wp:term'] ?? []).flat();
      const media = p._embedded?.['wp:featuredmedia']?.[0];
      const category = terms.find(
        (t) => t.taxonomy === 'category' && t.slug !== 'uncategorized',
      );
      return {
        externalId: String(p.id),
        title: p.title?.raw?.trim() || plainText(p.title?.rendered),
        html: p.content?.rendered ?? '',
        excerpt:
          plainText(p.excerpt?.raw) || plainText(p.excerpt?.rendered) || null,
        slug: p.slug ?? '',
        // A draft's link is only a preview address.
        link: p.status === 'publish' ? (p.link ?? null) : null,
        editUrl: wordpressEditUrl(this.root, p.id),
        scheduled: p.status === 'future',
        draft: p.status === 'draft' || p.status === 'pending',
        publishedAt: p.date_gmt ? `${p.date_gmt.slice(0, 19)}Z` : null,
        tags: terms
          .filter((t) => t.taxonomy === 'post_tag' && t.name)
          .map((t) => plainText(t.name)),
        category: category?.name ? plainText(category.name) : null,
        cover: media?.source_url
          ? {
              url: media.source_url,
              alt: media.alt_text ?? '',
              mediaId: media.id ?? null,
            }
          : null,
        seoDescription: p.yoast_head_json?.description?.trim() || null,
      };
    };
    // Offset paging (the size may shrink); only the fields used, so the raw
    // page-builder text (context=edit) is not sent twice.
    return listInPages(
      max,
      0,
      async (offset, size) => {
        const res = await this.call('/wp/v2/posts', {
          query: {
            status: 'publish,future,draft,pending',
            per_page: size,
            offset,
            context: 'edit',
            orderby: 'date',
            order: 'desc',
            _embed: 'wp:term,wp:featuredmedia',
            _fields:
              'id,status,date_gmt,link,slug,title,content.rendered,excerpt,yoast_head_json.description,_links,_embedded',
          },
        });
        if (res.status !== 200) throw failure(res, 'Reading the posts');
        const rows = Array.isArray(res.json) ? (res.json as WpPost[]) : [];
        return {
          rows: rows.map((p) => toArticle(p)),
          next: rows.length < size ? null : offset + rows.length,
        };
      },
      { skip: (offset) => offset + 1 },
    );
  }

  /** Tag or category ids by name, made when missing. A name that can't be made is skipped. */
  private async terms(
    kind: 'tags' | 'categories',
    names: string[],
    warnings: string[],
  ): Promise<number[]> {
    const ids: number[] = [];
    for (const name of names.slice(0, 10)) {
      try {
        const found = (await this.ok(`/wp/v2/${kind}`, 'Finding a tag', {
          query: { search: name, per_page: 20, _fields: 'id,name' },
        })) as { id: number; name: string }[] | null;
        const hit = (found ?? []).find(
          (t) => decodeEntities(t.name).toLowerCase() === name.toLowerCase(),
        );
        if (hit) {
          ids.push(hit.id);
          continue;
        }
        const made = (await this.ok(`/wp/v2/${kind}`, 'Making a tag', {
          method: 'POST',
          body: { name },
        })) as { id?: number } | null;
        if (made?.id) ids.push(made.id);
      } catch (err) {
        if (err instanceof WebsiteApiError && err.kind === 'auth') throw err;
        warnings.push(
          `The ${kind === 'tags' ? 'tag' : 'category'} "${name}" could not be added on WordPress.`,
        );
      }
    }
    return ids;
  }

  /** G10.6: the post's SEO fields in Rank Math or Yoast. Returns what went over. */
  private async articleSeo(
    id: number,
    title: string,
    seo: ArticleSeo,
    warnings: string[],
  ): Promise<string[]> {
    const fields: [string, string, string | null | undefined][] = [];
    if (!this.seoPlugin) {
      if (seo.title || seo.description || seo.focusKeyphrase)
        warnings.push(
          'This WordPress site has no Yoast or Rank Math, so the SEO title, description and keyphrase were not sent. Paste them in by hand.',
        );
      return [];
    }
    const plugin = this.seoPlugin;
    const robots = [
      seo.noindex ? 'noindex' : 'index',
      seo.nofollow ? 'nofollow' : 'follow',
    ];
    if (plugin === 'rankmath') {
      const meta: Record<string, unknown> = {};
      const add = (
        label: string,
        key: string,
        value: string | null | undefined,
      ) => {
        if (!value) return;
        meta[key] = value;
        fields.push([label, key, value]);
      };
      add(
        'title',
        'rank_math_title',
        seo.title ? pluginTitle(seo.title, title, plugin) : null,
      );
      add('description', 'rank_math_description', seo.description);
      add('keyphrase', 'rank_math_focus_keyword', seo.focusKeyphrase);
      add('canonical', 'rank_math_canonical_url', seo.canonical);
      add('ogTitle', 'rank_math_facebook_title', seo.ogTitle);
      add('ogDescription', 'rank_math_facebook_description', seo.ogDescription);
      if (seo.noindex || seo.nofollow) {
        meta.rank_math_robots = robots;
        fields.push(['robots', 'rank_math_robots', robots.join(',')]);
      }
      if (!fields.length) return [];
      try {
        await this.ok('/rankmath/v1/updateMeta', 'Saving in Rank Math', {
          method: 'POST',
          body: { objectType: 'post', objectID: id, meta },
        });
        return [...new Set(fields.map(([label]) => label))];
      } catch (err) {
        if (err instanceof WebsiteApiError && err.kind === 'auth') throw err;
        warnings.push(
          `Rank Math did not take the SEO fields (${(err as Error).message}). Paste them in by hand.`,
        );
        return [];
      }
    }
    const meta: Record<string, string> = {};
    const add = (
      label: string,
      key: string,
      value: string | null | undefined,
    ) => {
      if (!value) return;
      meta[key] = value;
      fields.push([label, key, value]);
    };
    add(
      'title',
      '_yoast_wpseo_title',
      seo.title ? pluginTitle(seo.title, title, plugin) : null,
    );
    add('description', '_yoast_wpseo_metadesc', seo.description);
    add('keyphrase', '_yoast_wpseo_focuskw', seo.focusKeyphrase);
    add('canonical', '_yoast_wpseo_canonical', seo.canonical);
    add('ogTitle', '_yoast_wpseo_opengraph-title', seo.ogTitle);
    add(
      'ogDescription',
      '_yoast_wpseo_opengraph-description',
      seo.ogDescription,
    );
    if (seo.noindex) add('robots', '_yoast_wpseo_meta-robots-noindex', '1');
    if (seo.nofollow) add('robots', '_yoast_wpseo_meta-robots-nofollow', '1');
    if (!fields.length) return [];
    // Yoast takes its fields over the API only when the site has opened them (a small snippet,
    // see the website fixes). Read back what stuck.
    const res = await this.call(`/wp/v2/posts/${id}`, {
      method: 'POST',
      body: { meta },
      query: { context: 'edit', _fields: 'meta' },
    });
    const saved =
      res.status >= 200 && res.status < 300
        ? ((res.json as { meta?: Record<string, unknown> } | null)?.meta ?? {})
        : {};
    const sent = fields.filter(([, key, value]) => saved[key] === value);
    if (sent.length < fields.length)
      warnings.push(
        'Yoast did not take all the SEO fields: they are not open to the API on this site. Paste them in by hand, or add the small snippet from the website fixes.',
      );
    return [...new Set(sent.map(([label]) => label))];
  }

  /** One photo into the media library, then its alt text, title, caption and description. */
  private async uploadMedia(
    m: ArticleMedia,
  ): Promise<{ id: number; url: string }> {
    const name =
      m.fileName.replace(/[^\w.-]+/g, '-').slice(0, 100) || 'photo.jpg';
    const res = await safeRequest(restUrl(this.root, '/wp/v2/media'), {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${this.user}:${this.password}`).toString('base64')}`,
        'content-type': m.mimeType,
        'content-disposition': `attachment; filename="${name}"`,
      },
      body: m.bytes,
      timeoutMs: 60_000,
    });
    if (res.status === 401) {
      throw new WebsiteApiError(
        'WordPress did not accept this user name and application password.',
        'auth',
      );
    }
    if (res.status === 403) throw new NoUploadError();
    if (res.status < 200 || res.status >= 300)
      throw failure(res, 'Uploading a photo');
    const media = res.json as { id?: number; source_url?: string } | null;
    if (!media?.id || !media.source_url)
      throw new WebsiteApiError('WordPress did not return the photo');
    await this.ok(`/wp/v2/media/${media.id}`, 'Saving the photo details', {
      method: 'POST',
      body: {
        alt_text: m.alt,
        title: m.title,
        caption: m.caption,
        description: m.description,
      },
    });
    return { id: media.id, url: media.source_url };
  }

  /** Checks the login and what it may do, and which SEO plugin the site runs. */
  async verify(): Promise<WordPressInfo> {
    const me = await this.call('/wp/v2/users/me', {
      query: { context: 'edit' },
    });
    if (me.status === 403) {
      throw new WebsiteApiError(
        'This WordPress user may not use the API. Use an Editor or Administrator account.',
        'auth',
      );
    }
    if (me.status !== 200 || !me.json)
      throw failure(me, 'Reading the WordPress user');
    const caps =
      (me.json as { capabilities?: Record<string, boolean> }).capabilities ??
      {};
    const index = await this.call('/');
    const info = (index.json ?? {}) as {
      namespaces?: string[];
      home?: string;
      url?: string;
    };
    const ns = info.namespaces ?? [];
    return {
      name: String((me.json as { name?: string }).name ?? this.user),
      home: info.home || info.url || '',
      seoPlugin: ns.includes('rankmath/v1')
        ? 'rankmath'
        : ns.includes('yoast/v1')
          ? 'yoast'
          : null,
      canEdit: Boolean(caps.edit_pages || caps.edit_posts),
      canUpload: Boolean(caps.upload_files),
    };
  }

  async findPage(url: string): Promise<Found<Record<SeoField, string | null>>> {
    if (!this.seoPlugin) return { reason: 'no_seo_plugin' };
    let target: SiteTarget | null = null;
    const path = new URL(url).pathname.replace(/\/+$/, '');
    if (!path) {
      // The home page is a page only when the site shows a static front page.
      const settings = await this.call('/wp/v2/settings');
      const front = Number(
        (settings.json as { page_on_front?: number } | null)?.page_on_front ??
          0,
      );
      if (settings.status !== 200 || !front) return { reason: 'home_settings' };
      const page = (await this.ok(
        `/wp/v2/pages/${front}`,
        'Reading the home page',
        {
          query: { _fields: 'id,title' },
        },
      )) as { title?: { rendered?: string } };
      target = {
        type: 'pages',
        id: String(front),
        label: page.title?.rendered || 'Home',
      };
    } else {
      const slug = decodeURIComponent(path.split('/').pop() ?? '');
      for (const type of WP_TYPES) {
        const res = await this.call(`/wp/v2/${type}`, {
          query: { slug, _fields: 'id,link,title' },
        });
        if (res.status === 404) continue; // e.g. no WooCommerce
        if (res.status !== 200) throw failure(res, 'Finding the page');
        const hit = (
          (res.json as {
            id: number;
            link: string;
            title?: { rendered?: string };
          }[]) ?? []
        ).find((p) => samePage(p.link, url));
        if (hit) {
          target = {
            type,
            id: String(hit.id),
            label: hit.title?.rendered || slug,
          };
          break;
        }
      }
    }
    if (!target) return { reason: 'not_found' };
    if (this.seoPlugin === 'yoast') {
      const meta = await this.yoastMeta(target);
      if (!meta) return { reason: 'yoast_locked' };
      return { target, current: meta };
    }
    return { target, current: await this.readSeo(target, url) };
  }

  /** Yoast's fields, if the site has opened them to the API (a small snippet); else null. */
  private async yoastMeta(
    target: SiteTarget,
  ): Promise<Record<SeoField, string | null> | null> {
    const post = (await this.ok(
      `/wp/v2/${target.type}/${target.id}`,
      'Reading the page',
      {
        query: { context: 'edit', _fields: 'meta' },
      },
    )) as { meta?: Record<string, unknown> };
    const meta = post.meta ?? {};
    if (!('_yoast_wpseo_title' in meta) || !('_yoast_wpseo_metadesc' in meta))
      return null;
    return {
      title: empty(meta._yoast_wpseo_title),
      description: empty(meta._yoast_wpseo_metadesc),
    };
  }

  async readSeo(
    target: SiteTarget,
    url: string,
  ): Promise<Record<SeoField, string | null>> {
    if (this.seoPlugin === 'yoast') {
      const meta = await this.yoastMeta(target);
      if (!meta)
        throw new WebsiteApiError(
          'Yoast fields are not open to the API any more.',
        );
      return meta;
    }
    // Rank Math keeps no readable copy over the API: read what the page itself shows.
    const page = await safeFetch(url);
    if (!page.body) return { title: null, description: null };
    const facts = extractPage(page.body, page.finalUrl, page.status);
    return { title: empty(facts.title), description: empty(facts.description) };
  }

  async writeSeo(
    target: SiteTarget,
    field: SeoField,
    value: string | null,
  ): Promise<void> {
    if (this.seoPlugin === 'rankmath') {
      const key =
        field === 'title' ? 'rank_math_title' : 'rank_math_description';
      await this.ok('/rankmath/v1/updateMeta', 'Saving in Rank Math', {
        method: 'POST',
        body: {
          objectType: 'post',
          objectID: Number(target.id),
          meta: { [key]: value ?? '' },
        },
      });
      return;
    }
    if (this.seoPlugin === 'yoast') {
      const key =
        field === 'title' ? '_yoast_wpseo_title' : '_yoast_wpseo_metadesc';
      await this.ok(`/wp/v2/${target.type}/${target.id}`, 'Saving in Yoast', {
        method: 'POST',
        body: { meta: { [key]: value ?? '' } },
      });
      return;
    }
    throw new WebsiteApiError('This site has no SEO plugin to save titles in.');
  }

  async findImage(src: string): Promise<Found<string | null>> {
    const key = imageKey(src);
    if (!key) return { reason: 'image_not_found' };
    const res = await this.call('/wp/v2/media', {
      query: { search: key, per_page: 20, _fields: 'id,source_url,alt_text' },
    });
    if (res.status !== 200) throw failure(res, 'Finding the photo');
    const hit = (
      (res.json as { id: number; source_url: string; alt_text?: string }[]) ??
      []
    ).find((m) => imageKey(m.source_url) === key);
    if (!hit) return { reason: 'image_not_found' };
    return {
      target: {
        type: 'media',
        id: String(hit.id),
        label: hit.source_url.split('/').pop() ?? key,
      },
      current: empty(hit.alt_text),
    };
  }

  async readAlt(target: SiteTarget): Promise<string | null> {
    const m = (await this.ok(`/wp/v2/media/${target.id}`, 'Reading the photo', {
      query: { _fields: 'alt_text' },
    })) as { alt_text?: string };
    return empty(m.alt_text);
  }

  async writeAlt(target: SiteTarget, value: string | null): Promise<void> {
    await this.ok(`/wp/v2/media/${target.id}`, 'Saving the photo description', {
      method: 'POST',
      body: { alt_text: value ?? '' },
    });
  }
}

/* -------------------------------------------------------------------- Shopify */

export const SHOPIFY_API_VERSION =
  process.env.SHOPIFY_ADMIN_API_VERSION || '2026-07';

/** "my-store", "my-store.myshopify.com" or its admin link → "my-store.myshopify.com". */
export function shopDomain(raw: string): string | null {
  const v = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  const name = v.endsWith('.myshopify.com')
    ? v.slice(0, -'.myshopify.com'.length)
    : v;
  return /^[a-z0-9][a-z0-9-]{1,60}$/.test(name)
    ? `${name}.myshopify.com`
    : null;
}

/** Off production, tests point the Admin API at a local fake. */
const shopifyBase = (shop: string) =>
  process.env.NODE_ENV !== 'production' && process.env.SHOPIFY_ADMIN_BASE_URL
    ? process.env.SHOPIFY_ADMIN_BASE_URL
    : `https://${shop}`;

export interface ShopifyInfo {
  name: string;
  home: string;
  hosts: string[];
  missingScopes: string[];
}

/** Scopes the fixes need: product and collection SEO, page SEO, photo descriptions. */
export const SHOPIFY_SCOPES = [
  'write_products',
  'write_content',
  'write_files',
];

const LOCALE = /^[a-z]{2}(-[a-z]{2})?$/i;

export class ShopifySite implements SiteApi {
  constructor(
    private readonly shop: string,
    private readonly token: string,
  ) {}

  private async gql<T>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    const res = await safeRequest(
      `${shopifyBase(this.shop)}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-shopify-access-token': this.token,
        },
        body: JSON.stringify({ query, variables }),
      },
    );
    if (res.status === 401) {
      throw new WebsiteApiError(
        'Shopify did not accept this access token.',
        'auth',
      );
    }
    const body = res.json as { data?: T; errors?: unknown } | null;
    if (res.status !== 200 || !body?.data) {
      const errors = body?.errors;
      const message = Array.isArray(errors)
        ? errors.map((e: { message?: string }) => e.message).join('; ')
        : typeof errors === 'string'
          ? errors
          : '';
      throw new WebsiteApiError(
        message || `Shopify request failed (HTTP ${res.status})`,
      );
    }
    return body.data;
  }

  private static userErrors(
    errors: { message: string }[] | undefined,
    what: string,
  ) {
    if (errors?.length)
      throw new WebsiteApiError(
        `${what}: ${errors.map((e) => e.message).join('; ')}`,
      );
  }

  /**
   * G9.7 + G10.6: an unpublished article in the shop's first blog, with its handle, tags (the
   * category becomes a tag: Shopify blogs have none) and its SEO title and description. Sent
   * again, the same article is updated and keeps whether it is published.
   */
  async createDraftArticle(article: DraftArticle): Promise<DraftResult> {
    const existing = article.existingId
      ? await this.articleStatus(article.existingId)
      : null;
    const tags = [
      ...new Set([
        ...article.tags,
        ...(article.category ? [article.category] : []),
      ]),
    ];
    const fields = {
      title: article.title,
      ...(article.keepText && existing ? {} : { body: article.html }),
      ...(article.slug ? { handle: article.slug } : {}),
      ...(article.excerpt ? { summary: article.excerpt } : {}),
      author: { name: article.author || 'Team' },
      tags,
      ...(article.imageUrl
        ? {
            image: {
              url: article.imageUrl,
              altText: article.imageAlt ?? '',
            },
          }
        : {}),
    };
    // G11.4: published (or scheduled) there when asked.
    const later =
      article.publish?.at &&
      Date.parse(article.publish.at) > Date.now() + 60_000
        ? new Date(article.publish.at).toISOString()
        : null;
    const publishFields =
      article.publish?.mode === 'publish'
        ? { isPublished: true, ...(later ? { publishDate: later } : {}) }
        : null;
    let id: string | undefined;
    let published = false;
    if (existing && article.existingId) {
      const data = await this.gql<{
        articleUpdate: {
          article: { id: string; isPublished: boolean } | null;
          userErrors: { message: string }[];
        };
      }>(
        `mutation($id: ID!, $article: ArticleUpdateInput!) {
          articleUpdate(id: $id, article: $article) { article { id isPublished } userErrors { field message } }
        }`,
        {
          id: article.existingId,
          article: { ...fields, ...(publishFields ?? {}) },
        },
      );
      ShopifySite.userErrors(
        data.articleUpdate.userErrors,
        'Updating the article',
      );
      id = data.articleUpdate.article?.id;
      published = Boolean(data.articleUpdate.article?.isPublished);
    } else {
      const { blogs } = await this.gql<{ blogs: { nodes: { id: string }[] } }>(
        `{ blogs(first: 1) { nodes { id } } }`,
      );
      const blogId = blogs.nodes[0]?.id;
      if (!blogId) {
        throw new WebsiteApiError(
          'This shop has no blog yet. In Shopify, open Online Store → Blog posts once to create one, then try again.',
        );
      }
      const data = await this.gql<{
        articleCreate: {
          article: { id: string } | null;
          userErrors: { message: string }[];
        };
      }>(
        `mutation($article: ArticleCreateInput!) {
          articleCreate(article: $article) { article { id } userErrors { field message } }
        }`,
        {
          article: {
            blogId,
            ...fields,
            ...(publishFields ?? { isPublished: false }),
          },
        },
      );
      ShopifySite.userErrors(
        data.articleCreate.userErrors,
        'Saving the draft article',
      );
      id = data.articleCreate.article?.id;
      published = Boolean(publishFields) && !later;
    }
    if (!id)
      throw new WebsiteApiError('Shopify did not return the new article');
    const warnings: string[] = [];
    const seoSent: string[] = [];
    const seo = article.seo ?? {};
    const metafields = [
      seo.title
        ? {
            label: 'title',
            key: 'title_tag',
            value: plainTitle(seo.title, article.title, article.siteName ?? ''),
          }
        : null,
      seo.description
        ? {
            label: 'description',
            key: 'description_tag',
            value: seo.description,
          }
        : null,
    ].filter((m): m is { label: string; key: string; value: string } =>
      Boolean(m?.value),
    );
    if (metafields.length) {
      try {
        const d = await this.gql<{
          metafieldsSet: { userErrors: { message: string }[] };
        }>(
          `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { message } } }`,
          {
            m: metafields.map((m) => ({
              ownerId: id,
              namespace: 'global',
              key: m.key,
              type: 'single_line_text_field',
              value: m.value,
            })),
          },
        );
        ShopifySite.userErrors(d.metafieldsSet.userErrors, 'Saving the SEO');
        seoSent.push(...metafields.map((m) => m.label));
      } catch (err) {
        if (err instanceof WebsiteApiError && err.kind === 'auth') throw err;
        warnings.push(
          `Shopify did not take the SEO title and description (${(err as Error).message}). Paste them in by hand.`,
        );
      }
    }
    if (seo.focusKeyphrase || seo.canonical || seo.noindex)
      warnings.push(
        'Shopify has no place for a focus keyphrase, canonical address or noindex on articles, so those stay in Leadhood.',
      );
    const store = this.shop.replace(/\.myshopify\.com$/, '');
    const numeric = id.split('/').pop();
    return {
      id,
      editUrl: numeric
        ? `https://admin.shopify.com/store/${store}/content/articles/${numeric}`
        : null,
      updated: Boolean(existing),
      published,
      scheduled: Boolean(publishFields && later),
      link: published
        ? ((await this.articleStatus(id).catch(() => null))?.link ?? null)
        : null,
      seoSent,
      media: {},
      // The cover is the article image; photos in the text stay linked from Leadhood.
      photosUploaded: article.imageUrl ? 1 : 0,
      featuredImage: Boolean(article.imageUrl),
      warnings,
    };
  }

  async articleStatus(id: string): Promise<ArticleStatus | null> {
    if (!id.startsWith('gid://shopify/Article/')) return null;
    const data = await this.gql<{
      article: {
        isPublished: boolean;
        handle: string;
        blog?: { handle: string };
      } | null;
      shop?: { primaryDomain?: { url?: string } };
    }>(
      `query($id: ID!) { article(id: $id) { isPublished handle blog { handle } } shop { primaryDomain { url } } }`,
      { id },
    );
    if (!data.article) return null;
    // G11.4: the article's address on the shop (its main domain).
    const base = data.shop?.primaryDomain?.url?.replace(/\/+$/, '');
    const link =
      base && data.article.blog?.handle
        ? `${base}/blogs/${data.article.blog.handle}/${data.article.handle}`
        : null;
    return { published: data.article.isPublished, link };
  }

  async unpublishArticle(id: string): Promise<boolean> {
    if (!(await this.articleStatus(id))) return false;
    const data = await this.gql<{
      articleUpdate: { userErrors: { message: string }[] };
    }>(
      `mutation($id: ID!, $article: ArticleUpdateInput!) {
        articleUpdate(id: $id, article: $article) { article { id } userErrors { field message } }
      }`,
      { id, article: { isPublished: false } },
    );
    ShopifySite.userErrors(
      data.articleUpdate.userErrors,
      'Unpublishing the article',
    );
    return true;
  }

  async listArticles(max: number): Promise<SiteArticle[]> {
    type Node = {
      id: string;
      title: string;
      handle: string;
      body: string;
      summary: string | null;
      isPublished: boolean;
      publishedAt: string | null;
      tags: string[];
      image: { url: string; altText: string | null } | null;
      blog: { handle: string } | null;
      seoDescription: { value: string } | null;
    };
    const store = this.shop.replace(/\.myshopify\.com$/, '');
    // Cursor paging; `first` shrinks when a page of long articles is too big.
    // '' is the first page.
    return listInPages(max, '', async (after, size) => {
      const data: {
        shop?: { primaryDomain?: { url?: string } };
        articles: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: Node[];
        };
      } = await this.gql(
        `query($after: String, $first: Int!) {
          shop { primaryDomain { url } }
          articles(first: $first, after: $after, sortKey: PUBLISHED_AT, reverse: true) {
            pageInfo { hasNextPage endCursor }
            nodes {
              id title handle body summary isPublished publishedAt tags
              image { url altText }
              blog { handle }
              seoDescription: metafield(namespace: "global", key: "description_tag") { value }
            }
          }
        }`,
        { after: after || null, first: size },
      );
      const base = data.shop?.primaryDomain?.url?.replace(/\/+$/, '');
      const rows: SiteArticle[] = [];
      for (const a of data.articles.nodes) {
        const numeric = a.id.split('/').pop();
        rows.push({
          externalId: a.id,
          title: a.title,
          html: a.body ?? '',
          excerpt: plainText(a.summary) || null,
          slug: a.handle,
          link:
            a.isPublished && base && a.blog?.handle
              ? `${base}/blogs/${a.blog.handle}/${a.handle}`
              : null,
          editUrl: numeric
            ? `https://admin.shopify.com/store/${store}/content/articles/${numeric}`
            : null,
          scheduled: false,
          draft: !a.isPublished,
          publishedAt: a.publishedAt,
          tags: a.tags ?? [],
          category: null,
          cover: a.image?.url
            ? { url: a.image.url, alt: a.image.altText ?? '', mediaId: null }
            : null,
          seoDescription: a.seoDescription?.value?.trim() || null,
        });
      }
      const { hasNextPage, endCursor } = data.articles.pageInfo;
      return { rows, next: hasNextPage && endCursor ? endCursor : null };
    });
  }

  async verify(): Promise<ShopifyInfo> {
    const data = await this.gql<{
      shop: {
        name: string;
        myshopifyDomain: string;
        primaryDomain: { url: string; host: string };
      };
      currentAppInstallation: { accessScopes: { handle: string }[] };
    }>(`{ shop { name myshopifyDomain primaryDomain { url host } }
        currentAppInstallation { accessScopes { handle } } }`);
    const scopes = new Set(
      data.currentAppInstallation.accessScopes.map((s) => s.handle),
    );
    return {
      name: data.shop.name,
      home: data.shop.primaryDomain.url,
      hosts: [data.shop.primaryDomain.host, data.shop.myshopifyDomain],
      missingScopes: SHOPIFY_SCOPES.filter((s) => !scopes.has(s)),
    };
  }

  async findPage(url: string): Promise<Found<Record<SeoField, string | null>>> {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    if (parts.length && LOCALE.test(parts[0]) && parts.length > 1)
      parts.shift();
    if (!parts.length) return { reason: 'shopify_home' };
    // /collections/x/products/y is product y.
    const kind = parts.includes('products') ? 'products' : parts[0];
    const handle = decodeURIComponent(parts[parts.indexOf(kind) + 1] ?? '');
    let target: SiteTarget | null = null;
    if (handle && kind === 'products') {
      const d = await this.gql<{
        productByIdentifier: { id: string; title: string } | null;
      }>(
        'query($h: String!) { productByIdentifier(identifier: { handle: $h }) { id title } }',
        { h: handle },
      );
      if (d.productByIdentifier)
        target = {
          type: 'product',
          id: d.productByIdentifier.id,
          label: d.productByIdentifier.title,
        };
    } else if (handle && kind === 'collections') {
      const d = await this.gql<{
        collectionByIdentifier: { id: string; title: string } | null;
      }>(
        'query($h: String!) { collectionByIdentifier(identifier: { handle: $h }) { id title } }',
        { h: handle },
      );
      if (d.collectionByIdentifier)
        target = {
          type: 'collection',
          id: d.collectionByIdentifier.id,
          label: d.collectionByIdentifier.title,
        };
    } else if (handle && kind === 'pages') {
      const d = await this.gql<{
        pages: { nodes: { id: string; title: string; handle: string }[] };
      }>(
        'query($q: String!) { pages(first: 5, query: $q) { nodes { id title handle } } }',
        { q: `handle:${handle}` },
      );
      const hit = d.pages.nodes.find((p) => p.handle === handle);
      if (hit) target = { type: 'page', id: hit.id, label: hit.title };
    } else {
      return { reason: 'unsupported_page' };
    }
    if (!target) return { reason: 'not_found' };
    return { target, current: await this.readSeo(target) };
  }

  async readSeo(target: SiteTarget): Promise<Record<SeoField, string | null>> {
    if (target.type === 'page') {
      const d = await this.gql<{
        node: {
          t: { value: string } | null;
          d: { value: string } | null;
        } | null;
      }>(
        `query($id: ID!) { node(id: $id) { ... on Page {
          t: metafield(namespace: "global", key: "title_tag") { value }
          d: metafield(namespace: "global", key: "description_tag") { value } } } }`,
        { id: target.id },
      );
      return {
        title: empty(d.node?.t?.value),
        description: empty(d.node?.d?.value),
      };
    }
    const d = await this.gql<{
      node: {
        seo: { title: string | null; description: string | null };
      } | null;
    }>(
      `query($id: ID!) { node(id: $id) { ... on Product { seo { title description } } ... on Collection { seo { title description } } } }`,
      { id: target.id },
    );
    return {
      title: empty(d.node?.seo.title),
      description: empty(d.node?.seo.description),
    };
  }

  async writeSeo(
    target: SiteTarget,
    field: SeoField,
    value: string | null,
  ): Promise<void> {
    if (target.type === 'page') {
      const key = field === 'title' ? 'title_tag' : 'description_tag';
      if (value === null) {
        const d = await this.gql<{
          metafieldsDelete: { userErrors: { message: string }[] };
        }>(
          `mutation($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { userErrors { message } } }`,
          { m: [{ ownerId: target.id, namespace: 'global', key }] },
        );
        ShopifySite.userErrors(
          d.metafieldsDelete.userErrors,
          'Clearing the page SEO',
        );
        return;
      }
      const d = await this.gql<{
        metafieldsSet: { userErrors: { message: string }[] };
      }>(
        `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { message } } }`,
        {
          m: [
            {
              ownerId: target.id,
              namespace: 'global',
              key,
              type: 'single_line_text_field',
              value,
            },
          ],
        },
      );
      ShopifySite.userErrors(d.metafieldsSet.userErrors, 'Saving the page SEO');
      return;
    }
    // Products and collections: send both SEO fields together (Shopify can drop a lone one).
    const seo = { ...(await this.readSeo(target)), [field]: value };
    const input = {
      title: seo.title ?? '',
      description: seo.description ?? '',
    };
    if (target.type === 'product') {
      const d = await this.gql<{
        productUpdate: { userErrors: { message: string }[] };
      }>(
        `mutation($p: ProductUpdateInput!) { productUpdate(product: $p) { userErrors { message } } }`,
        { p: { id: target.id, seo: input } },
      );
      ShopifySite.userErrors(
        d.productUpdate.userErrors,
        'Saving the product SEO',
      );
      return;
    }
    const d = await this.gql<{
      collectionUpdate: { userErrors: { message: string }[] };
    }>(
      `mutation($c: CollectionInput!) { collectionUpdate(input: $c) { userErrors { message } } }`,
      { c: { id: target.id, seo: input } },
    );
    ShopifySite.userErrors(
      d.collectionUpdate.userErrors,
      'Saving the collection SEO',
    );
  }

  async findImage(src: string): Promise<Found<string | null>> {
    const key = imageKey(src);
    if (!key) return { reason: 'image_not_found' };
    const d = await this.gql<{
      files: {
        nodes: {
          id?: string;
          alt?: string | null;
          image?: { url: string } | null;
        }[];
      };
    }>(
      `query($q: String!) { files(first: 10, query: $q) { nodes { ... on MediaImage { id alt image { url } } } } }`,
      { q: `filename:${key}*` },
    );
    const hit = d.files.nodes.find(
      (f) => f.id && f.image && imageKey(f.image.url) === key,
    );
    if (!hit?.id) return { reason: 'image_not_found' };
    return {
      target: {
        type: 'MediaImage',
        id: hit.id,
        label: hit.image!.url.split('/').pop()?.split('?')[0] ?? key,
      },
      current: empty(hit.alt),
    };
  }

  async readAlt(target: SiteTarget): Promise<string | null> {
    const d = await this.gql<{ node: { alt: string | null } | null }>(
      'query($id: ID!) { node(id: $id) { ... on MediaImage { alt } } }',
      { id: target.id },
    );
    return empty(d.node?.alt);
  }

  async writeAlt(target: SiteTarget, value: string | null): Promise<void> {
    const d = await this.gql<{
      fileUpdate: { userErrors: { message: string }[] };
    }>(
      `mutation($f: [FileUpdateInput!]!) { fileUpdate(files: $f) { userErrors { message } } }`,
      { f: [{ id: target.id, alt: value ?? '' }] },
    );
    ShopifySite.userErrors(
      d.fileUpdate.userErrors,
      'Saving the photo description',
    );
  }
}
