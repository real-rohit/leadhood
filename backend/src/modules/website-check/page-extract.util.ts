import * as cheerio from 'cheerio';
import { WIDGET_SRC } from './website-widget.util.js';

/** G7.1: what the checks need from one page, and the rules for crawling politely. */

const BLOCK_TAGS =
  'address, article, aside, blockquote, br, dd, div, dl, dt, figcaption, figure, footer, form, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul, button, option';

export interface PageFacts {
  url: string;
  status: number;
  title: string;
  description: string;
  h1: string[];
  canonical: string | null;
  viewport: boolean;
  noindex: boolean;
  lang: string | null;
  /** Same-site links, absolute, without fragments or tracking parameters. */
  links: string[];
  images: number;
  imagesWithoutAlt: number;
  /** Addresses of up to 10 photos without a description, for alt-text suggestions (G7.2). */
  missingAlt: string[];
  words: number;
  /** Lower-case visible text, capped, for matching against the CRM. */
  text: string;
  /** The first words as written, for the fix pack (G7.2). */
  excerpt: string;
  /** The Leadhood script (G7.5) is on this page. */
  widget: boolean;
  schemaTypes: string[];
  whatsapp: boolean;
  tel: string[];
  form: boolean;
  ogImage: boolean;
  googleMaps: boolean;
}

const SKIP_EXT =
  /\.(pdf|jpe?g|png|gif|webp|svg|ico|zip|rar|mp4|mov|avi|mp3|wav|docx?|xlsx?|pptx?|css|js|json|xml|txt)$/i;

/** Same site: the same host, with or without "www.". */
export function sameSite(a: URL, b: URL): boolean {
  const strip = (h: string) => h.toLowerCase().replace(/^www\./, '');
  return strip(a.hostname) === strip(b.hostname);
}

/** One spelling per page: no fragment, no tracking parameters, no trailing slash (except root). */
export function normalizeLink(href: string, base: URL): URL | null {
  try {
    const url = new URL(href, base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid|gclid|ref$|mc_)/i.test(key))
        url.searchParams.delete(key);
    }
    if (url.pathname.length > 1)
      url.pathname = url.pathname.replace(/\/+$/, '');
    return url;
  } catch {
    return null;
  }
}

export function isCrawlable(url: URL): boolean {
  return !SKIP_EXT.test(url.pathname);
}

function schemaTypesOf(json: unknown, out: Set<string>, depth = 0) {
  if (depth > 6 || !json) return;
  if (Array.isArray(json)) {
    for (const item of json) schemaTypesOf(item, out, depth + 1);
    return;
  }
  if (typeof json !== 'object') return;
  const obj = json as Record<string, unknown>;
  const type = obj['@type'];
  for (const t of Array.isArray(type) ? type : [type]) {
    if (typeof t === 'string') out.add(t);
  }
  if (obj['@graph']) schemaTypesOf(obj['@graph'], out, depth + 1);
}

export function extractPage(
  html: string,
  pageUrl: string,
  status: number,
): PageFacts {
  const $ = cheerio.load(html);
  const base = new URL(pageUrl);
  const baseHref = $('base[href]').attr('href');
  const linkBase = baseHref ? (normalizeLink(baseHref, base) ?? base) : base;

  const schema = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      schemaTypesOf(JSON.parse($(el).text()), schema);
    } catch {
      // invalid JSON-LD is reported by its absence
    }
  });

  const links = new Set<string>();
  let whatsapp = false;
  let googleMaps = false;
  const tel = new Set<string>();
  $('a[href]').each((_, el) => {
    const href = ($(el).attr('href') || '').trim();
    if (
      /^(https?:\/\/)?(wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com|web\.whatsapp\.com)|^whatsapp:/i.test(
        href,
      )
    )
      whatsapp = true;
    if (
      /google\.[a-z.]+\/maps|maps\.app\.goo\.gl|g\.page|goo\.gl\/maps/i.test(
        href,
      )
    )
      googleMaps = true;
    if (/^tel:/i.test(href)) tel.add(href.replace(/[^\d+]/g, ''));
    const url = normalizeLink(href, linkBase);
    if (url && sameSite(url, base) && isCrawlable(url))
      links.add(url.toString());
  });
  if ($('iframe[src*="google.com/maps"], iframe[src*="maps.google"]').length)
    googleMaps = true;

  const images = $('img');
  let withoutAlt = 0;
  const missingAlt: string[] = [];
  images.each((_, el) => {
    if (($(el).attr('alt') || '').trim()) return;
    withoutAlt += 1;
    const src = $(el).attr('src') || $(el).attr('data-src') || '';
    if (missingAlt.length < 10 && src && !src.startsWith('data:')) {
      try {
        missingAlt.push(new URL(src, linkBase).toString());
      } catch {
        // an unparseable src is still counted
      }
    }
  });

  const widget = $('script[src]')
    .toArray()
    .some((el) => WIDGET_SRC.test($(el).attr('src') ?? ''));
  $('script, style, noscript, template, svg').remove();
  // Block elements end a word: "<li>Home</li><li>About</li>" reads "Home About", not "HomeAbout".
  $(BLOCK_TAGS).after('\n');
  const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
  const text = squash($('body').text());
  // The excerpt is the page's own words: menus, header and footer are the same on every page.
  $('nav, header, footer, [role="navigation"]').remove();
  const main = $('main').first();
  // One line per block, so a heading never runs into the sentence after it.
  const excerpt = (main.length ? main : $('body'))
    .text()
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
    .slice(0, 600);
  const robots = (
    $('meta[name="robots" i]').attr('content') || ''
  ).toLowerCase();

  return {
    url: pageUrl,
    status,
    title: $('title').first().text().replace(/\s+/g, ' ').trim(),
    description: ($('meta[name="description" i]').attr('content') || '').trim(),
    h1: $('h1')
      .map((_, el) => $(el).text().replace(/\s+/g, ' ').trim())
      .get()
      .filter(Boolean),
    canonical: $('link[rel="canonical" i]').attr('href') || null,
    viewport: $('meta[name="viewport" i]').length > 0,
    noindex: robots.includes('noindex'),
    lang: $('html').attr('lang') || null,
    links: [...links],
    images: images.length,
    imagesWithoutAlt: withoutAlt,
    missingAlt,
    words: text ? text.split(' ').length : 0,
    text: text.toLowerCase().slice(0, 30_000),
    excerpt,
    widget,
    schemaTypes: [...schema],
    whatsapp,
    tel: [...tel],
    form: $('form').length > 0,
    ogImage: $('meta[property="og:image" i]').length > 0,
    googleMaps,
  };
}

export interface RobotsRules {
  isAllowed: (path: string) => boolean;
  sitemaps: string[];
}

/** robots.txt groups for "*" (and our own name); the longest matching rule wins, Allow on a tie. */
export function parseRobots(text: string | null): RobotsRules {
  const rules: { allow: boolean; path: string }[] = [];
  const sitemaps: string[] = [];
  let applies = false;
  let lastWasAgent = false;
  for (const raw of (text || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'sitemap') {
      sitemaps.push(value);
      continue;
    }
    if (key === 'user-agent') {
      const ours = value === '*' || /ventaiq/i.test(value);
      applies = lastWasAgent ? applies || ours : ours;
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!applies) continue;
    if (key === 'disallow' && value) rules.push({ allow: false, path: value });
    if (key === 'allow' && value) rules.push({ allow: true, path: value });
  }
  const matches = (rule: string, path: string) => {
    const re = new RegExp(
      '^' +
        rule
          .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '.*')
          .replace(/\\\$$/, '$'),
    );
    return re.test(path);
  };
  return {
    sitemaps,
    isAllowed: (path) => {
      let best: { allow: boolean; path: string } | null = null;
      for (const r of rules) {
        if (!matches(r.path, path)) continue;
        if (
          !best ||
          r.path.length > best.path.length ||
          (r.path.length === best.path.length && r.allow)
        )
          best = r;
      }
      return best ? best.allow : true;
    },
  };
}
