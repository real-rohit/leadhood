/**
 * Leadhood's own public address (G9.0). The app also answers on other domains (ventaiq.in), so
 * every public marketing page names this one as canonical, and the sitemap uses it.
 */
export const MARKETING_ORIGIN = (process.env.NEXT_PUBLIC_MARKETING_ORIGIN || 'https://app.ventaiq.ai').replace(/\/+$/, '');

/** Public marketing pages, for the sitemap (the home page first). */
export const MARKETING_PAGES = [
  '/',
  '/features',
  '/how-it-works',
  '/problem',
  '/pricing',
  '/faq',
  '/contact',
  '/privacy',
  '/terms',
  '/refund-policy',
  '/shipping-policy',
] as const;

export const canonical = (path: string) => ({ canonical: `${MARKETING_ORIGIN}${path === '/' ? '/' : path}` });
