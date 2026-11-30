import { fetchSiteAi } from '@/lib/site-public';

/** G12.1: the site's llms.txt — a short Markdown guide for AI engines (llmstxt.org). */
export async function GET(_req: Request, { params }: { params: Promise<{ subdomain: string }> }) {
  const { subdomain } = await params;
  const ai = await fetchSiteAi(subdomain.toLowerCase());
  if (!ai?.llms) return new Response('Not found', { status: 404 });
  return new Response(ai.llms, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
}

export const revalidate = 600;
