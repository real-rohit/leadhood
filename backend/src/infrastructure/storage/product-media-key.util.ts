/**
 * Product photos/videos are saved as storage keys ("products/…"), like chat media. The public link
 * is built when read, from S3_PRODUCTS_PUBLIC_BASE_URL, so changing the media domain is only an env
 * change. Old saved links on our own hosts still work and become keys again when saved.
 * No imports: the DB schema (and drizzle-kit) loads this file.
 */

export const PRODUCT_MEDIA_KEY_PREFIX = 'products/';

/** Hosts our product links were ever saved under. Links on these are turned back into keys. */
const OWN_PRODUCT_MEDIA_HOSTS = ['media.ventaiq.in', 'media.ventaiq.si', 'media.ventaiq.ai'];

/** Same base as S3StorageService.getPublicUrl for products/ keys. */
function productsPublicBase(): string | null {
  const raw =
    process.env.S3_PRODUCTS_PUBLIC_BASE_URL?.trim() ||
    process.env.S3_PUBLIC_BASE_URL?.trim();
  return raw ? raw.replace(/\/+$/, '') : null;
}

/** What to save: our product link → its key. Keys and outside links (EasyStone…) stay as they are. */
export function productMediaToKey(value: string): string {
  if (typeof value !== 'string') return value;
  const v = value.trim();
  if (v.startsWith(PRODUCT_MEDIA_KEY_PREFIX)) return v;
  if (!/^https?:\/\//i.test(v)) return value;
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    return value;
  }
  if (url.search || url.hash) return value;
  const base = productsPublicBase();
  let key: string | null = null;
  if (base && v.startsWith(`${base}/`)) key = v.slice(base.length + 1);
  else if (OWN_PRODUCT_MEDIA_HOSTS.includes(url.hostname.toLowerCase())) {
    key = v.slice(url.origin.length + 1);
  }
  return key && key.startsWith(PRODUCT_MEDIA_KEY_PREFIX) ? key : value;
}

/** What to show/send: a key → today's public link. Full links (old rows, outside links) pass through. */
export function productMediaToUrl(value: string): string {
  if (
    typeof value !== 'string' ||
    !value.startsWith(PRODUCT_MEDIA_KEY_PREFIX)
  ) {
    return value;
  }
  const base = productsPublicBase();
  return base ? `${base}/${value}` : value;
}

export function productMediaListToKeys(values: unknown): unknown {
  return Array.isArray(values)
    ? values.map((v) => (typeof v === 'string' ? productMediaToKey(v) : v))
    : values;
}

export function productMediaListToUrls<T>(values: T): T {
  return (
    Array.isArray(values)
      ? values.map((v) => (typeof v === 'string' ? productMediaToUrl(v) : v))
      : values
  ) as T;
}
