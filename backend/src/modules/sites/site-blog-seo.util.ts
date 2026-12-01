import { topicOverlap } from './site-blog-ai.util.js';

/**
 * G9.6 search numbers for blog posts, and the suggestions made from them: write about a search
 * no post answers yet, and merge two posts that compete for the same search.
 */

export interface PageQueryRow {
  query: string;
  page: string;
  clicks: number;
  impressions: number;
  /** Impressions × position, summed (divide by impressions for the average). */
  weighted: number;
}

/** "/blog/slug" of a page URL, or null. */
export function blogPathOf(pageUrl: string): string | null {
  try {
    const path = new URL(pageUrl).pathname.replace(/\/+$/, '');
    const m = path.match(/\/blog\/([^/]+)$/);
    return m && !path.includes('/blog/tag/') ? `/blog/${m[1]}` : null;
  } catch {
    return null;
  }
}

export interface PostSearch {
  clicks: number;
  impressions: number;
  position: number | null;
  searches: {
    query: string;
    clicks: number;
    impressions: number;
    position: number;
  }[];
}

/** Per post path: clicks, times shown, average position and its top searches. */
export function searchesByPost(
  rows: PageQueryRow[],
  top = 5,
): Map<string, PostSearch> {
  const byPath = new Map<string, Map<string, PageQueryRow>>();
  for (const r of rows) {
    const path = blogPathOf(r.page);
    if (!path) continue;
    const queries = byPath.get(path) ?? new Map<string, PageQueryRow>();
    const q = queries.get(r.query) ?? {
      ...r,
      clicks: 0,
      impressions: 0,
      weighted: 0,
    };
    q.clicks += r.clicks;
    q.impressions += r.impressions;
    q.weighted += r.weighted;
    queries.set(r.query, q);
    byPath.set(path, queries);
  }
  const out = new Map<string, PostSearch>();
  for (const [path, queries] of byPath) {
    const list = [...queries.values()];
    const impressions = list.reduce((n, q) => n + q.impressions, 0);
    const weighted = list.reduce((n, q) => n + q.weighted, 0);
    out.set(path, {
      clicks: list.reduce((n, q) => n + q.clicks, 0),
      impressions,
      position: impressions
        ? Math.round((weighted / impressions) * 10) / 10
        : null,
      searches: list
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
        .slice(0, top)
        .map((q) => ({
          query: q.query,
          clicks: q.clicks,
          impressions: q.impressions,
          position:
            Math.round((q.weighted / Math.max(1, q.impressions)) * 10) / 10,
        })),
    });
  }
  return out;
}

export interface MergeSuggestion {
  query: string;
  posts: { path: string; impressions: number; position: number }[];
}

/** A search counts for a post from this many times shown. */
const MIN_SHOWN = 10;

/**
 * Searches for which Google shows two or more of the business's posts, each a fair share of
 * the time: the posts compete, and one stronger post (the other merged in, or redirected)
 * usually ranks better.
 */
export function mergeSuggestions(
  rows: PageQueryRow[],
  limit = 5,
): MergeSuggestion[] {
  const byQuery = new Map<
    string,
    Map<string, { impressions: number; weighted: number }>
  >();
  for (const r of rows) {
    const path = blogPathOf(r.page);
    if (!path) continue;
    const posts = byQuery.get(r.query) ?? new Map();
    const p = posts.get(path) ?? { impressions: 0, weighted: 0 };
    p.impressions += r.impressions;
    p.weighted += r.weighted;
    posts.set(path, p);
    byQuery.set(r.query, posts);
  }
  const out: (MergeSuggestion & { total: number })[] = [];
  for (const [query, posts] of byQuery) {
    const list = [...posts.entries()]
      .map(([path, p]) => ({
        path,
        impressions: p.impressions,
        position:
          Math.round((p.weighted / Math.max(1, p.impressions)) * 10) / 10,
      }))
      .filter((p) => p.impressions >= MIN_SHOWN)
      .sort((a, b) => b.impressions - a.impressions);
    if (list.length < 2 || list[1].impressions < list[0].impressions * 0.2)
      continue;
    out.push({
      query,
      posts: list.slice(0, 3),
      total: list.reduce((n, p) => n + p.impressions, 0),
    });
  }
  // One suggestion per pair of posts (the biggest search for it).
  const seen = new Set<string>();
  return out
    .sort((a, b) => b.total - a.total)
    .filter((s) => {
      const pair = s.posts
        .slice(0, 2)
        .map((p) => p.path)
        .sort()
        .join('|');
      if (seen.has(pair)) return false;
      seen.add(pair);
      return true;
    })
    .slice(0, limit)
    .map(({ query, posts }) => ({ query, posts }));
}

export interface WriteSuggestion {
  query: string;
  impressions: number;
  position: number;
}

/** Searches the site is on page two for that no post is about yet. */
export function writeSuggestions(
  nearPageOne: { key: string; impressions: number; position: number | null }[],
  posts: { title: string; tags: string[] }[],
  limit = 5,
): WriteSuggestion[] {
  return nearPageOne
    .filter(
      (q) =>
        !posts.some(
          (p) => topicOverlap(q.key, `${p.title} ${p.tags.join(' ')}`) >= 0.6,
        ),
    )
    .slice(0, limit)
    .map((q) => ({
      query: q.key,
      impressions: q.impressions,
      position: Math.round((q.position ?? 15) * 10) / 10,
    }));
}
