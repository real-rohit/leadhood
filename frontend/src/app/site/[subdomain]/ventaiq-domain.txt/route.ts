import { serverApiBase } from '@/lib/site-public';

export const dynamic = 'force-dynamic';

/**
 * G11.6: the site's domain token. Leadhood opens https://<own domain>/ventaiq-domain.txt and
 * compares it, which proves the domain has its certificate and serves this site.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params;
  const res = await fetch(`${serverApiBase()}/public/sites/${encodeURIComponent(subdomain.toLowerCase())}/domain`, {
    cache: 'no-store',
  });
  if (!res.ok) return new Response('Not found', { status: 404 });
  const { token } = (await res.json()) as { token: string };
  return new Response(token, { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
}
