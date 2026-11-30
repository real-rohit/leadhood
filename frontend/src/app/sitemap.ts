import type { MetadataRoute } from 'next';
import { MARKETING_ORIGIN, MARKETING_PAGES } from '@/lib/marketing-origin';
import { platformBlogSitemap } from '@/lib/platform-blog';
import { FEATURE_PAGES, FREE_TOOLS, INDUSTRY_PAGES } from '@/lib/marketing-pages';

export const revalidate = 3600;

/** sitemap.xml for Leadhood's own public pages (G9.0), feature and industry pages (G9.A2) and blog posts (G9.A1). */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const blog = await platformBlogSitemap();
  return [
    ...MARKETING_PAGES.map((path) => ({
      url: `${MARKETING_ORIGIN}${path}`,
      changeFrequency: (path === '/' ? 'weekly' : 'yearly') as 'weekly' | 'yearly',
      priority: path === '/' ? 1 : 0.3,
    })),
    ...[
      '/industries',
      ...FEATURE_PAGES.map((p) => `/features/${p.slug}`),
      ...INDUSTRY_PAGES.map((p) => `/industries/${p.slug}`),
      '/tools',
      ...FREE_TOOLS.map((t) => t.path),
    ].map((path) => ({ url: `${MARKETING_ORIGIN}${path}`, changeFrequency: 'monthly' as const, priority: 0.7 })),
    ...blog.map((e) => ({ url: `${MARKETING_ORIGIN}${e.path}`, lastModified: e.updatedAt })),
  ];
}
