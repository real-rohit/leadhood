import { postSlug } from './site-blog.util.js';

/**
 * G10.3: what the public article does with the editor's blocks, on HTML the cleaner already
 * passed: anchors and a table of contents from the headings, the FAQ for Google, and the live
 * product cards. Every value written here is escaped.
 */

export interface TocEntry {
  level: 2 | 3;
  text: string;
  id: string;
}

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

export const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Gives each H2/H3 an id (for links to a section) and lists them; FAQ questions are left out. */
export function headingAnchors(html: string): {
  html: string;
  toc: TocEntry[];
} {
  const used = new Set<string>();
  const toc: TocEntry[] = [];
  const out = html.replace(
    /<h([23])((?:\s[^>]*)?)>([\s\S]*?)<\/h\1>/g,
    (whole, level: string, attrs: string, inner: string) => {
      if (/\sid=/.test(attrs)) return whole;
      const text = decode(inner);
      if (!text) return whole;
      const base = postSlug(text).slice(0, 60) || 'section';
      let id = base;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
      used.add(id);
      if (!/data-faq-question/.test(attrs))
        toc.push({
          level: Number(level) as 2 | 3,
          text: text.slice(0, 120),
          id,
        });
      return `<h${level}${attrs} id="${id}">${inner}</h${level}>`;
    },
  );
  return { html: out, toc };
}

/** The questions and answers of the post's FAQ blocks. */
export function postFaqs(html: string): { q: string; a: string }[] {
  const out: { q: string; a: string }[] = [];
  const re =
    /<h3[^>]*data-faq-question[^>]*>([\s\S]*?)<\/h3>\s*<div[^>]*data-faq-answer[^>]*>([\s\S]*?)<\/div>/g;
  for (const m of html.matchAll(re)) {
    const q = decode(m[1]).slice(0, 300);
    const a = decode(m[2].replace(/<\/(p|li)>/g, ' $&')).slice(0, 1500);
    if (q && a) out.push({ q, a });
    if (out.length >= 20) break;
  }
  return out;
}

const PRODUCT_RE = /<div data-product-id="([0-9a-f-]{36})"[^>]*>\s*<\/div>/gi;

export function productIds(html: string): string[] {
  return [
    ...new Set([...html.matchAll(PRODUCT_RE)].map((m) => m[1].toLowerCase())),
  ].slice(0, 20);
}

export interface ProductCard {
  name: string;
  price: string | null;
  description: string;
  imageUrl: string | null;
}

/**
 * Product cards show the product as it is in the CRM now (price and photo). A product that was
 * removed disappears from the post. "Ask on WhatsApp" goes to the post's WhatsApp link.
 */
export function fillProductCards(
  html: string,
  products: Map<string, ProductCard>,
): string {
  return html.replace(PRODUCT_RE, (_whole, id: string) => {
    const p = products.get(id.toLowerCase());
    if (!p) return '';
    return [
      '<div data-product-card="">',
      p.imageUrl
        ? `<img src="${escapeHtml(p.imageUrl)}" alt="${escapeHtml(p.name)}" loading="lazy" decoding="async" />`
        : '',
      '<div>',
      `<p data-product-title="">${escapeHtml(p.name)}</p>`,
      p.price ? `<p data-product-price="">${escapeHtml(p.price)}</p>` : '',
      p.description ? `<p>${escapeHtml(p.description.slice(0, 200))}</p>` : '',
      `<p data-wa-button=""><a href="#whatsapp">Ask about ${escapeHtml(p.name)}</a></p>`,
      '</div></div>',
    ].join('');
  });
}

const SOURCE_RE =
  /<sup data-source="([^"]+)"(?: data-title="([^"]*)")?[^>]*>\s*<\/sup>/g;

/**
 * G11.2: sources for claims. Each marker in the text becomes a numbered link ([1], [2]…, the same
 * address keeps its number) and a "Sources" list is added at the end of the post.
 */
export function numberSources(html: string): string {
  const order: { url: string; title: string }[] = [];
  const unescape = (v: string) =>
    v
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  const body = html.replace(
    SOURCE_RE,
    (_m, rawUrl: string, rawTitle?: string) => {
      const url = unescape(rawUrl);
      let n = order.findIndex((o) => o.url === url) + 1;
      if (!n) {
        order.push({ url, title: unescape(rawTitle ?? '') });
        n = order.length;
      }
      return `<sup data-source-ref=""><a href="#source-${n}">[${n}]</a></sup>`;
    },
  );
  if (!order.length) return html;
  const host = (u: string) => {
    try {
      return new URL(u).host.replace(/^www\./, '');
    } catch {
      return u;
    }
  };
  const items = order
    .map(
      (o, i) =>
        `<li id="source-${i + 1}"><a href="${escapeHtml(o.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(o.title || host(o.url))}</a></li>`,
    )
    .join('');
  return `${body}<section data-sources=""><h2>Sources</h2><ol>${items}</ol></section>`;
}
