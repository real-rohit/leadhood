import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import sharp from 'sharp';

/** Largest side of a stone texture sent to the 3D view. */
export const TEXTURE_MAX_PX = 1024;
const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024;

/** Loopback, private, link-local and unique-local addresses (never fetched from the server). */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:127.') || v.startsWith('::ffff:10.') || v.startsWith('::ffff:192.168.');
}

/** A product photo from another site, only over http(s) and never from an internal address. */
export async function fetchPublicImage(url: string): Promise<Buffer> {
  const u = new URL(url);
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('Unsupported photo link');
  const addrs = await lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error('Photo link is not public');
  const r = await fetch(u, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`Photo download failed (${r.status})`);
  const len = Number(r.headers.get('content-length') || 0);
  if (len > MAX_DOWNLOAD_BYTES) throw new Error('Photo is too large');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error('Photo is too large');
  return buf;
}

/**
 * Without AI: the middle 60 % of the photo (slab photos have borders and background around the stone), then the
 * usual texture size.
 */
export async function centreTexture(photo: Buffer): Promise<Buffer> {
  const img = sharp(photo).rotate();
  const { width = 0, height = 0 } = await img.metadata();
  if (width < 50 || height < 50) return toTexture(photo);
  const w = Math.round(width * 0.6), h = Math.round(height * 0.6);
  const cut = await sharp(photo).rotate().extract({ left: Math.round((width - w) / 2), top: Math.round((height - h) / 2), width: w, height: h }).toBuffer();
  return toTexture(cut);
}

/** Square-ish JPEG texture, longest side TEXTURE_MAX_PX, EXIF rotation applied. */
export function toTexture(photo: Buffer): Promise<Buffer> {
  return sharp(photo).rotate().resize({ width: TEXTURE_MAX_PX, height: TEXTURE_MAX_PX, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
}
