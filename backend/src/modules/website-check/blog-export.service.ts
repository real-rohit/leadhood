import { Injectable } from '@nestjs/common';
import type { SitePostShare } from '../../core/database/schema/sites.js';
import type { WebsitePlatform } from '../../core/database/schema/marketing_growth.js';
import { SiteBlogService } from '../sites/site-blog.service.js';
import { WebsiteApplyService } from './website-apply.service.js';
import { importedExport } from '../sites/blog-publishing.util.js';

type SiteShare = Extract<SitePostShare, { externalId: string }>;

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** The article's text for another site, ending with its tracked WhatsApp button. */
export function exportHtml(html: string, whatsappUrl: string | null): string {
  return whatsappUrl
    ? `${html}<p><a href="${esc(whatsappUrl)}" target="_blank" rel="noopener">Questions? Chat with us on WhatsApp</a></p>`
    : html;
}

/** The newest copy of the post on this platform (the one sending again updates). */
export function lastSiteShare(
  shared: SitePostShare[],
  platform: WebsitePlatform,
): SiteShare | null {
  const hits = shared.filter(
    (x): x is SiteShare => x.kind === platform && 'externalId' in x,
  );
  return hits.length ? hits[hits.length - 1] : null;
}

/**
 * G9.7: a Leadhood blog post saved as a draft on the business's own WordPress or Shopify site,
 * through the G7.3 connection. Its WhatsApp button is the post's tracked link, so enquiries from
 * that site count for the post too. The owner publishes it there.
 * G10.6: with its SEO fields, slug, category and tags; sending again updates the same article,
 * and Leadhood shows whether it was published there.
 */
@Injectable()
export class BlogExportService {
  constructor(
    private readonly blog: SiteBlogService,
    private readonly apply: WebsiteApplyService,
  ) {}

  async send(
    organizationId: string,
    postId: string,
    /** G11.4: publish it there too (now or at a time); default: a draft / keep its status. */
    publish?: { mode: 'draft' | 'publish'; at?: string | null },
  ) {
    const { post, html, cover, whatsappUrl, authorName, media } =
      await this.blog.exportable(organizationId, postId);
    // G11.4: when articles live on the Leadhood site, the website copy points Google there.
    const publishing = await this.blog.publishing(organizationId);
    const ventaiqUrl =
      publishing.mainAddress === 'ventaiq'
        ? await this.blog.publicPostUrl(organizationId, post.slug)
        : null;
    const conn = await this.apply.connection(organizationId);
    const before = conn ? lastSiteShare(post.shared, conn.platform) : null;
    // G11.5: an imported post keeps the site's own text and description until changed here.
    const imported = importedExport(before, post.bodyHtml);
    const out = await this.apply.sendDraftArticle(organizationId, {
      media,
      title: post.title,
      html: exportHtml(html, whatsappUrl),
      excerpt: post.excerpt,
      author: authorName,
      tags: post.tags,
      imageUrl: cover?.url ?? null,
      imageAlt: cover?.alt ?? null,
      slug: post.slug,
      category: post.category,
      siteName: authorName ?? '',
      seo: {
        title: post.seo.title ?? null,
        description:
          post.seo.description ??
          (imported.summaryAsDescription ? post.excerpt : null) ??
          null,
        focusKeyphrase: post.seo.focusKeyphrase ?? null,
        canonical: post.seo.canonical ?? ventaiqUrl ?? null,
        ogTitle: post.seo.ogTitle ?? null,
        ogDescription: post.seo.ogDescription ?? null,
        noindex: post.seo.noindex ?? false,
        nofollow: post.seo.nofollow ?? false,
      },
      existingId: before?.externalId ?? null,
      knownMedia: before?.media ?? {},
      ...(imported.keepText ? { keepText: true } : {}),
      ...(publish ? { publish } : {}),
    });
    const now = new Date().toISOString();
    await this.blog.upsertSiteShare(organizationId, postId, {
      kind: out.platform,
      externalId: out.id,
      editUrl: out.editUrl,
      at: now,
      published: out.published,
      link: out.link,
      checkedAt: now,
      seoSent: out.seoSent,
      media: { ...(before?.media ?? {}), ...out.media },
      // G11.5: still marked as imported; the text hash follows what the site now has.
      ...(before?.imported
        ? {
            imported: true,
            importedText: imported.keepText ? before.importedText : undefined,
          }
        : {}),
    });
    return out;
  }

  /** G10.6: whether the copy on the business's site is still there and published (looked up now). */
  async status(organizationId: string, postId: string) {
    const post = await this.blog.get(organizationId, postId);
    const conn = await this.apply.connection(organizationId);
    if (!conn) return null;
    const share = lastSiteShare(post.shared, conn.platform);
    if (!share) return null;
    const found = await this.apply.articleStatus(
      organizationId,
      share.externalId,
    );
    const now = new Date().toISOString();
    if (found === undefined) return { ...share, missing: false };
    if (found === null) {
      // Deleted there: the next send makes a new draft.
      return { ...share, missing: true };
    }
    const next = {
      ...share,
      published: found.published,
      link: found.link ?? share.link ?? null,
      checkedAt: now,
    };
    await this.blog.upsertSiteShare(organizationId, postId, next);
    return { ...next, missing: false };
  }
}
