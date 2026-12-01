import sharp from 'sharp';

/**
 * Small preview of a photo for chat bubbles and lists (`?w=` on the media links): a few dozen KB
 * instead of the full photo, so chats open fast. The full photo is loaded when it is opened.
 */
export const PREVIEW_MIN_WIDTH = 160;
export const PREVIEW_MAX_WIDTH = 1080;

/** Width asked for, clamped; null = full photo. */
export function previewWidth(raw: unknown): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(PREVIEW_MAX_WIDTH, Math.max(PREVIEW_MIN_WIDTH, Math.round(n)));
}

export function isPreviewablePhoto(mimeType?: string | null): boolean {
  return /^image\/(jpe?g|png|webp)$/i.test(mimeType || '');
}

const cache = new Map<string, Buffer>();
const CACHE_ITEMS = 300;

/** JPEG preview `width` px wide (never larger than the photo); cached in memory. */
export async function photoPreview(cacheKey: string, photo: Buffer, width: number): Promise<Buffer> {
  const id = `${cacheKey}@${width}`;
  const hit = cache.get(id);
  if (hit) return hit;
  const out = await sharp(photo)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .jpeg({ quality: 72, mozjpeg: true })
    .toBuffer();
  if (cache.size >= CACHE_ITEMS) cache.delete(cache.keys().next().value!);
  cache.set(id, out);
  return out;
}
