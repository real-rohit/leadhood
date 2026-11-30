import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Download a photo/video from a public URL for a product upload (MCP clients and image generators
 * hand us a link instead of base64). Only http(s) on public addresses — every redirect hop is
 * re-checked so a link cannot bounce us into the private network.
 */

const MAX_REDIRECTS = 3;
const TIMEOUT_MS = 30_000;

/** True for loopback, private, link-local, CGNAT, multicast and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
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
  if (v === 6) {
    const s = ip.toLowerCase();
    if (s === '::' || s === '::1') return true;
    const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(s);
  }
  return true;
}

async function assertPublicHost(url: URL): Promise<void> {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only http(s) links can be downloaded');
  }
  if (url.username || url.password)
    throw new Error('Links with a login are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host)
    ? [host]
    : (await lookup(host, { all: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) {
    throw new Error('This link points to a private address');
  }
}

/** File name from the URL path, or a fallback. */
export function fileNameFromUrl(url: string, fallback: string): string {
  try {
    const last = decodeURIComponent(
      new URL(url).pathname.split('/').pop() || '',
    );
    return last && /\.[a-z0-9]{2,5}$/i.test(last) ? last.slice(-120) : fallback;
  } catch {
    return fallback;
  }
}

export async function fetchRemoteMedia(
  rawUrl: string,
  maxBytes: number,
): Promise<{ buffer: Buffer; mimeType: string; finalUrl: string }> {
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new Error('fileUrl is not a valid link');
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertPublicHost(url);
      res = await fetch(url, { redirect: 'manual', signal: ac.signal });
      const next =
        res.status >= 300 && res.status < 400
          ? res.headers.get('location')
          : null;
      if (!next) break;
      url = new URL(next, url);
      res = null;
    }
    if (!res) throw new Error('Too many redirects');
    if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
    const declared = Number(res.headers.get('content-length') || 0);
    if (declared > maxBytes)
      throw new Error(
        `File is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`,
      );

    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    if (!reader) throw new Error('Empty download');
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error(
          `File is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`,
        );
      }
      chunks.push(Buffer.from(value));
    }
    const mimeType = (res.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    return {
      buffer: Buffer.concat(chunks),
      mimeType,
      finalUrl: url.toString(),
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') throw new Error('Download timed out');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
