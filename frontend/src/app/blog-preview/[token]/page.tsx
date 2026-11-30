import { SiteRenderer } from '@/components/site/SiteRenderer';
import { serverApiBase, siteOrigin, type PublicPageResponse } from '@/lib/site-public';

type Props = { params: Promise<{ token: string }> };

/** G10.5: a blog post shared before publishing (a 7-day link). Always fresh, never indexed. */
export default async function SharedBlogPreview({ params }: Props) {
  const { token } = await params;
  const res = await fetch(`${serverApiBase()}/public/blog-preview/${encodeURIComponent(token)}`, { cache: 'no-store' });
  if (!res.ok) {
    return (
      <main style={{ maxWidth: 560, margin: '80px auto', padding: '0 16px', fontFamily: 'system-ui, sans-serif', textAlign: 'center' }}>
        <h1 style={{ fontSize: 22 }}>This preview link has ended</h1>
        <p>It has expired or was stopped. Ask for a new link.</p>
      </main>
    );
  }
  const data = (await res.json()) as PublicPageResponse;
  const origin = siteOrigin(data.site.subdomain, data.site.domain);
  return <SiteRenderer data={{ ...data, preview: true }} linkBase={origin ?? `/site/${data.site.subdomain}`} />;
}
