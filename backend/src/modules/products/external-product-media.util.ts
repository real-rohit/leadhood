/**
 * Meilisearch EasyStone hits mix photos + videos in `hit.image[]`
 * as `{ url: string }` (jpg/png + mp4/mov). CRM maps them into
 * separate `images` / `videos` arrays.
 */

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)(?:\?|#|$)/i;

export function isProductVideoUrl(url?: string | null): boolean {
  if (!url || typeof url !== 'string') return false;
  return VIDEO_EXT_RE.test(url.trim());
}

export function mapExternalHitMedia(
  imageField: unknown,
): { images: string[]; videos: string[] } {
  const images: string[] = [];
  const videos: string[] = [];
  if (!Array.isArray(imageField)) {
    return { images, videos };
  }

  for (const entry of imageField) {
    const url =
      typeof entry === 'string'
        ? entry.trim()
        : entry &&
            typeof entry === 'object' &&
            typeof (entry as { url?: unknown }).url === 'string'
          ? String((entry as { url: string }).url).trim()
          : '';
    if (!url) continue;
    if (isProductVideoUrl(url)) {
      videos.push(url);
    } else {
      images.push(url);
    }
  }

  return { images, videos };
}

/** Photos first, then videos — for AI attach / outbound payloads. */
export function mergeProductMediaForOutbound(
  images?: string[] | null,
  videos?: string[] | null,
  max = 5,
): string[] {
  const out: string[] = [];
  for (const url of [...(images || []), ...(videos || [])]) {
    if (typeof url !== 'string' || !url.trim()) continue;
    if (out.includes(url.trim())) continue;
    out.push(url.trim());
    if (out.length >= max) break;
  }
  return out;
}
