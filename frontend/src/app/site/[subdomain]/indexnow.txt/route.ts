import { serverApiBase } from '@/lib/site-public';

export const revalidate = 86400;

/** G11.4: the site's IndexNow key, so Bing and others accept "this post is new" pings for it. */
export async function GET(_req: Request, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params;
  const res = await fetch(`${serverApiBase()}/public/sites/${encodeURIComponent(subdomain.toLowerCase())}/indexnow-key`, {
    next: { revalidate: 86400 },
  });
  if (!res.ok) return new Response('Not found', { status: 404 });
  const { key } = (await res.json()) as { key: string };
  return new Response(key, { headers: { 'content-type': 'text/plain; charset=utf-8' } });
}
