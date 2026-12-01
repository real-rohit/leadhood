import { createHash } from 'crypto';

export const IMAGE_REACHABILITY_CACHE_PREFIX = 'product_img_reach:';
/** Reachable URLs: long TTL to avoid re-probing hot catalog images. */
export const IMAGE_REACHABLE_TTL_OK_SECONDS = 7 * 24 * 60 * 60;
/** Broken URLs: shorter TTL so fixes (e.g. re-uploaded media) recover faster. */
export const IMAGE_REACHABLE_TTL_BAD_SECONDS = 6 * 60 * 60;

/** Definitive outcomes only. `unknown` must not be cached as bad. */
export type ImageReachability = 'ok' | 'bad' | 'unknown';

export function imageReachabilityCacheKey(url: string): string {
  const hash = createHash('sha1').update(url.trim()).digest('hex');
  return `${IMAGE_REACHABILITY_CACHE_PREFIX}${hash}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function classifyStatus(status: number): ImageReachability {
  if (status >= 200 && status < 300) return 'ok';
  if (status === 404 || status === 410) return 'bad';
  return 'unknown';
}

/**
 * Lightweight probe: HEAD first, GET Range fallback when HEAD is inconclusive.
 *
 * - `ok` / `bad` are cacheable
 * - `unknown` (timeout, 403, 5xx, network) must NOT be treated as 404 —
 *   fail-open so transient probe issues don't block all photo sends
 */
export async function probeImageUrl(
  url: string,
  timeoutMs = 3000,
): Promise<ImageReachability> {
  const trimmed = (url || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return 'bad';

  try {
    const head = await fetchWithTimeout(
      trimmed,
      { method: 'HEAD', redirect: 'follow' },
      timeoutMs,
    );
    const headClass = classifyStatus(head.status);
    if (headClass === 'ok') return 'ok';
    if (headClass === 'bad') return 'bad';

    // HEAD unsupported / blocked / inconclusive → try a tiny GET.
    const get = await fetchWithTimeout(
      trimmed,
      {
        method: 'GET',
        redirect: 'follow',
        headers: { Range: 'bytes=0-0' },
      },
      timeoutMs,
    );
    return classifyStatus(get.status);
  } catch {
    return 'unknown';
  }
}
