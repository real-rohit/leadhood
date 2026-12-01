import { Logger } from '@nestjs/common';
import type { RedisService } from './redis.service.js';

const logger = new Logger('SwrCache');

/** One in-flight compute per key per process, so a burst of requests runs it once. */
const inflight = new Map<string, Promise<unknown>>();

type Entry<T> = { at: number; v: T };

export type SwrOptions = {
  /** Younger than this: served as-is. */
  freshSeconds: number;
  /** Older than fresh but younger than this: served instantly, refreshed in the background. */
  maxAgeSeconds: number;
};

/**
 * Stale-while-revalidate over Redis. Heavy aggregate endpoints (insights, facets) answer from
 * cache in milliseconds; only the very first request for a key waits for the compute.
 */
export async function swrCache<T>(
  redis: RedisService,
  key: string,
  opts: SwrOptions,
  compute: () => Promise<T>,
): Promise<T> {
  let entry: Entry<T> | null = null;
  try {
    const raw = await redis.get(key);
    if (raw) entry = JSON.parse(raw) as Entry<T>;
  } catch {
    entry = null;
  }

  const run = (): Promise<T> => {
    const existing = inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = compute()
      .then(async (v) => {
        try {
          await redis.set(key, JSON.stringify({ at: Date.now(), v }), opts.maxAgeSeconds);
        } catch (error) {
          logger.warn(`Cache write failed for ${key}: ${error instanceof Error ? error.message : error}`);
        }
        return v;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  if (!entry || typeof entry.at !== 'number') return run();

  if (Date.now() - entry.at > opts.freshSeconds * 1000) {
    // Other backend replicas may hold the same stale entry; only one refreshes it.
    const claimed = await redis
      .setIfNotExists(`${key}:refresh`, '1', Math.max(30, opts.freshSeconds))
      .catch(() => true);
    if (claimed) {
      run().catch((error) =>
        logger.warn(`Background refresh failed for ${key}: ${error instanceof Error ? error.message : error}`),
      );
    }
  }
  return entry.v;
}
