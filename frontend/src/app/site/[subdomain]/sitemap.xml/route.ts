import { fetchSiteDomain, serverApiBase, siteOrigin } from '@/lib/site-public';

export const revalidate = 3600;

export async function GET(_req: Request, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params;
  const sub = subdomain.toLowerCase();
  const res = await fetch(`${serverApiBase()}/public/sites/${encodeURIComponent(sub)}/sitemap`, {
    next: { revalidate: 3600 },
  });
  if (!res.ok) return new Response('Not found', { status: 404 });
  const entries = (await res.json()) as { path: string; updatedAt: string }[];
  const origin = siteOrigin(sub, await fetchSiteDomain(sub)) ?? '';
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries
  .map(
    (e) =>
      `  <url><loc>${esc(`${origin}${origin ? (e.path === '/' ? '' : e.path) : `/site/${sub}${e.path === '/' ? '' : e.path}`}`)}</loc><lastmod>${esc(e.updatedAt.slice(0, 10))}</lastmod></url>`,
  )
  .join('\n')}
</urlset>`;
  return new Response(body, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
}
