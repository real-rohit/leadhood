import { MARKETING_ORIGIN } from '@/lib/marketing-origin';
import { serverApiBase, type PublicPageResponse } from '@/lib/site-public';

/**
 * Leadhood's own blog (G9.A1): the posts of Leadhood's own organization, rendered with the same
 * renderer as every business's blog, as Leadhood.
 */
const VENTAIQ_SITE: PublicPageResponse['site'] = {
  name: 'Leadhood',
  subdomain: 'ventaiq',
  theme: 'modern',
  brand: { logoUrl: `${MARKETING_ORIGIN}/brand/leadhood-logo.svg` },
  contact: { whatsapp: '919799068266' },
  seo: {},
  version: 0,
  publishedAt: null,
};

const NAV = [
  { title: 'Home', path: '/' },
  { title: 'Blog', path: '/blog' },
];

/** `path` is the blog address: /blog, /blog/<slug>, /blog/tag/<tag> or /blog/category/<category>. Null when there's none. */
export async function fetchPlatformBlog(path: string): Promise<PublicPageResponse | null> {
  const suffix = path.replace(/^\/blog/, '');
  // A short timeout: a build or page must never hang on an API that is still waking up.
  let res: Response;
  try {
    res = await fetch(`${serverApiBase()}/public/blog${suffix}`, { next: { revalidate: 300, tags: ['platform-blog'] }, signal: AbortSignal.timeout(8000) });
  } catch {
    return null; // API asleep or unreachable: no blog rather than a broken page
  }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Blog API ${res.status}`);
  const page = (await res.json()) as PublicPageResponse['page'];
  return { site: VENTAIQ_SITE, nav: NAV, page, path, platform: true };
}

/** Blog addresses for the sitemap; empty when Leadhood's blog isn't set up. */
export async function platformBlogSitemap(): Promise<{ path: string; updatedAt: string }[]> {
  try {
    const res = await fetch(`${serverApiBase()}/public/blog/sitemap`, { next: { revalidate: 3600, tags: ['platform-blog'] }, signal: AbortSignal.timeout(8000) });
    return res.ok ? ((await res.json()) as { path: string; updatedAt: string }[]) : [];
  } catch {
    return [];
  }
}
