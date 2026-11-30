/**
 * WhatsApp / Evolution image payloads include a tiny JPEG preview
 * (`jpegThumbnail`) so the inbox can render immediately, before media-ingest
 * downloads the full file from Evolution/CDN.
 */

const MAX_THUMB_BYTES = 64 * 1024;
const MIN_THUMB_BYTES = 32;

function bytesFromUnknown(value: unknown): Buffer | null {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const comma = trimmed.indexOf('base64,');
    const b64 =
      comma >= 0 && trimmed.startsWith('data:')
        ? trimmed.slice(comma + 'base64,'.length)
        : trimmed;
    try {
      const buf = Buffer.from(b64, 'base64');
      return buf.length >= MIN_THUMB_BYTES ? buf : null;
    } catch {
      return null;
    }
  }

  if (Array.isArray(value)) {
    const nums = value.filter((n): n is number => typeof n === 'number');
    return nums.length >= MIN_THUMB_BYTES ? Buffer.from(nums) : null;
  }

  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    if (Array.isArray(rec.data)) return bytesFromUnknown(rec.data);

    const keys = Object.keys(rec).filter((k) => /^\d+$/.test(k));
    if (keys.length >= MIN_THUMB_BYTES) {
      keys.sort((a, b) => Number(a) - Number(b));
      const nums = keys
        .map((k) => rec[k])
        .filter((n): n is number => typeof n === 'number');
      if (nums.length >= MIN_THUMB_BYTES) return Buffer.from(nums);
    }
  }

  return null;
}

function findJpegThumbnail(node: unknown, depth = 0): unknown {
  if (!node || depth > 6) return undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findJpegThumbnail(item, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  if (typeof node !== 'object') return undefined;
  const rec = node as Record<string, unknown>;
  if (rec.jpegThumbnail) return rec.jpegThumbnail;
  for (const key of ['message', 'imageMessage', 'videoMessage', 'data']) {
    if (rec[key]) {
      const found = findJpegThumbnail(rec[key], depth + 1);
      if (found) return found;
    }
  }
  return undefined;
}

function isJpeg(buf: Buffer): boolean {
  return buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8;
}

/** Compact data-URL for inbox preview, or undefined if payload has none. */
export function extractWhatsappJpegThumbnailDataUrl(
  raw: unknown,
): string | undefined {
  const buf = bytesFromUnknown(findJpegThumbnail(raw));
  if (!buf || buf.length > MAX_THUMB_BYTES || !isJpeg(buf)) return undefined;
  return `data:image/jpeg;base64,${buf.toString('base64')}`;
}
