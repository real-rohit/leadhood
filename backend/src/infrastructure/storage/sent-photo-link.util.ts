import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signed link to a photo with the company logo on it (/api/public/sent-photo/…, served by
 * SentPhotoLogoService). Given to providers that fetch a link, and to the inbox for photos that
 * went out with the logo, so the team sees what the customer got.
 */
export type SentPhotoRef = { key?: string; url?: string };
export type SignedSentPhoto = SentPhotoRef & { orgId: string; exp: number };

const DEFAULT_TTL_SECONDS = 3 * 24 * 60 * 60;

function secret() {
  return process.env.MCP_ENCRYPTION_KEY || process.env.JWT_SECRET || 'ventaiq-mcp-dev-key';
}

export function buildSentPhotoLink(orgId: string, ref: SentPhotoRef, ttlSeconds = DEFAULT_TTL_SECONDS): string {
  const body = Buffer.from(
    JSON.stringify({
      orgId,
      ...(ref.key ? { key: ref.key } : { url: ref.url }),
      // Rounded up to the next day so a photo keeps one link all day (browsers and the app cache it).
      exp: Math.ceil(Date.now() / 1000 / 86_400) * 86_400 + ttlSeconds,
      p: 'sent-photo',
    }),
    'utf8',
  ).toString('base64url');
  const token = `${body}.${createHmac('sha256', secret()).update(body).digest('base64url')}`;
  const base = (process.env.API_PUBLIC_URL || process.env.BACKEND_URL || 'http://localhost:4000').replace(/\/+$/, '');
  return `${base}/api/public/sent-photo/${token}/photo.jpg`;
}

export function verifySentPhotoToken(token: string): SignedSentPhoto | null {
  const raw = String(token || '').trim();
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = Buffer.from(raw.slice(dot + 1));
  const expected = Buffer.from(createHmac('sha256', secret()).update(body).digest('base64url'));
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (parsed?.p !== 'sent-photo' || !parsed.orgId || !(parsed.key || parsed.url)) return null;
    if (!(Number(parsed.exp) > Math.floor(Date.now() / 1000))) return null;
    return { orgId: String(parsed.orgId), key: parsed.key, url: parsed.url, exp: Number(parsed.exp) };
  } catch {
    return null;
  }
}

/** Logo links for a message's photos that went out with the logo (metadata.logoPhotos), else null. */
export function sentLogoLinksFor(metadata: Record<string, unknown>) {
  const orgId = typeof metadata.logoOrgId === 'string' ? metadata.logoOrgId : '';
  const sent = Array.isArray(metadata.logoPhotos)
    ? new Set(metadata.logoPhotos.filter((v): v is string => typeof v === 'string'))
    : null;
  if (!orgId || !sent?.size) return null;
  return {
    link: (keyOrUrl: string) => {
      const value = keyOrUrl.trim();
      if (!value || !sent.has(value)) return null;
      return buildSentPhotoLink(orgId, /^https?:\/\//i.test(value) ? { url: value } : { key: value });
    },
  };
}
