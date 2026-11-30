import { createHash } from 'node:crypto';
import { mapExternalHitMedia } from './external-product-media.util.js';

const KNOWN_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'gif',
  'mp4',
  'mov',
  'webm',
  'm4v',
]);

/**
 * Stable key per product + source URL, so re-running the mirror never
 * uploads twice and all of a product's files live under one prefix.
 */
export function mirrorObjectKey(
  organizationId: string,
  productId: string,
  sourceUrl: string,
): string {
  const hash = createHash('sha1').update(sourceUrl.trim()).digest('hex');
  let ext = 'bin';
  try {
    const match = new URL(sourceUrl.trim()).pathname.match(
      /\.([a-z0-9]{2,5})$/i,
    );
    if (match && KNOWN_EXTENSIONS.has(match[1].toLowerCase())) {
      ext = match[1].toLowerCase();
    }
  } catch {
    // keep bin
  }
  return `${productMediaPrefix(organizationId, productId)}${hash}.${ext}`;
}

/** Every object of a product (mirrored + manual uploads) lives under this prefix. */
export function productMediaPrefix(
  organizationId: string,
  productId: string,
): string {
  return `products/${organizationId}/${productId}/`;
}

/**
 * The external source media of a mirrored product. Sync stores the raw Meili
 * hit in metadata, so its `image` field survives our URL rewrite.
 */
export function sourceMediaOfProduct(product: {
  metadata?: Record<string, any> | null;
}): { images: string[]; videos: string[] } {
  return mapExternalHitMedia(product.metadata?.image);
}

/** Swap each source URL for its mirrored public URL when one exists. */
export function applyMirrorMap(
  sourceUrls: string[],
  mirrored: Map<string, string>,
): string[] {
  return sourceUrls.map((url) => mirrored.get(url) ?? url);
}

export function sameUrlList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((url, i) => url === b[i]);
}

/** Order-insensitive comparison of source media sets (drives re-embed). */
export function urlSetKey(urls: string[]): string {
  return [...urls]
    .map((u) => u.trim())
    .filter(Boolean)
    .sort()
    .join('|');
}
