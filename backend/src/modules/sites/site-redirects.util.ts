import { topicOverlap } from './site-blog-ai.util.js';

/**
 * G9.4 redirects: old addresses of a site sent on to new ones. Paths are compared in one form
 * (leading slash, no trailing slash, no query or fragment, lower-case), so "/About-Us/" and
 * "/about-us" are the same address.
 */

export const MAX_PATH = 300;
/** Not-found addresses kept per site (the rest are dropped, so bots can't fill the table). */
export const MAX_NOT_FOUND = 300;

/** A full URL or a path → "/a/b"; null when it isn't a usable address. */
export function normalizePath(input: string): string | null {
  let value = String(input ?? '').trim();
  if (!value) return null;
  try {
    if (/^https?:\/\//i.test(value)) value = new URL(value).pathname;
  } catch {
    return null;
  }
  value = value.split(/[?#]/)[0];
  try {
    value = decodeURI(value);
  } catch {
    // Keep the raw form when it isn't valid percent-encoding.
  }
  value = `/${value}`
    .replace(/\/{2,}/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (!value) value = '/';
  const unsafe = [...value].some((ch) => ch < ' ' || '<>"\\'.includes(ch));
  if (value.length > MAX_PATH || unsafe) return null;
  return value;
}

/** Scanners probing for other software: never logged, never suggested. */
const JUNK =
  /(^\/(wp-|xmlrpc|cgi-bin|admin|phpmyadmin|\.)|\.(php|asp|aspx|jsp|env|ini|sql|bak|git|ya?ml|cgi)$|\/\.|(^|\/)(vendor|node_modules)\/)/i;

export function isJunkPath(path: string): boolean {
  return JUNK.test(path);
}

/** The words of a path: "/products/italian-marble.html" → "products italian marble". */
const pathWords = (path: string) =>
  path
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[/_-]+/g, ' ')
    .trim();

/**
 * The live page a missing address most likely meant: the one sharing the most words with it,
 * or the page with the same last part. Null when nothing is close.
 */
export function suggestTarget(path: string, live: string[]): string | null {
  const last = path.split('/').filter(Boolean).pop() ?? '';
  const sameLast = live.find(
    (p) => p !== '/' && p.split('/').filter(Boolean).pop() === last,
  );
  if (sameLast) return sameLast;
  let best: { path: string; score: number } | null = null;
  for (const p of live) {
    if (p === '/') continue;
    const score = topicOverlap(pathWords(path), pathWords(p));
    if (score >= 0.5 && (!best || score > best.score))
      best = { path: p, score };
  }
  return best?.path ?? null;
}

/**
 * Follows a redirect chain to its end (at most a few hops); null for a loop. Each hop is a
 * lookup in the site's redirects map.
 */
export function finalTarget(
  from: string,
  redirects: Map<string, string>,
  maxHops = 5,
): string | null {
  const seen = new Set([from]);
  let to = redirects.get(from) ?? null;
  for (let hop = 0; to && hop < maxHops; hop++) {
    if (seen.has(to)) return null;
    seen.add(to);
    const next = redirects.get(to);
    if (!next) return to;
    to = next;
  }
  return null;
}
