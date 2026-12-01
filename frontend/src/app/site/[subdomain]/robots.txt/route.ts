import { aiRobots } from '@/lib/ai-crawlers';
import { fetchSiteAi, fetchSiteDomain, siteOrigin } from '@/lib/site-public';

/**
 * The site's robots.txt. G12.1: AI answer engines (ChatGPT search, Claude, Perplexity, Apple and
 * others) are named and let in, so the site can be cited; AI model training follows the owner's
 * choice (Website → Settings). Google's AI Overviews and AI Mode come from Googlebot (always in).
 */
export async function GET(_req: Request, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params;
  const sub = subdomain.toLowerCase();
  const origin = siteOrigin(sub, await fetchSiteDomain(sub));
  const base = origin ?? `/site/${sub}`;
  const ai = await fetchSiteAi(sub);
  return new Response(aiRobots({ sitemap: `${base}/sitemap.xml`, llms: `${base}/llms.txt`, training: ai?.aiTraining ?? 'allow' }), {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
