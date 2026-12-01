import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { promises as dnsPromises } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import zlib from 'node:zlib';
import * as cheerio from 'cheerio';
import { CRAWLER_UA, checkableUrl, isBlockedIp } from '../website-check/safe-fetch.util.js';
import { isCrawlable, normalizeLink, sameSite } from '../website-check/page-extract.util.js';

/**
 * Vendor website catalogues (docs/vendors/contracts.md §4.4): links in vendor chat messages, photo
 * and product-page discovery, a guarded binary download (PDF links) and a Chromium fallback for
 * pages that are empty without JavaScript. Every network call refuses private / internal addresses.
 */

// eslint-disable-next-line @typescript-eslint/no-implied-eval
const dynamicImport = new Function('m', 'return import(m)') as (m: string) => Promise<any>;

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
/** Links that are never a catalogue: chat apps, maps, video sites, social logins, our own domains. */
const NOT_CATALOGUE_HOST_RE =
  /(^|\.)(wa\.me|whatsapp\.com|whatsapp\.net|google\.[a-z.]+|goo\.gl|g\.page|youtube\.com|youtu\.be|instagram\.com|facebook\.com|fb\.com|fb\.me|twitter\.com|x\.com|t\.me|telegram\.me|linkedin\.com|ventaiq\.si|ventaiq\.in|ventaiq\.ai|chopati\.in)$/i;
/** Path words that point at product / gallery pages (generic, no industry words). */
const PRODUCT_PATH_RE =
  /(product|products|collection|collections|gallery|catalog|catalogue|shop|store|item|items|range|portfolio|category|categories|series|model|models|design|designs|variet)/i;
/** Pages that are never products. */
const SKIP_PATH_RE =
  /(login|signin|sign-in|register|cart|checkout|account|privacy|terms|policy|contact|career|careers|blog|news|faq|wp-admin|wp-login|feed|tag\/|author\/)/i;

export const WEBSITE_PAGE_TIMEOUT_MS = 20_000;
export const WEBSITE_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
/** Photos taken from one website catalogue. */
export const WEBSITE_MAX_PHOTOS = 40;

/** Hosts that belong to this deployment (API / web), so our own links are never read as catalogues. */
function ownHosts(): string[] {
  return [process.env.API_PUBLIC_URL, process.env.BACKEND_URL, process.env.FRONTEND_URL, process.env.APP_URL]
    .map((u) => {
      try {
        return u ? new URL(u).hostname.toLowerCase() : null;
      } catch {
        return null;
      }
    })
    .filter((h): h is string => !!h);
}

/** http(s) links in a chat message that may be a catalogue (at most `max`, normalised, unique). */
export function extractCatalogueLinks(text: string | null | undefined, max = 2): string[] {
  if (!text) return [];
  const own = ownHosts();
  const out: string[] = [];
  for (const m of text.match(URL_RE) ?? []) {
    const raw = m.replace(/[),.;:!?\]}]+$/, '');
    const url = checkableUrl(raw);
    if (!url) continue;
    const host = url.hostname.toLowerCase();
    if (NOT_CATALOGUE_HOST_RE.test(host) || own.includes(host)) continue;
    const s = url.toString();
    if (!out.includes(s)) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

/** The link is a PDF file by its path. */
export function isPdfUrl(url: string): boolean {
  try {
    return /\.pdf$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export interface PageImage {
  url: string;
  alt: string | null;
  /** From width / height attributes when given (null = unknown). */
  width: number | null;
  height: number | null;
}

function intAttr(v: string | undefined): number | null {
  const n = parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Largest candidate in a srcset ("a.jpg 320w, b.jpg 1200w"). */
export function bestFromSrcset(srcset: string | undefined): string | null {
  if (!srcset) return null;
  let best: { url: string; w: number } | null = null;
  for (const part of srcset.split(',')) {
    const [u, d] = part.trim().split(/\s+/);
    if (!u) continue;
    const w = d?.endsWith('w') ? parseInt(d, 10) : d?.endsWith('x') ? parseFloat(d) * 1000 : 0;
    if (!best || (Number.isFinite(w) && w > best.w)) best = { url: u, w: Number.isFinite(w) ? w : 0 };
  }
  return best?.url ?? null;
}

/**
 * Photo candidates on a page: <img> (src / data-src / srcset, largest), <source srcset>, og:image.
 * Images whose width / height attributes say they are under `minPx` are dropped (icons, logos);
 * unknown sizes are kept and checked after download.
 */
export function extractPageImages(html: string, pageUrl: string, minPx: number): PageImage[] {
  const $ = cheerio.load(html);
  const base = new URL(pageUrl);
  const out = new Map<string, PageImage>();
  const add = (src: string | null | undefined, alt: string | null, w: number | null, h: number | null) => {
    if (!src) return;
    const s = src.trim();
    if (!s || s.startsWith('data:') || /\.svg(\?|$)/i.test(s)) return;
    let abs: string;
    try {
      const u = new URL(s, base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return;
      u.hash = '';
      abs = u.toString();
    } catch {
      return;
    }
    if ((w && w < minPx) || (h && h < minPx)) return;
    if (/(logo|icon|sprite|favicon|avatar|badge|payment|flag)/i.test(abs)) return;
    if (!out.has(abs)) out.set(abs, { url: abs, alt, width: w, height: h });
  };
  $('meta[property="og:image" i], meta[name="og:image" i]').each((_, el) => add($(el).attr('content'), null, null, null));
  $('img').each((_, el) => {
    const $el = $(el);
    const alt = ($el.attr('alt') || $el.attr('title') || '').replace(/\s+/g, ' ').trim() || null;
    const src =
      bestFromSrcset($el.attr('srcset') || $el.attr('data-srcset')) ||
      $el.attr('data-src') ||
      $el.attr('data-lazy-src') ||
      $el.attr('data-original') ||
      $el.attr('src');
    add(src, alt, intAttr($el.attr('width')), intAttr($el.attr('height')));
  });
  $('picture source[srcset]').each((_, el) => add(bestFromSrcset($(el).attr('srcset')), null, null, null));
  // Gallery links that point straight at a big photo.
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (/\.(jpe?g|png|webp)(\?|$)/i.test(href)) add(href, ($(el).attr('title') || '').trim() || null, null, null);
  });
  return [...out.values()];
}

/** Visible text as written (case kept), one line per block, capped. */
export function extractPageText(html: string, maxChars = 12_000): { title: string; text: string } {
  const $ = cheerio.load(html);
  const title = $('title').first().text().replace(/\s+/g, ' ').trim();
  $('script, style, noscript, template, svg, iframe').remove();
  $('nav, footer, [role="navigation"]').remove();
  $('address, article, aside, blockquote, br, dd, div, dl, dt, figcaption, figure, h1, h2, h3, h4, h5, h6, header, li, main, ol, p, pre, section, table, td, th, tr, ul').after('\n');
  const text = $('body')
    .text()
    .replace(/[^\S\n]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
    .slice(0, maxChars);
  return { title, text };
}

/** Same-site links on a page, product / gallery pages first, at most `max`. */
export function pickCatalogueLinks(html: string, pageUrl: string, max: number): string[] {
  if (max <= 0) return [];
  const $ = cheerio.load(html);
  const base = new URL(pageUrl);
  const scored = new Map<string, number>();
  $('a[href]').each((i, el) => {
    const href = ($(el).attr('href') || '').trim();
    const url = normalizeLink(href, base);
    if (!url || !sameSite(url, base) || !isCrawlable(url)) return;
    const s = url.toString();
    if (s === base.toString() || url.pathname === '/' ) return;
    if (SKIP_PATH_RE.test(url.pathname)) return;
    const anchor = $(el).text().replace(/\s+/g, ' ').trim();
    let score = 0;
    if (PRODUCT_PATH_RE.test(url.pathname)) score += 3;
    if (PRODUCT_PATH_RE.test(anchor)) score += 2;
    if ($(el).find('img').length) score += 1;
    // Shallow pages (category lists) before deep ones.
    score -= Math.max(0, url.pathname.split('/').filter(Boolean).length - 2) * 0.5;
    // Keep page order as the tie-break.
    score -= i / 100_000;
    const prev = scored.get(s);
    if (prev === undefined || score > prev) scored.set(s, score);
  });
  return [...scored.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([u]) => u);
}

/** A page that is (nearly) empty without JavaScript: render it in Chromium. */
export function looksEmptyWithoutJs(text: string, images: number): boolean {
  const words = text.split(/\s+/).filter(Boolean).length;
  return images === 0 && words < 40;
}

// ---------------------------------------------------------------------------------------------
// Guarded binary download (PDF links). safe-fetch.util.ts keeps bodies only for text; this is the
// same network guard (connect-time IP check, redirects re-checked) for files.
// ---------------------------------------------------------------------------------------------

const allowPrivate = () =>
  process.env.NODE_ENV !== 'production' && process.env.WEBSITE_CHECK_ALLOW_PRIVATE === 'true';

function guardedLookup(
  hostname: string,
  options: object,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    if (addresses.some((a) => isBlockedIp(a.address)) && !allowPrivate()) {
      const e = new Error(`Refusing to connect to a private address (${hostname})`) as NodeJS.ErrnoException;
      e.code = 'EBLOCKED';
      return callback(e, []);
    }
    if ((options as { all?: boolean }).all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
}

function getOnce(
  url: URL,
  timeoutMs: number,
  maxBytes: number,
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: 'GET',
        lookup: guardedLookup,
        headers: { 'user-agent': CRAWLER_UA, accept: '*/*', 'accept-encoding': 'gzip, deflate' },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            req.destroy(new Error('File too large'));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('Timed out')));
    req.on('error', reject);
    req.end();
  });
}

/** Download a file (PDF / photo) with the private-network guard. Throws a short English error. */
export async function safeFetchBytes(
  rawUrl: string,
  opts: { maxBytes: number; timeoutMs?: number },
): Promise<{ bytes: Buffer; mimeType: string; finalUrl: string }> {
  let url = checkableUrl(rawUrl);
  if (!url) throw new Error('That link cannot be opened.');
  for (let hop = 0; hop <= 5; hop++) {
    const res = await getOnce(url, opts.timeoutMs ?? 30_000, opts.maxBytes);
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      const next = checkableUrl(new URL(location, url).toString());
      if (!next) throw new Error('The link redirects to an address we cannot open.');
      url = next;
      continue;
    }
    if (res.status !== 200) throw new Error(`The link answered with status ${res.status}.`);
    const enc = String(res.headers['content-encoding'] || '').toLowerCase();
    let bytes = res.body;
    try {
      if (enc === 'gzip') bytes = zlib.gunzipSync(bytes, { maxOutputLength: opts.maxBytes });
      else if (enc === 'deflate') bytes = zlib.inflateSync(bytes, { maxOutputLength: opts.maxBytes });
    } catch {
      throw new Error('The file could not be read.');
    }
    const mimeType = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    return { bytes, mimeType, finalUrl: url.toString() };
  }
  throw new Error('Too many redirects.');
}

/** Every address the host resolves to is public (or private hosts are allowed off production). */
async function hostIsPublic(hostname: string): Promise<boolean> {
  if (allowPrivate()) return true;
  try {
    const list = await dnsPromises.lookup(hostname, { all: true });
    return list.length > 0 && !list.some((a) => isBlockedIp(a.address));
  } catch {
    return false;
  }
}

/** The address the host was checked at (first public one), or null when any address is private. */
async function checkedAddress(hostname: string): Promise<string | null> {
  try {
    const list = await dnsPromises.lookup(hostname, { all: true });
    if (!list.length) return null;
    if (!allowPrivate() && list.some((a) => isBlockedIp(a.address))) return null;
    return list[0].address;
  } catch {
    return null;
  }
}

/** Chromium --host-resolver-rules value pinning a host to the address it was checked at. */
export function pinnedResolverRule(hostname: string, address: string): string | null {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (!host || /[\s,]/.test(host) || /[\s,]/.test(address)) return null;
  // An IP literal needs no rule (Chromium does not resolve it).
  if (/^[\d.]+$/.test(host) || host.includes(':')) return null;
  return `MAP ${host} ${address.includes(':') ? `[${address}]` : address}`;
}

/**
 * Render one page in Chromium (PUPPETEER_EXECUTABLE_PATH) and return its HTML. One page, 20 s, the
 * browser is always closed. Every request the page makes is checked against private addresses;
 * photos, media and fonts are not loaded (their links are read from the DOM). The start host is
 * pinned to the address it was checked at (--host-resolver-rules), so a DNS answer that changes
 * after the check (rebinding) cannot point Chromium at a private address; WebSockets (which request
 * interception does not see) are blocked through CDP and removed from the page.
 */
export async function renderPageHtml(url: string, timeoutMs = WEBSITE_PAGE_TIMEOUT_MS): Promise<string | null> {
  const start = checkableUrl(url);
  if (!start) return null;
  const address = await checkedAddress(start.hostname);
  if (!address) return null;
  const rule = pinnedResolverRule(start.hostname, address);
  const mod = await dynamicImport('puppeteer');
  const puppeteer = mod.default || mod;
  const browser = await puppeteer.launch({
    headless: true,
    executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      ...(rule ? [`--host-resolver-rules=${rule}`] : []),
    ],
  });
  const hostOk = new Map<string, boolean>();
  try {
    const page = await browser.newPage();
    page.setDefaultNavigationTimeout(timeoutMs);
    await page.setUserAgent(CRAWLER_UA);
    // WebSockets bypass request interception: block them at the network layer and in the page.
    // (Also removed from the page below, in case this Chromium build rejects the CDP call.)
    try {
      const cdp = await page.target().createCDPSession();
      await cdp.send('Network.enable');
      await cdp.send('Network.setBlockedURLs', { urls: ['ws://*', 'wss://*'] });
    } catch {
      // the in-page block still applies
    }
    await page.evaluateOnNewDocument(() => {
      try {
        Object.defineProperty(globalThis, 'WebSocket', { value: undefined, configurable: false, writable: false });
      } catch {
        // already locked
      }
    });
    await page.setRequestInterception(true);
    page.on('request', (req: any) => {
      void (async () => {
        try {
          const type = req.resourceType();
          if (type === 'image' || type === 'media' || type === 'font' || type === 'websocket') return req.abort();
          if (/^wss?:/i.test(String(req.url()))) return req.abort();
          const u = checkableUrl(req.url());
          if (!u) return req.abort();
          let ok = hostOk.get(u.hostname);
          if (ok === undefined) {
            ok = await hostIsPublic(u.hostname);
            hostOk.set(u.hostname, ok);
          }
          return ok ? req.continue() : req.abort();
        } catch {
          try {
            req.abort();
          } catch {
            // already handled
          }
        }
      })();
    });
    await page.goto(start.toString(), { waitUntil: 'networkidle2', timeout: timeoutMs });
    return (await page.content()) as string;
  } catch {
    return null;
  } finally {
    await browser.close().catch(() => undefined);
  }
}
