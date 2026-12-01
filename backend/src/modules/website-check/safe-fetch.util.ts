import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import { isIP } from 'node:net';
import zlib from 'node:zlib';

/**
 * G7.1: fetches pages of websites the business points us at (its own, competitors'). Anyone can
 * type any address, so this never reaches private or internal networks: every connection's IP
 * is checked at connect time (no DNS-rebinding gap), redirects are followed by hand and each
 * hop is checked again, and time and size are capped.
 */

export const CRAWLER_UA =
  'Mozilla/5.0 (compatible; Leadhood-SiteCheck/1.0; +https://ventaiq.ai)';
const MAX_BYTES = 2 * 1024 * 1024;
/** API answers (a page of posts with their text) may be bigger than a web page. */
export const API_MAX_BYTES = 8 * 1024 * 1024;
export const TOO_LARGE = 'Page too large';
export const isTooLarge = (err: unknown) =>
  err instanceof Error && err.message === TOO_LARGE;
const MAX_REDIRECTS = 5;

function ipv4Blocked(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

/** True for loopback, private, link-local, carrier-grade NAT, multicast and reserved ranges. */
export function isBlockedIp(ip: string): boolean {
  if (isIP(ip) === 4) return ipv4Blocked(ip);
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return ipv4Blocked(mapped[1]);
  return (
    v6 === '::' ||
    v6 === '::1' ||
    v6.startsWith('fc') ||
    v6.startsWith('fd') ||
    v6.startsWith('fe8') ||
    v6.startsWith('fe9') ||
    v6.startsWith('fea') ||
    v6.startsWith('feb') ||
    v6.startsWith('ff')
  );
}

/** Off production, local test servers are allowed (the same switch the logo reader uses). */
const allowPrivate = () =>
  process.env.NODE_ENV !== 'production' &&
  process.env.WEBSITE_CHECK_ALLOW_PRIVATE === 'true';

/** DNS lookup that refuses blocked addresses, used for every connection. */
function guardedLookup(
  hostname: string,
  options: object,
  callback: (
    err: NodeJS.ErrnoException | null,
    address: string | LookupAddress[],
    family?: number,
  ) => void,
) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses;
    const bad = list.find((a) => isBlockedIp(a.address));
    if (bad && !allowPrivate()) {
      const e = new Error(
        `Refusing to connect to a private address (${hostname})`,
      ) as NodeJS.ErrnoException;
      e.code = 'EBLOCKED';
      return callback(e, []);
    }
    if ((options as { all?: boolean }).all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

export function checkableUrl(raw: string): URL | null {
  let value = raw.trim();
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password) return null;
    if (url.port && url.port !== '80' && url.port !== '443' && !allowPrivate())
      return null;
    const host = url.hostname;
    if (!host.includes('.') && !allowPrivate()) return null;
    if (
      isIP(host.replace(/^\[|\]$/g, '')) &&
      isBlockedIp(host.replace(/^\[|\]$/g, '')) &&
      !allowPrivate()
    ) {
      return null;
    }
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

export interface FetchedPage {
  url: string;
  finalUrl: string;
  status: number;
  contentType: string;
  /** Text bodies only (HTML, XML, plain text), capped. */
  body: string | null;
  redirects: number;
  ms: number;
  bytes: number;
}

interface RequestOptions {
  method?: string;
  headers?: Record<string, string>;
  /** Text (JSON) or bytes (a file upload, G10.1). */
  body?: string | Buffer;
  maxBytes?: number;
}

function requestOnce(
  url: URL,
  timeoutMs: number,
  opts: RequestOptions = {},
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(
      url,
      {
        method: opts.method ?? 'GET',
        lookup: guardedLookup,
        headers: {
          'user-agent': CRAWLER_UA,
          accept:
            'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
          'accept-encoding': 'gzip, deflate, br',
          ...(opts.body !== undefined
            ? { 'content-length': String(Buffer.byteLength(opts.body)) }
            : {}),
          ...opts.headers,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > (opts.maxBytes ?? MAX_BYTES)) {
            req.destroy(new Error(TOO_LARGE));
            return;
          }
          chunks.push(c);
        });
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('Timed out')));
    req.on('error', reject);
    req.end(opts.body);
  });
}

function decode(
  body: Buffer,
  encoding: string | undefined,
  limit = MAX_BYTES * 4,
  strict = false,
): Buffer {
  try {
    if (encoding === 'gzip')
      return zlib.gunzipSync(body, { maxOutputLength: limit });
    if (encoding === 'deflate')
      return zlib.inflateSync(body, { maxOutputLength: limit });
    if (encoding === 'br')
      return zlib.brotliDecompressSync(body, { maxOutputLength: limit });
  } catch (err) {
    // An API answer that unpacks too big must not read as empty (it would end a list early).
    if (strict && (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE')
      throw new Error(TOO_LARGE);
    return Buffer.alloc(0);
  }
  return body;
}

/**
 * Cookies set while following redirects, sent on the next hops of the same fetch only. Many sites
 * (ASP.NET, government portals) redirect to the same page after setting a session cookie and loop
 * forever without it. A cookie goes only to the host that set it, or to its Domain= and subdomains.
 */
export class RedirectCookieJar {
  private readonly cookies = new Map<
    string,
    { value: string; domain: string; hostOnly: boolean }
  >();

  take(setCookie: string[] | undefined, from: URL) {
    for (const line of setCookie ?? []) {
      const [pair, ...attrs] = line.split(';');
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const domainAttr = attrs
        .map((a) => a.trim())
        .find((a) => /^domain=/i.test(a))
        ?.slice(7)
        .replace(/^\./, '')
        .toLowerCase();
      const host = from.hostname.toLowerCase();
      // A cookie whose Domain= does not cover the setting host is dropped, as browsers do.
      if (domainAttr && host !== domainAttr && !host.endsWith(`.${domainAttr}`))
        continue;
      const domain = domainAttr || host;
      this.cookies.set(`${domain}|${name}`, {
        value,
        domain,
        hostOnly: !domainAttr,
      });
    }
  }

  header(to: URL): string | undefined {
    const host = to.hostname.toLowerCase();
    const out: string[] = [];
    for (const [key, c] of this.cookies) {
      const ok = c.hostOnly
        ? host === c.domain
        : host === c.domain || host.endsWith(`.${c.domain}`);
      if (ok) out.push(`${key.split('|')[1]}=${c.value}`);
    }
    return out.length ? out.join('; ') : undefined;
  }
}

/** GET a page safely; redirects are followed (and re-checked) up to 5 hops, keeping their cookies. */
export async function safeFetch(
  rawUrl: string,
  timeoutMs = 10_000,
  /** Extra request headers (G12.5: a user-agent, to see what an AI crawler gets). */
  headers: Record<string, string> = {},
): Promise<FetchedPage> {
  const start = Date.now();
  let url = checkableUrl(rawUrl);
  if (!url) throw new Error('Not a website address we can check');
  const jar = new RedirectCookieJar();
  for (let hop = 0; ; hop++) {
    const cookie = jar.header(url);
    const res = await requestOnce(url, timeoutMs, {
      headers: { ...headers, ...(cookie ? { cookie } : {}) },
    });
    jar.take(res.headers['set-cookie'], url);
    const location = res.headers.location;
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects');
      const next = checkableUrl(new URL(location, url).toString());
      if (!next) throw new Error('Redirected to an address we cannot check');
      url = next;
      continue;
    }
    const contentType = String(res.headers['content-type'] || '').toLowerCase();
    const text = /text\/|xml|json/.test(contentType);
    const raw = decode(
      res.body,
      String(res.headers['content-encoding'] || '').toLowerCase() || undefined,
    );
    return {
      url: rawUrl,
      finalUrl: url.toString(),
      status: res.status,
      contentType,
      body: text ? raw.toString('utf8') : null,
      redirects: hop,
      ms: Date.now() - start,
      bytes: res.body.length,
    };
  }
}

export interface ApiResponse {
  status: number;
  /** Parsed JSON, or null when the body isn't JSON. */
  json: unknown;
  text: string;
}

/**
 * G7.3: one call to a website's API (WordPress REST, Shopify Admin) with the same network
 * guard. Redirects are NOT followed, so credentials never go to another address.
 */
export async function safeRequest(
  rawUrl: string,
  opts: RequestOptions & { timeoutMs?: number } = {},
): Promise<ApiResponse> {
  const url = checkableUrl(rawUrl);
  if (!url) throw new Error('Not a website address we can reach');
  const res = await requestOnce(url, opts.timeoutMs ?? 15_000, {
    method: opts.method,
    body: opts.body,
    headers: { accept: 'application/json', ...opts.headers },
    maxBytes: opts.maxBytes ?? API_MAX_BYTES,
  });
  const text = decode(
    res.body,
    String(res.headers['content-encoding'] || '').toLowerCase() || undefined,
    (opts.maxBytes ?? API_MAX_BYTES) * 4,
    true,
  ).toString('utf8');
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON (an HTML error page, a firewall block)
  }
  return { status: res.status, json, text };
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * G7.6: one photo from a website being imported, with the same network guard. Redirects are
 * followed (each hop re-checked); only JPEG, PNG or WebP, at most `maxBytes`. Null otherwise.
 */
export async function safeFetchImage(
  rawUrl: string,
  maxBytes = 5 * 1024 * 1024,
): Promise<{ bytes: Buffer; mimeType: string } | null> {
  let url = checkableUrl(rawUrl);
  if (!url) return null;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await requestOnce(url, 10_000, {
        maxBytes,
        headers: { accept: 'image/webp,image/jpeg,image/png;q=0.9' },
      });
      const location = res.headers.location;
      if (res.status >= 300 && res.status < 400 && location) {
        url = checkableUrl(new URL(location, url).toString());
        if (!url) return null;
        continue;
      }
      const mimeType = String(res.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (res.status !== 200 || !IMAGE_TYPES.includes(mimeType)) return null;
      const bytes = decode(
        res.body,
        String(res.headers['content-encoding'] || '').toLowerCase() ||
          undefined,
      );
      return bytes.length && bytes.length <= maxBytes
        ? { bytes, mimeType }
        : null;
    }
  } catch {
    return null; // too big, timed out, refused
  }
  return null;
}
