import { fetchSiteMount, serverApiBase, siteOrigin } from '@/lib/site-public';

export const revalidate = 600;

type FeedItem = {
  title: string;
  path: string;
  excerpt: string;
  publishedAt: string;
  updatedAt: string;
  coverUrl: string | null;
  category: string | null;
  tags: string[];
  author: string | null;
};

/** G11.4: the site blog's RSS feed (for email tools, readers and other sites). */
export async function GET(_req: Request, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params;
  const sub = subdomain.toLowerCase();
  const res = await fetch(`${serverApiBase()}/public/sites/${encodeURIComponent(sub)}/blog-feed`, {
    next: { revalidate: 600 },
  });
  if (!res.ok) return new Response('Not found', { status: 404 });
  const { siteName, items } = (await res.json()) as { siteName: string; items: FeedItem[] };
  // G11.6: a blog at company.com/blog: the feed's links point there.
  const mount = await fetchSiteMount(sub);
  const origin = mount.blogOrigin ?? siteOrigin(sub, mount.domain);
  // G11.5: a post whose page sends readers to the business's website links there.
  const url = (path: string) => (/^https?:\/\//.test(path) ? path : origin ? `${origin}${path}` : `/site/${sub}${path}`);
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
<channel>
  <title>${esc(`${siteName} — Blog`)}</title>
  <link>${esc(url('/blog'))}</link>
  <description>${esc(`Articles from ${siteName}`)}</description>
  <atom:link href="${esc(url('/rss.xml'))}" rel="self" type="application/rss+xml" />
${items
  .map(
    (i) => `  <item>
    <title>${esc(i.title)}</title>
    <link>${esc(url(i.path))}</link>
    <guid isPermaLink="true">${esc(url(i.path))}</guid>
    <pubDate>${new Date(i.publishedAt).toUTCString()}</pubDate>
    <description>${esc(i.excerpt)}</description>${i.category ? `\n    <category>${esc(i.category)}</category>` : ''}${i.tags.map((t) => `\n    <category>${esc(t)}</category>`).join('')}${i.coverUrl ? `\n    <enclosure url="${esc(i.coverUrl)}" type="image/jpeg" length="0" />` : ''}
  </item>`,
  )
  .join('\n')}
</channel>
</rss>`;
  return new Response(body, { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } });
}
