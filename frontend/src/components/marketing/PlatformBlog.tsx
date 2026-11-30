import type { Metadata } from 'next';
import { SiteRenderer, siteJsonLd } from '@/components/site/SiteRenderer';
import { MARKETING_ORIGIN } from '@/lib/marketing-origin';
import type { PublicPageResponse } from '@/lib/site-public';

/** Page metadata for Leadhood's own blog (G9.A1): one canonical address on app.ventaiq.ai. */
export function platformBlogMetadata(data: PublicPageResponse | null): Metadata {
  if (!data) return { title: { absolute: 'Not found | Leadhood' }, robots: { index: false } };
  const { page, path } = data;
  const article = page.blocks.find((b) => b.type === 'article');
  const title = page.seo.title || `${page.title} | Leadhood`;
  const url = `${MARKETING_ORIGIN}${path}`;
  return {
    title: { absolute: title },
    description: page.seo.description,
    alternates: { canonical: url },
    openGraph: {
      title,
      ...(page.seo.description ? { description: page.seo.description } : {}),
      siteName: 'Leadhood',
      url,
      ...(page.seo.ogImage ? { images: [page.seo.ogImage] } : {}),
      ...(article
        ? { type: 'article' as const, publishedTime: String(article.publishedAt), modifiedTime: String(article.updatedAt) }
        : { type: 'website' as const }),
    },
  };
}

export function PlatformBlog({ data }: { data: PublicPageResponse }) {
  return (
    <>
      <script
        type="application/ld+json"
        // JSON-LD with "<" escaped (see siteJsonLd).
        dangerouslySetInnerHTML={{ __html: siteJsonLd(data, MARKETING_ORIGIN) }}
      />
      <SiteRenderer data={data} linkBase="" />
    </>
  );
}
