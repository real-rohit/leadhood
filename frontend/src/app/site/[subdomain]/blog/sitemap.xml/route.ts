import { fetchSiteMount, serverApiBase, siteOrigin } from '@/lib/site-public';

export const revalidate = 3600;

/**
 * G11.6: the blog's own sitemap at /blog/sitemap.xml. For a blog at company.com/blog the owner
 * adds https://company.com/blog/sitemap.xml in Google Search Console (a sitemap lists one host).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params;
  const sub = subdomain.toLowerCase();
  const res = await fetch(`${serverApiBase()}/public/sites/${encodeURIComponent(sub)}/blog-sitemap`, {
    next: { revalidate: 3600 },
  });
  if (!res.ok) return new Response('Not found', { status: 404 });
  const entries = (await res.json()) as { path: string; updatedAt: string }[];
  const mount = await fetchSiteMount(sub);
  const origin = mount.blogOrigin ?? siteOrigin(sub, mount.domain) ?? '';
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (e) =>
      `  <url><loc>${esc(origin ? `${origin}${e.path}` : `/site/${sub}${e.path}`)}</loc><lastmod>${esc(e.updatedAt.slice(0, 10))}</lastmod></url>`,
  )
  .join('\n')}
</urlset>`;
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}
