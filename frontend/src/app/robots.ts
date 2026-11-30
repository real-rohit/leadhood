import type { MetadataRoute } from 'next';
import { AI_SEARCH_BOTS, AI_TRAINING_BOTS, AI_USER_FETCHERS } from '@/lib/ai-crawlers';
import { MARKETING_ORIGIN } from '@/lib/marketing-origin';

const PRIVATE = ['/dashboard', '/admin', '/auth', '/login', '/register', '/invite', '/f/', '/site-preview', '/blog-preview', '/mcp', '/api/'];

/**
 * robots.txt for Leadhood's own host (G9.0). Business websites on their subdomains get their own
 * (site/[subdomain]/robots.txt), as the proxy rewrites those hosts before this is reached.
 * G12.1: AI answer engines and AI training bots are named and let in to the public pages (a
 * named group replaces `*` for that bot, so each keeps the same private paths out).
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: PRIVATE },
      { userAgent: [...AI_SEARCH_BOTS, ...AI_USER_FETCHERS], allow: '/', disallow: PRIVATE },
      { userAgent: [...AI_TRAINING_BOTS], allow: '/', disallow: PRIVATE },
    ],
    sitemap: `${MARKETING_ORIGIN}/sitemap.xml`,
    host: MARKETING_ORIGIN,
  };
}
