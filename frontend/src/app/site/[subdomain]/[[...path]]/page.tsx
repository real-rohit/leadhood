import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { SiteRenderer, siteJsonLd } from '@/components/site/SiteRenderer';
import { fetchPublicPage, fetchRedirect, pageOrigin, pathFromSegments } from '@/lib/site-public';

type Props = { params: Promise<{ subdomain: string; path?: string[] }> };

// Rendered on first visit, then served from cache and refreshed at most once a minute.
export const revalidate = 60;

async function load(params: Props['params']) {
  const { subdomain, path } = await params;
  const got = await fetchPublicPage(subdomain.toLowerCase(), pathFromSegments(path));
  // G11.5: a post live on the business's website: its page sends readers there.
  const redirect = got && 'redirect' in got ? got.redirect : null;
  const data = got && !('redirect' in got) ? got : null;
  return { subdomain: subdomain.toLowerCase(), data, redirect };
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { subdomain, data, redirect } = await load(params);
  if (redirect) return { alternates: { canonical: redirect } };
  if (!data) return { title: { absolute: 'Not found' }, robots: { index: false } };
  const { site, page, path } = data;
  const title =
    page.seo.title || (path === '/' ? site.seo.title || site.name : `${page.title} | ${site.name}`);
  // Each page its own description: its SEO text, else its first paragraph, else the site's.
  const firstText = page.blocks.find((b) => b.type === 'text' && typeof b.body === 'string' && b.body.trim());
  const ownText = path !== '/' && firstText ? String(firstText.body).replace(/\s+/g, ' ').trim() : '';
  const description =
    page.seo.description ||
    (ownText ? (ownText.length > 155 ? `${ownText.slice(0, 152).replace(/\s+\S*$/, '')}…` : ownText) : '') ||
    site.seo.description ||
    undefined;
  const image = page.seo.ogImage || site.seo.ogImage || site.brand.logoUrl;
  const origin = pageOrigin(site, path);
  const article = page.blocks.find((b) => b.type === 'article');
  return {
    title: { absolute: title },
    description,
    // A post can name another address as its main copy (G10.2).
    ...(page.seo.canonical
      ? { alternates: { canonical: page.seo.canonical } }
      : origin
        ? { alternates: { canonical: `${origin}${path === '/' ? '' : path}` } }
        : {}),
    openGraph: {
      title: page.seo.ogTitle || title,
      ...(page.seo.ogDescription || description ? { description: page.seo.ogDescription || description } : {}),
      siteName: site.name,
      ...(article
        ? { type: 'article' as const, publishedTime: String(article.publishedAt), modifiedTime: String(article.updatedAt) }
        : { type: 'website' as const }),
      ...(image ? { images: [image] } : {}),
      ...(origin ? { url: `${origin}${path === '/' ? '' : path}` } : {}),
    },
    icons: site.brand.logoUrl ? { icon: site.brand.logoUrl } : undefined,
    // Blog tag pages are thin lists, and local pages (G9.5) without enough of their own words:
    // crawled for links, kept out of results.
    ...(path.startsWith('/blog/tag/') || page.seo.noindex || page.seo.nofollow
      ? { robots: { index: !(path.startsWith('/blog/tag/') || page.seo.noindex), follow: !page.seo.nofollow } }
      : {}),
  };
}

export default async function SitePage({ params }: Props) {
  const { subdomain, data, redirect } = await load(params);
  if (redirect) permanentRedirect(redirect);
  // On the site's own host links are root-relative; in path mode they stay under /site/{sub}.
  const linkBase = process.env.NEXT_PUBLIC_SITES_ROOT_DOMAIN ? '' : `/site/${subdomain}`;
  if (!data) {
    // G9.4: an old address the owner (or a site import) redirected goes on to its new page.
    const to = await fetchRedirect(subdomain, pathFromSegments((await params).path));
    if (to) permanentRedirect(encodeURI(`${linkBase}${to === '/' ? '' : to}` || '/'));
    notFound();
  }
  return (
    <>
      <script
        type="application/ld+json"
        // JSON-LD with "<" escaped (see siteJsonLd).
        dangerouslySetInnerHTML={{ __html: siteJsonLd(data, pageOrigin(data.site, data.path)) }}
      />
      <SiteRenderer data={data} linkBase={linkBase} />
    </>
  );
}
