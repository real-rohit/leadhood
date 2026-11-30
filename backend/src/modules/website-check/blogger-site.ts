import { safeRequest, type ApiResponse } from './safe-fetch.util.js';
import {
  WebsiteApiError,
  escapeAttr,
  listInPages,
  plainText,
  type ArticleStatus,
  type DraftArticle,
  type DraftResult,
  type Found,
  type SeoField,
  type SiteApi,
  type SiteArticle,
} from './website-platforms.js';

/** Blogger API v3. Overridable off production in tests. */
export const bloggerBase = () =>
  (
    (process.env.NODE_ENV !== 'production' &&
      process.env.BLOGGER_API_BASE_URL) ||
    'https://www.googleapis.com/blogger/v3'
  ).replace(/\/+$/, '');

export const BLOGGER_SCOPE = 'https://www.googleapis.com/auth/blogger';

interface BloggerPost {
  id: string;
  status?: 'LIVE' | 'DRAFT' | 'SCHEDULED';
  url?: string;
  title?: string;
  content?: string;
  labels?: string[];
  published?: string;
  images?: { url: string }[];
}

export interface BloggerBlog {
  id: string;
  name: string;
  url: string;
}

/**
 * G11.5: a Blogger (Blogspot) blog, for the blog: posts made, updated, published or scheduled
 * (publishDate), reverted to a draft and brought in, with the owner's Google sign-in. Blogger
 * has no photo upload or SEO fields in its API: photos stay linked from Leadhood, the cover goes
 * first in the post (Blogger uses the first photo as the post's picture).
 */
export class BloggerSite implements SiteApi {
  constructor(
    private readonly blogId: string,
    private readonly accessToken: () => Promise<string>,
  ) {}

  private async call(
    path: string,
    opts: { method?: string; body?: unknown } = {},
  ): Promise<ApiResponse> {
    const res = await safeRequest(`${bloggerBase()}${path}`, {
      method: opts.method ?? 'GET',
      headers: {
        authorization: `Bearer ${await this.accessToken()}`,
        ...(opts.body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    if (res.status === 401)
      throw new WebsiteApiError(
        'Google no longer accepts this Blogger sign-in. Connect Blogger again.',
        'auth',
      );
    return res;
  }

  private async ok<T>(
    path: string,
    what: string,
    opts: Parameters<BloggerSite['call']>[1] = {},
  ) {
    const res = await this.call(path, opts);
    if (res.status === 403)
      throw new WebsiteApiError(
        `${what}: this Google account may not post on this blog.`,
        'auth',
      );
    if (res.status < 200 || res.status >= 300) {
      const message = (res.json as { error?: { message?: string } } | null)
        ?.error?.message;
      throw new WebsiteApiError(`${what}: ${message || `HTTP ${res.status}`}`);
    }
    return res.json as T;
  }

  private posts(path = '') {
    return `/blogs/${encodeURIComponent(this.blogId)}/posts${path}`;
  }

  /** The blogs the signed-in Google account can post on. */
  async blogs(): Promise<BloggerBlog[]> {
    const data = await this.ok<{
      items?: { id: string; name?: string; url?: string }[];
    }>('/users/self/blogs', 'Reading your blogs');
    return (data.items ?? []).map((b) => ({
      id: b.id,
      name: b.name || 'Blogger',
      url: (b.url || '').replace(/^http:/, 'https:').replace(/\/+$/, ''),
    }));
  }

  private async readPost(id: string): Promise<BloggerPost | null> {
    if (!/^\d+$/.test(id)) return null;
    const res = await this.call(
      this.posts(`/${id}?view=AUTHOR&fetchBody=false`),
    );
    if (res.status === 404) return null;
    if (res.status !== 200)
      throw new WebsiteApiError(`Reading the post: HTTP ${res.status}`);
    return res.json as BloggerPost;
  }

  async createDraftArticle(article: DraftArticle): Promise<DraftResult> {
    const warnings: string[] = [];
    const existing = article.existingId
      ? await this.readPost(article.existingId)
      : null;
    // Blogger shows the first photo as the post's picture: the cover goes first.
    const cover =
      article.imageUrl && !article.html.includes(escapeAttr(article.imageUrl))
        ? `<p><img src="${escapeAttr(article.imageUrl)}" alt="${escapeAttr(article.imageAlt ?? '')}" /></p>`
        : '';
    const labels = [
      ...new Set([
        ...(article.category ? [article.category] : []),
        ...article.tags,
      ]),
    ].slice(0, 20);
    const body: Record<string, unknown> = {
      kind: 'blogger#post',
      title: article.title,
      ...(article.keepText && existing
        ? {}
        : { content: `${cover}${article.html}` }),
      labels,
    };
    const seo = article.seo ?? {};
    if (seo.title || seo.description || seo.canonical || seo.focusKeyphrase)
      warnings.push(
        "Blogger's API has no SEO title, search description or canonical: set the search description in Blogger if you want one.",
      );
    if (article.slug && !existing)
      warnings.push('Blogger makes the address from the title.');
    const post = existing
      ? await this.ok<BloggerPost>(
          this.posts(`/${existing.id}`),
          'Updating the post',
          {
            method: 'PATCH',
            body,
          },
        )
      : await this.ok<BloggerPost>(
          this.posts('?isDraft=true'),
          'Saving the draft post',
          {
            method: 'POST',
            body,
          },
        );
    let status = existing?.status ?? post.status ?? 'DRAFT';
    let link = post.url ?? null;
    if (article.publish?.mode === 'publish') {
      const later =
        article.publish.at &&
        Date.parse(article.publish.at) > Date.now() + 60_000
          ? new Date(article.publish.at).toISOString()
          : null;
      if (status !== 'LIVE' || later) {
        const published = await this.ok<BloggerPost>(
          this.posts(
            `/${post.id}/publish${later ? `?publishDate=${encodeURIComponent(later)}` : ''}`,
          ),
          'Publishing the post',
          { method: 'POST' },
        );
        status = published.status ?? (later ? 'SCHEDULED' : 'LIVE');
        link = published.url ?? link;
      }
    }
    return {
      id: post.id,
      editUrl: `https://www.blogger.com/blog/post/edit/${this.blogId}/${post.id}`,
      updated: Boolean(existing),
      published: status === 'LIVE',
      scheduled: status === 'SCHEDULED',
      link: status === 'LIVE' ? link : null,
      seoSent: [],
      media: {},
      photosUploaded: 0,
      featuredImage: Boolean(cover),
      warnings,
    };
  }

  async articleStatus(id: string): Promise<ArticleStatus | null> {
    const post = await this.readPost(id);
    if (!post) return null;
    return {
      published: post.status === 'LIVE',
      link: post.status === 'LIVE' ? (post.url ?? null) : null,
    };
  }

  async unpublishArticle(id: string): Promise<boolean> {
    const post = await this.readPost(id);
    if (!post) return false;
    if (post.status === 'DRAFT') return true;
    await this.ok(this.posts(`/${id}/revert`), 'Unpublishing the post', {
      method: 'POST',
    });
    return true;
  }

  async listArticles(max: number): Promise<SiteArticle[]> {
    // '' is the first page; maxResults shrinks when a page is too big.
    return listInPages(max, '', async (pageToken, size) => {
      const data = await this.ok<{
        items?: BloggerPost[];
        nextPageToken?: string;
      }>(
        this.posts(
          `?status=live&status=scheduled&status=draft&fetchBodies=true&fetchImages=true&maxResults=${size}&view=AUTHOR${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`,
        ),
        'Reading the posts',
      );
      const rows: SiteArticle[] = [];
      for (const p of data.items ?? []) {
        const url = p.url ? p.url.replace(/^http:/, 'https:') : null;
        const slug = url
          ? (url.split('/').pop() ?? '').replace(/\.html$/, '')
          : '';
        rows.push({
          externalId: p.id,
          title: plainText(p.title) || 'Untitled',
          html: p.content ?? '',
          excerpt: null,
          slug,
          link: p.status === 'LIVE' ? url : null,
          editUrl: `https://www.blogger.com/blog/post/edit/${this.blogId}/${p.id}`,
          scheduled: p.status === 'SCHEDULED',
          draft: p.status === 'DRAFT',
          publishedAt: p.published ?? null,
          tags: p.labels ?? [],
          category: null,
          cover: p.images?.[0]?.url
            ? { url: p.images[0].url, alt: '', mediaId: null }
            : null,
          seoDescription: null,
        });
      }
      return { rows, next: data.nextPageToken || null };
    });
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
      new WebsiteApiError('Blogger is connected for the blog only.'),
    );
  }
  writeSeo(): Promise<void> {
    return Promise.reject(
      new WebsiteApiError('Blogger is connected for the blog only.'),
    );
  }
  readAlt(): Promise<string | null> {
    return Promise.reject(
      new WebsiteApiError('Blogger is connected for the blog only.'),
    );
  }
  writeAlt(): Promise<void> {
    return Promise.reject(
      new WebsiteApiError('Blogger is connected for the blog only.'),
    );
  }
}
