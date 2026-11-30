import { MARKETING_ORIGIN } from '@/lib/marketing-origin';
import { FEATURE_PAGES, FREE_TOOLS, INDUSTRY_PAGES } from '@/lib/marketing-pages';
import { fetchPlatformBlog } from '@/lib/platform-blog';

export const revalidate = 3600;

const line = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/[[\]]/g, '').trim();
const link = (title: string, path: string, note?: string) => `- [${line(title)}](${MARKETING_ORIGIN}${path})${note ? `: ${line(note)}` : ''}`;

/** G12.1: llms.txt for Leadhood's own host — what Leadhood is and its main pages, for AI engines. */
export async function GET() {
  let posts: { title: string; path: string; excerpt?: string }[] = [];
  try {
    const blog = await fetchPlatformBlog('/blog');
    const list = blog?.page.blocks.find((b) => b.type === 'blog_list');
    posts = (Array.isArray(list?.posts) ? (list.posts as { title: string; path: string; excerpt?: string }[]) : []).slice(0, 30);
  } catch {
    // the guide still lists the product pages
  }
  const body = [
    '# Leadhood',
    '',
    "> An AI agent that finds businesses ready to grow, and shows them how: it checks businesses live on Google through Scrapingdog's APIs (Maps, Search, AI Overview, AI Mode, reviews, jobs, news, company profiles, websites), scores each one with the source of every point, and writes a first message that offers the fix.",
    '',
    `- Website: ${MARKETING_ORIGIN}`,
    `- Pricing: ${MARKETING_ORIGIN}/pricing`,
    `- Contact: ${MARKETING_ORIGIN}/contact`,
    '',
    '## Features',
    '',
    ...FEATURE_PAGES.map((p) => link(p.name, `/features/${p.slug}`, p.description)),
    '',
    '## Industries',
    '',
    ...INDUSTRY_PAGES.map((p) => link(p.name, `/industries/${p.slug}`, p.description)),
    '',
    '## Free tools',
    '',
    ...FREE_TOOLS.map((t) => link(t.name, t.path, t.text)),
    '',
    ...(posts.length ? ['## Articles', '', ...posts.map((p) => link(p.title, p.path, p.excerpt)), ''] : []),
    '## Optional',
    '',
    link('How it works', '/how-it-works'),
    link('FAQ', '/faq'),
    link('Privacy policy', '/privacy'),
    link('Terms', '/terms'),
    '',
  ].join('\n');
  return new Response(body, { headers: { 'content-type': 'text/markdown; charset=utf-8' } });
}
