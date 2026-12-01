/**
 * Downloads an image the business pointed us at (its logo, its library photos) with guards:
 * https only (plain http allowed off production for local testing), a time limit, a size cap,
 * no redirects, and in production no IP addresses or internal host names.
 */
const MAX_BYTES = 3 * 1024 * 1024;

export function isPublicHost(url: string): boolean {
  if (process.env.NODE_ENV !== 'production') return true;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (!host.includes('.') || /^[\d.]+$/.test(host) || host.includes(':')) {
      return false;
    }
    return !/(^localhost$|\.local$|\.internal$|\.localdomain$)/.test(host);
  } catch {
    return false;
  }
}

/** The image's bytes, or null when the link isn't allowed or isn't a small enough image. */
export async function fetchImage(
  url: string | null | undefined,
): Promise<Buffer | null> {
  if (!url) return null;
  const allowed =
    /^https:\/\//i.test(url) ||
    (process.env.NODE_ENV !== 'production' && /^http:\/\//i.test(url));
  if (!allowed || !isPublicHost(url)) return null;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(8_000),
    redirect: 'error',
  });
  const type = res.headers.get('content-type') || '';
  if (!res.ok || !type.startsWith('image/')) return null;
  const length = Number(res.headers.get('content-length'));
  if (length > MAX_BYTES) return null;
  const bytes = Buffer.from(await res.arrayBuffer());
  return bytes.length > MAX_BYTES ? null : bytes;
}
