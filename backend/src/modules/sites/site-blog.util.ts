import sanitizeHtml, {
  type IOptions as SanitizeHtmlOptions,
} from 'sanitize-html';
import { normalizePageSlug } from './site-blocks.util.js';

/**
 * G9.1 blog: what a post may contain, its address and tags, and the numbers shown with it.
 * The editor's HTML is cleaned here before it is saved, so nothing a post holds can run.
 */

/** G10.3: the boxes a post can have. */
export const CALLOUTS = ['tip', 'warning', 'note', 'takeaways'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REL_WORDS = ['nofollow', 'sponsored', 'ugc'];

/** The rel words a link keeps: nofollow / sponsored / ugc, plus noopener noreferrer for new tabs. */
export function linkRel(rel: string | undefined, newTab: boolean): string {
  const words = new Set(
    String(rel ?? '')
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => REL_WORDS.includes(w)),
  );
  if (newTab) {
    words.add('noopener');
    words.add('noreferrer');
  }
  return [...words].join(' ');
}

/** G11.2: a source's address (http or https), else null. */
export function sourceUrl(src: string): string | null {
  try {
    const url = new URL(src);
    return url.protocol === 'https:' || url.protocol === 'http:' ? src : null;
  } catch {
    return null;
  }
}

/** A YouTube embed address (https, /embed/<id>), else null. */
export function youtubeEmbed(src: string): string | null {
  try {
    const url = new URL(src);
    if (url.protocol !== 'https:') return null;
    if (!['www.youtube-nocookie.com', 'www.youtube.com'].includes(url.hostname))
      return null;
    return /^\/embed\/[\w-]{6,20}$/.test(url.pathname) ? src : null;
  } catch {
    return null;
  }
}

/** The page title is the post's H1, so headings in the body start at H2. */
const SANITIZE: SanitizeHtmlOptions = {
  allowedTags: [
    'p',
    'h2',
    'h3',
    'h4',
    'strong',
    'b',
    'em',
    'i',
    'u',
    's',
    'a',
    'ul',
    'ol',
    'li',
    'blockquote',
    'br',
    'hr',
    'img',
    'code',
    'pre',
    'figure',
    'figcaption',
    // G10.3 blocks: tip/warning/takeaways boxes, FAQ, tables, YouTube, galleries, product cards.
    'aside',
    'section',
    'div',
    'table',
    'colgroup',
    'col',
    'thead',
    'tbody',
    'tr',
    'th',
    'td',
    'iframe',
    // G11.2: a source for a claim (numbered on the page, listed at the end).
    'sup',
    // G11.2: highlighted words.
    'mark',
  ],
  allowedAttributes: {
    a: ['href', 'title', 'target', 'rel'],
    aside: [
      {
        name: 'data-callout',
        multiple: false,
        values: [...CALLOUTS],
      },
    ],
    section: ['data-faq'],
    sup: ['data-source', 'data-title'],
    h3: ['data-faq-question'],
    p: ['data-wa-button'],
    div: [
      'data-faq-item',
      'data-faq-answer',
      'data-youtube-video',
      'data-product-id',
      'data-product-name',
      {
        name: 'data-gallery',
        multiple: false,
        values: ['2', '3'],
      },
    ],
    th: ['colspan', 'rowspan'],
    td: ['colspan', 'rowspan'],
    iframe: ['src', 'width', 'height', 'allowfullscreen', 'title', 'loading'],
    img: ['src', 'alt', 'title', 'width', 'height'],
    // G10.1: how a photo sits in the post.
    figure: [
      {
        name: 'data-size',
        multiple: false,
        values: ['normal', 'wide', 'full'],
      },
      {
        name: 'data-align',
        multiple: false,
        values: ['center', 'left', 'right'],
      },
    ],
  },
  allowedSchemes: ['https', 'http', 'mailto', 'tel'],
  // http photos are dropped below unless they come from Leadhood's own media address.
  allowedSchemesByTag: { img: ['https', 'http'], iframe: ['https'] },
  // G10.3: only YouTube videos (the privacy-friendly address) may be embedded.
  allowedIframeHostnames: ['www.youtube-nocookie.com', 'www.youtube.com'],
  allowProtocolRelative: false,
  transformTags: {
    h1: 'h2',
    h5: 'h4',
    h6: 'h4',
    // G10.3: a link keeps only known rel words (nofollow, sponsored…). Links opening a new tab
    // never get a handle on this page.
    a: (tagName, attribs) => {
      const { rel: _rel, target: _target, ...rest } = attribs;
      void _rel;
      void _target;
      // Links within the site are always followed and open in the same tab.
      const own = /^[/#]/.test(attribs.href ?? '');
      const blank = !own && attribs.target === '_blank';
      const rel = own ? '' : linkRel(attribs.rel, blank);
      return {
        tagName,
        attribs: {
          ...rest,
          ...(blank ? { target: '_blank' } : {}),
          ...(rel ? { rel } : {}),
        },
      };
    },
    iframe: (tagName, attribs) => ({
      tagName,
      attribs: {
        ...attribs,
        loading: 'lazy',
        title: attribs.title || 'YouTube video',
      },
    }),
    img: (tagName, attribs) => ({
      tagName,
      attribs: { ...attribs, loading: 'lazy', decoding: 'async' },
    }),
  },
  exclusiveFilter: (frame) =>
    (frame.tag === 'img' &&
      !(frame.attribs.src && safeImageSrc(frame.attribs.src))) ||
    (frame.tag === 'iframe' && !youtubeEmbed(frame.attribs.src ?? '')) ||
    (frame.tag === 'sup' && !sourceUrl(frame.attribs['data-source'] ?? '')) ||
    (frame.tag === 'div' &&
      frame.attribs['data-product-id'] !== undefined &&
      !UUID.test(frame.attribs['data-product-id'])),
  // Pasted styling never reaches the site.
  allowedStyles: {},
};
// loading/decoding are added by us, after the allow-list check; the data-* fields keep which
// library photo it is and its description (G10.1, used when sending to WordPress).
SANITIZE.allowedAttributes = {
  ...(SANITIZE.allowedAttributes as Record<string, string[]>),
  img: [
    'src',
    'alt',
    'title',
    'width',
    'height',
    'loading',
    'decoding',
    'data-material-id',
    'data-description',
  ],
};

export const MAX_BODY_CHARS = 200_000;

/**
 * A photo address the blog may show: https, or Leadhood's own media address (which is plain http
 * on a local machine). Anything else would show a "not secure" warning on the site.
 */
export function safeImageSrc(src: string): boolean {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  if (url.protocol !== 'http:') return false;
  try {
    const own = process.env.API_PUBLIC_URL || process.env.BACKEND_URL || '';
    return Boolean(own) && new URL(own).origin === url.origin;
  } catch {
    return false;
  }
}

export function cleanBody(html: unknown): string {
  return cleanBodyReport(html).html;
}

const imgCount = (html: string) => (html.match(/<img\b/gi) ?? []).length;

/** The cleaned HTML, and how many photos had to be removed (so the editor can say so). */
export function cleanBodyReport(html: unknown): {
  html: string;
  droppedImages: number;
} {
  if (typeof html !== 'string') return { html: '', droppedImages: 0 };
  const input = html.slice(0, MAX_BODY_CHARS);
  const out = sanitizeHtml(input, SANITIZE).trim();
  return {
    html: out,
    droppedImages: Math.max(0, imgCount(input) - imgCount(out)),
  };
}

export function textOf(html: string): string {
  return sanitizeHtml(
    html.replace(/<\/(p|h[2-4]|li|blockquote|figcaption|td|th)>/g, ' $&'),
    {
      allowedTags: [],
      allowedAttributes: {},
    },
  )
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function wordCount(html: string): number {
  const text = textOf(html);
  return text ? text.split(' ').length : 0;
}

/** Reading time at 200 words a minute, at least one minute. */
export const readingMinutes = (words: number) =>
  Math.max(1, Math.round(words / 200));

/** "Granite vs Marble: Which is better?" → "granite-vs-marble-which-is-better". */
export function postSlug(value: unknown): string {
  const text =
    typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return normalizePageSlug(text.replace(/\//g, ' '))
    .replace(/\//g, '-')
    .slice(0, 100)
    .replace(/-+$/g, '');
}

/** A summary from the body when the writer didn't give one: the first sentences, ≤ 160 chars. */
export function excerptFrom(html: string, max = 160): string {
  const text = textOf(html);
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1).replace(/\s+\S*$/, '');
  return `${cut.replace(/[\s,;:–—-]+$/, '')}…`;
}

/** Tags as written (≤ 30 chars), at most 8, without repeats in any case. */
export function cleanTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value) {
    const tag = String(raw ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 30);
    const key = postSlug(tag);
    if (!tag || !key || seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= 8) break;
  }
  return out;
}

export const tagSlug = (tag: string) => postSlug(tag);

/** Live = published and its time has come (a future time is "scheduled"). */
export function postState(
  p: { status: string; publishedAt: Date | null },
  now = new Date(),
): 'draft' | 'scheduled' | 'published' {
  if (p.status !== 'published' || !p.publishedAt) return 'draft';
  return p.publishedAt.getTime() > now.getTime() ? 'scheduled' : 'published';
}

/** /blog paths on a site: the list, one tag, one category (G10.3), or one post. Null for anything else. */
export function blogRoute(
  path: string,
):
  | { kind: 'list' }
  | { kind: 'tag'; tag: string }
  | { kind: 'category'; category: string }
  | { kind: 'post'; slug: string }
  | null {
  const parts = path.split('/').filter(Boolean);
  if (parts[0] !== 'blog') return null;
  if (parts.length === 1) return { kind: 'list' };
  if (parts.length === 3 && parts[1] === 'tag')
    return { kind: 'tag', tag: parts[2] };
  if (parts.length === 3 && parts[1] === 'category')
    return { kind: 'category', category: parts[2] };
  if (parts.length === 2) return { kind: 'post', slug: parts[1] };
  return null;
}

export interface PostPhoto {
  src: string;
  alt: string;
  title: string;
  caption: string;
  description: string;
  materialId: string | null;
}

const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`, 'i'));
  return m
    ? m[1]
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
    : '';
};

/** G10.1: the photos in a cleaned post, with their alt text, title, caption and description. */
export function postPhotos(html: string): PostPhoto[] {
  const out: PostPhoto[] = [];
  const re = /(<img\b[^>]*>)(?:\s*<figcaption>([\s\S]*?)<\/figcaption>)?/gi;
  for (const m of html.matchAll(re)) {
    const tag = m[1];
    const src = attr(tag, 'src');
    if (!src) continue;
    out.push({
      src,
      alt: attr(tag, 'alt'),
      title: attr(tag, 'title'),
      caption: (m[2] ?? '').replace(/<[^>]+>/g, '').trim(),
      description: attr(tag, 'data-description'),
      materialId: attr(tag, 'data-material-id') || null,
    });
  }
  return out;
}

/** G10.2: fills in %title%, %site%, %sep% and %excerpt% in a Google title template. */
export function resolveSeoTemplate(
  template: string,
  vars: { title: string; site: string; excerpt: string },
): string {
  return template
    .replace(/%title%/g, vars.title)
    .replace(/%site%/g, vars.site)
    .replace(/%sep%/g, '|')
    .replace(/%excerpt%/g, vars.excerpt)
    .replace(/\s+/g, ' ')
    .trim();
}
