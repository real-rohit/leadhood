import { videoStudioService } from '@/services/video-studio.service';

/**
 * The Studio editor's media resolver: Timeline v1 holds private R2 keys (`mediaKey`, `takeKey`,
 * `trackKey`), and the editor asks for a playable link per key. Links are signed for one hour on
 * the server, so each one is kept in memory and asked for again a while before it runs out.
 */

/** Server links last 60 min; a cached link is reused for 45 so a long preview never plays a dead one. */
export const STUDIO_MEDIA_URL_TTL_MS = 45 * 60 * 1000;

export interface StudioMediaResolverOptions {
  /** How long a link is reused. */
  ttlMs?: number;
  /** Where links come from (tests pass a fake). */
  fetchUrl?: (projectId: string, key: string) => Promise<string>;
  now?: () => number;
}

export interface StudioMediaResolver {
  (key: string): Promise<string>;
  /** Forget one link (for example after a `<video>` error on an expired link), or all of them. */
  invalidate(key?: string): void;
  /** Links held right now (expired ones are dropped first). */
  size(): number;
}

interface CachedUrl {
  url: string;
  expiresAt: number;
}

export function createStudioMediaResolver(
  projectId: string,
  options: StudioMediaResolverOptions = {},
): StudioMediaResolver {
  const ttlMs = options.ttlMs ?? STUDIO_MEDIA_URL_TTL_MS;
  const fetchUrl = options.fetchUrl ?? ((id: string, key: string) => videoStudioService.mediaUrl(id, key));
  const now = options.now ?? (() => Date.now());
  const cache = new Map<string, CachedUrl>();
  /** One request per key, however many clips ask at once. */
  const inflight = new Map<string, Promise<string>>();

  const resolve = (rawKey: string): Promise<string> => {
    const key = String(rawKey ?? '').trim();
    if (!key) return Promise.reject(new Error('This clip has no media file.'));

    const hit = cache.get(key);
    if (hit && hit.expiresAt > now()) return Promise.resolve(hit.url);
    if (hit) cache.delete(key);

    const pending = inflight.get(key);
    if (pending) return pending;

    const request = fetchUrl(projectId, key)
      .then((url) => {
        // A failed or empty answer is never cached, so the next ask tries again.
        if (!url) throw new Error('This media file could not be opened.');
        // Only keep the link if nobody invalidated the key while it was loading.
        if (inflight.get(key) === request) cache.set(key, { url, expiresAt: now() + ttlMs });
        return url;
      })
      .finally(() => {
        if (inflight.get(key) === request) inflight.delete(key);
      });
    inflight.set(key, request);
    return request;
  };

  const resolver = resolve as StudioMediaResolver;
  resolver.invalidate = (key?: string) => {
    if (key === undefined) {
      cache.clear();
      inflight.clear();
      return;
    }
    const clean = key.trim();
    cache.delete(clean);
    inflight.delete(clean);
  };
  resolver.size = () => {
    const at = now();
    for (const [key, entry] of cache) if (entry.expiresAt <= at) cache.delete(key);
    return cache.size;
  };
  return resolver;
}
