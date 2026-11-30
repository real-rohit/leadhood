/** Pure helpers for the vendor photo library and catalogues (docs/vendors/contracts.md §4.3). Owner: be-media. */

/** embed_error when the org's daily photo limit (or AI processing off) stopped the run: not a failed try. */
export const MEDIA_EMBED_ERROR_DAILY_LIMIT = 'daily_limit';
/** embed_error when the org AI spend cap stopped the run: not retried while the cap holds. */
export const MEDIA_EMBED_ERROR_SPEND_CAP = 'spend_cap';
/** Photo uploads (and photo-search images). */
export const VENDOR_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;

/** Private bucket key: vendors/<orgId>/<vendorId>/<uuid>.<ext>. */
export function vendorMediaKey(organizationId: string, vendorId: string, id: string, ext: string): string {
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '_');
  return ['vendors', safe(organizationId), safe(vendorId), `${safe(id)}.${safe(ext || 'bin')}`].join('/');
}

/** Catalogue file key: vendors/<orgId>/<vendorId>/catalogues/<uuid>.<ext>. */
export function vendorCatalogueKey(organizationId: string, vendorId: string, id: string, ext: string): string {
  const safe = (s: string) => s.replace(/[^a-zA-Z0-9._-]/g, '_');
  return ['vendors', safe(organizationId), safe(vendorId), 'catalogues', `${safe(id)}.${safe(ext || 'bin')}`].join('/');
}

export function imageExtFor(mimeType: string): string {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  return 'jpg';
}

/** A file ref that is a PDF (mime, file name, key or link ending in .pdf). */
export function isPdfRef(ref: {
  mimeType?: string | null;
  fileName?: string | null;
  storageKey?: string | null;
  url?: string | null;
}): boolean {
  if ((ref.mimeType || '').toLowerCase().includes('pdf')) return true;
  return [ref.fileName, ref.storageKey, ref.url].some((v) => typeof v === 'string' && /\.pdf(\?|#|$)/i.test(v.trim()));
}

/** A timestamp as Postgres prints it (created_at::text, microseconds) or an ISO string. */
const CURSOR_TIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;

/**
 * Opaque keyset cursor for the photo list (newest first). Pass created_at::text (full microsecond
 * precision) so rows saved in the same millisecond as the page's last row are not skipped; a Date
 * (millisecond precision) still works for callers that only have one.
 */
export function encodeMediaCursor(createdAt: Date | string, id: string): string {
  const c = typeof createdAt === 'string' ? createdAt : new Date(createdAt).toISOString();
  return Buffer.from(JSON.stringify({ c, id }), 'utf8').toString('base64url');
}

export function decodeMediaCursor(cursor: string | null | undefined): { c: string; id: string } | null {
  if (!cursor) return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { c?: unknown; id?: unknown };
    if (typeof v?.c !== 'string' || typeof v?.id !== 'string') return null;
    if (!CURSOR_TIME_RE.test(v.c.trim())) return null;
    if (!/^[0-9a-f-]{36}$/i.test(v.id)) return null;
    return { c: v.c.trim(), id: v.id };
  } catch {
    return null;
  }
}

/** Gemini responseSchema for one vendor photo description. */
export function photoDescribeSchema(): Record<string, any> {
  return {
    type: 'OBJECT',
    properties: {
      productName: { type: 'STRING', description: 'Product / variety / model name, or a short plain name of the item.' },
      caption: { type: 'STRING', description: 'One short sentence in English on how it looks.' },
      tags: { type: 'ARRAY', items: { type: 'STRING' }, description: '4–10 lowercase search words.' },
    },
    required: ['productName', 'caption', 'tags'],
  };
}

const PHONE_RE = /\+?\d[\d\s-]{8,}\d/g;

/** The model's photo description, trimmed; phone-like numbers removed (never stored on a photo label). */
export function cleanPhotoDescription(raw: unknown): { productName: string | null; caption: string | null; tags: string[] } {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const text = (v: unknown, max: number) => {
    if (typeof v !== 'string') return null;
    const s = v.replace(PHONE_RE, '').replace(/\s+/g, ' ').trim();
    return s ? s.slice(0, max) : null;
  };
  const tags = Array.isArray(o.tags)
    ? [
        ...new Set(
          o.tags
            .map((t) => (typeof t === 'string' ? t.replace(PHONE_RE, '').toLowerCase().replace(/\s+/g, ' ').trim() : ''))
            .filter((t) => t.length >= 2 && t.length <= 40),
        ),
      ].slice(0, 12)
    : [];
  return { productName: text(o.productName, 200), caption: text(o.caption, 500), tags };
}
