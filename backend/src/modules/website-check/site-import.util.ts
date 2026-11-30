import * as cheerio from 'cheerio';
import { normalizePageSlug } from '../sites/site-blocks.util.js';

/**
 * G7.6 import: reads the business's existing website page by page and maps what it says
 * (headings, paragraphs, lists, photos, questions) into Leadhood sections. The words are the
 * owner's own: nothing is rewritten here, only arranged.
 */

export interface ImageRef {
  src: string;
  alt: string;
}

export interface ParsedSection {
  heading: string;
  paragraphs: string[];
  items: string[];
  images: ImageRef[];
}

export interface ParsedPage {
  url: string;
  title: string;
  description: string;
  h1: string;
  /** The first real paragraph: the page's own summary. */
  intro: string;
  sections: ParsedSection[];
  images: ImageRef[];
  phones: string[];
  emails: string[];
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Logos, icons, tracking pixels and the like are not photos worth importing. */
const NOT_A_PHOTO =
  /(logo|icon|sprite|avatar|badge|pixel|spacer|loader|loading|placeholder|flag|payment|social|whatsapp|facebook|instagram|twitter|youtube|arrow|banner-ad)/i;

/** Clutter that isn't the page's content. */
const CLUTTER = [
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'iframe',
  'form',
  'button',
  'select',
  'nav',
  'header',
  'footer',
  'aside',
  '[role="navigation"]',
  '[role="banner"]',
  '[role="contentinfo"]',
  '[aria-hidden="true"]',
  '[hidden]',
].join(',');
const CLUTTER_NAMES =
  /(cookie|consent|popup|modal|newsletter|breadcrumb|share|related|sidebar|widget-area|skip-link)/i;

function imageSrc(
  img: ReturnType<cheerio.CheerioAPI>,
  base: string,
): string | null {
  const srcset = (img.attr('srcset') || img.attr('data-srcset') || '').split(
    ',',
  );
  // The largest candidate in srcset, else the plain (or lazy-loaded) src.
  const fromSet = srcset
    .map((c) => c.trim().split(/\s+/))
    .filter((c) => c[0])
    .sort(
      (a, b) =>
        (parseInt(b[1] ?? '0', 10) || 0) - (parseInt(a[1] ?? '0', 10) || 0),
    )[0]?.[0];
  const raw =
    img.attr('data-src') ||
    img.attr('data-lazy-src') ||
    fromSet ||
    img.attr('src') ||
    '';
  if (!raw || raw.startsWith('data:')) return null;
  try {
    const url = new URL(raw, base);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (/\.(svg|gif|ico)$/i.test(url.pathname)) return null;
    if (NOT_A_PHOTO.test(url.pathname)) return null;
    const w = parseInt(img.attr('width') || '', 10);
    const h = parseInt(img.attr('height') || '', 10);
    if ((w && w < 160) || (h && h < 120)) return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** One page of the business's website, read for import. */
export function parseForImport(html: string, pageUrl: string): ParsedPage {
  const $ = cheerio.load(html);
  const base = $('base[href]').attr('href') || pageUrl;
  // Contact details first: they usually sit in the header or footer removed below.
  const phones = new Set<string>();
  const emails = new Set<string>();
  $('a[href^="tel:"]').each((_, el) => {
    const d = ($(el).attr('href') || '').replace(/[^\d+]/g, '');
    if (d.replace(/\D/g, '').length >= 7) phones.add(d);
  });
  $('a[href^="mailto:"]').each((_, el) => {
    const e = ($(el).attr('href') || '').slice(7).split('?')[0].trim();
    if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e)) emails.add(e.toLowerCase());
  });
  const title = squash($('title').first().text());
  const description = squash(
    $('meta[name="description" i]').attr('content') || '',
  );

  $(CLUTTER).remove();
  $('[class],[id]').each((_, el) => {
    const names = `${$(el).attr('class') || ''} ${$(el).attr('id') || ''}`;
    if (CLUTTER_NAMES.test(names) && !$(el).is('main, article, body'))
      $(el).remove();
  });
  const main = $('main').first();
  const article = $('article').first();
  const root = main.length ? main : article.length ? article : $('body');

  const sections: ParsedSection[] = [];
  let current: ParsedSection = {
    heading: '',
    paragraphs: [],
    items: [],
    images: [],
  };
  const seenText = new Set<string>();
  const seenImages = new Set<string>();
  const images: ImageRef[] = [];
  let h1 = '';
  const push = () => {
    if (
      current.heading ||
      current.paragraphs.length ||
      current.items.length ||
      current.images.length
    ) {
      sections.push(current);
    }
  };

  root.find('h1,h2,h3,h4,p,li,blockquote,figcaption,img').each((_, el) => {
    const node = $(el);
    const tag = (el as { tagName?: string }).tagName?.toLowerCase();
    if (tag === 'img') {
      const src = imageSrc(node, base);
      if (!src || seenImages.has(src)) return;
      seenImages.add(src);
      const ref = { src, alt: squash(node.attr('alt') || '') };
      current.images.push(ref);
      images.push(ref);
      return;
    }
    // A paragraph inside a list item is read with the item.
    if (tag === 'p' && node.parents('li').length) return;
    let text: string;
    if (tag === 'li') {
      const own = node.clone();
      own.find('ul,ol').remove();
      text = squash(own.text());
    } else {
      text = squash(node.text());
    }
    if (text.length < 3 || seenText.has(text)) return;
    seenText.add(text);
    if (tag === 'h1') {
      if (!h1) h1 = text.slice(0, 160);
      return;
    }
    if (tag === 'h2' || tag === 'h3' || tag === 'h4') {
      push();
      current = {
        heading: text.slice(0, 140),
        paragraphs: [],
        items: [],
        images: [],
      };
      return;
    }
    if (tag === 'li') current.items.push(text.slice(0, 300));
    else current.paragraphs.push(text.slice(0, 1500));
  });
  push();

  const intro =
    sections.flatMap((s) => s.paragraphs).find((p) => p.length >= 40) ?? '';
  return {
    url: pageUrl,
    title,
    description,
    h1,
    intro,
    sections,
    images,
    phones: [...phones],
    emails: [...emails],
  };
}

/** Pages a business website has that a Leadhood site doesn't need. */
const SKIP_PATH =
  /\/((privacy|terms|cookie|disclaimer|refund|return-policy|shipping)[\w-]*|cart|checkout|my-account|account|login|register|wp-admin|wp-login\.php|tag|category|author|feed|search|page\/\d+)(\/|$)/i;

export function worthImporting(url: string): boolean {
  try {
    const u = new URL(url);
    return !SKIP_PATH.test(u.pathname) && !u.search;
  } catch {
    return false;
  }
}

export interface ImportedPage {
  oldUrl: string;
  slug: string;
  title: string;
  kind: 'home' | 'custom';
  seo: { title?: string; description?: string };
  blocks: Record<string, unknown>[];
}

/** "/about-us/" → "About us"; the menu name for a page. */
function pathTitle(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
    const words = decodeURIComponent(last)
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    return words ? words[0].toUpperCase() + words.slice(1) : '';
  } catch {
    return '';
  }
}

const isHomeUrl = (url: string) => {
  try {
    return new URL(url).pathname.replace(/\/+$/, '') === '';
  } catch {
    return false;
  }
};

/**
 * One page mapped into sections. `photo` turns an image address into the imported library
 * photo's id (undefined when it couldn't be copied).
 */
export function mapForImport(
  page: ParsedPage,
  opts: { photo: (src: string) => string | undefined; whatsapp: boolean },
): ImportedPage | null {
  const home = isHomeUrl(page.url);
  const blocks: Record<string, unknown>[] = [];
  const pool: string[] = [];
  const photoIds = (refs: ImageRef[]) =>
    refs
      .map((r) => opts.photo(r.src))
      .filter((id): id is string => Boolean(id));

  let sections = page.sections;
  if (home) {
    const heroImage = photoIds(page.images)[0];
    const heading = page.h1 || page.title.split(/\s[|–—-]\s/)[0] || page.title;
    if (heading) {
      blocks.push({
        type: 'hero',
        heading,
        subheading: page.intro.slice(0, 300),
        materialId: heroImage,
        primaryCta: opts.whatsapp
          ? { label: 'Chat on WhatsApp', action: 'whatsapp' }
          : { label: 'Contact us', action: 'form' },
      });
    }
    // The intro is in the hero now; the hero photo too.
    sections = sections.map((s) => ({
      ...s,
      paragraphs: s.paragraphs.filter((p) => p !== page.intro),
      images: s.images.filter((i) => opts.photo(i.src) !== heroImage),
    }));
  }

  let faq: { q: string; a: string }[] = [];
  const flushFaq = () => {
    if (faq.length >= 2)
      blocks.push({ type: 'faq', heading: 'Questions', items: faq });
    else
      for (const f of faq)
        blocks.push({ type: 'text', heading: f.q, body: f.a });
    faq = [];
  };

  for (const s of sections) {
    const ids = photoIds(s.images);
    // A question with its answer: gathered into one FAQ.
    if (s.heading.endsWith('?') && s.paragraphs.length && !s.items.length) {
      faq.push({ q: s.heading, a: s.paragraphs.join(' ').slice(0, 1200) });
      pool.push(...ids);
      continue;
    }
    flushFaq();
    const shortList =
      s.items.length >= 3 &&
      s.paragraphs.join(' ').length < 400 &&
      s.items.every((i) => i.length <= 160);
    if (shortList) {
      blocks.push({
        type: 'features',
        heading: s.heading,
        items: s.items.slice(0, 8).map((i) => {
          const [title, ...rest] = i.split(/:\s|\s[–—-]\s/);
          return rest.length && title.length <= 80
            ? { title, text: rest.join(' – ').slice(0, 300) }
            : {
                title: i.slice(0, 80),
                text: i.length > 80 ? i.slice(0, 300) : '',
              };
        }),
      });
      if (s.paragraphs.length) {
        blocks.push({
          type: 'text',
          heading: '',
          body: s.paragraphs.join('\n\n'),
        });
      }
    } else if (s.paragraphs.length || s.items.length) {
      const body = [
        ...s.paragraphs,
        ...(s.items.length ? [s.items.map((i) => `• ${i}`).join('\n')] : []),
      ]
        .join('\n\n')
        .slice(0, 5000);
      blocks.push({ type: 'text', heading: s.heading, body });
    }
    if (ids.length >= 3) {
      blocks.push({
        type: 'gallery',
        heading: s.paragraphs.length || s.items.length ? '' : s.heading,
        materialIds: ids.slice(0, 24),
      });
    } else {
      pool.push(...ids);
    }
  }
  flushFaq();
  if (pool.length >= 2) {
    blocks.push({
      type: 'gallery',
      heading: 'Photos',
      materialIds: [...new Set(pool)].slice(0, 12),
    });
  }
  const contactPage = /contact|reach|enquir|location|find-us|visit/i.test(
    new URL(page.url).pathname,
  );
  if (contactPage) {
    blocks.push({
      type: 'contact',
      heading: 'Get in touch',
      showForm: true,
      showMap: true,
      showHours: true,
    });
  }
  if (!blocks.length) return null;

  const title = home
    ? 'Home'
    : (pathTitle(page.url) || page.h1 || page.title).slice(0, 60);
  return {
    oldUrl: page.url,
    slug: home
      ? ''
      : normalizePageSlug(
          new URL(page.url).pathname.split('/').filter(Boolean).pop() ?? title,
        ),
    title,
    kind: home ? 'home' : 'custom',
    seo: {
      ...(page.title ? { title: page.title.slice(0, 70) } : {}),
      ...(page.description
        ? { description: page.description.slice(0, 160) }
        : {}),
    },
    blocks,
  };
}

/** Distinct slugs: a second "products" becomes "products-2". */
export function uniqueSlugs(pages: ImportedPage[]): ImportedPage[] {
  const used = new Set<string>();
  return pages.map((p) => {
    let slug = p.slug;
    if (p.kind !== 'home') {
      if (!slug) slug = 'page';
      for (let n = 2; used.has(slug); n++)
        slug = `${p.slug || 'page'}-${n}`.slice(0, 120);
    }
    used.add(slug);
    return { ...p, slug };
  });
}
