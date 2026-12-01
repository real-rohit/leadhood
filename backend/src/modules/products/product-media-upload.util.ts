/** Limits for photos/videos uploaded to a CRM-managed product. */
export const MAX_PRODUCT_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_PRODUCT_VIDEO_BYTES = 100 * 1024 * 1024;

const VIDEO_EXT_RE = /\.(mp4|mov|webm|m4v)$/i;
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|gif|heic|heif)$/i;

export type ProductUploadKind = 'image' | 'video';

/**
 * Classify an upload by mime type (falling back to the file extension, since
 * some browsers send an empty type for .mov/.heic). Null = not allowed.
 */
export function productUploadKind(
  mimeType?: string | null,
  fileName?: string | null,
): ProductUploadKind | null {
  const mime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  const name = (fileName || '').trim();
  if (VIDEO_EXT_RE.test(name)) return 'video';
  if (IMAGE_EXT_RE.test(name)) return 'image';
  return null;
}

/** Error message when the upload is not allowed, else null. */
export function productUploadError(
  kind: ProductUploadKind | null,
  sizeBytes: number,
): string | null {
  if (!kind) return 'Only photos and videos can be uploaded';
  if (sizeBytes <= 0) return 'The file is empty';
  const max =
    kind === 'video' ? MAX_PRODUCT_VIDEO_BYTES : MAX_PRODUCT_IMAGE_BYTES;
  if (sizeBytes > max) {
    return `${kind === 'video' ? 'Video' : 'Photo'} is larger than ${Math.round(max / 1024 / 1024)} MB`;
  }
  return null;
}

/** Move one URL to the front (cover photo), keeping the rest in order. */
export function moveUrlToFront(urls: string[], url: string): string[] {
  if (!urls.includes(url)) return urls;
  return [url, ...urls.filter((u) => u !== url)];
}
