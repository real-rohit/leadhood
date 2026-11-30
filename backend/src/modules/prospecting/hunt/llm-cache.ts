import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { scrapingdogCache } from '../../../core/database/schema/leadhood.js';
import type { HuntLlm } from './hunt.agent.js';

/** Recorded Claude answers live in the response cache under this endpoint name (never counted as Scrapingdog usage). */
export const LLM_CACHE_ENDPOINT = 'claude';
const TTL_MS = 365 * 86_400_000;

export const DEMO_LLM_MISS = 'Demo mode: this AI step was not recorded. Re-run one of the pre-cached demo hunts.';

function keyOf(params: unknown): string {
  return createHash('sha256').update(JSON.stringify(params)).digest('hex');
}

/**
 * Wraps the hunt's Claude client: every answer is recorded by a hash of its request. In demo mode
 * (live = null) only recorded answers are served, so a pre-run hunt replays offline exactly.
 */
export function cachedLlm(db: any, live: HuntLlm | null): HuntLlm {
  return {
    create: async (params) => {
      const key = keyOf(params);
      if (!live) {
        const [row] = await db
          .select({ body: scrapingdogCache.body })
          .from(scrapingdogCache)
          .where(and(eq(scrapingdogCache.key, key), eq(scrapingdogCache.endpoint, LLM_CACHE_ENDPOINT)))
          .limit(1);
        if (!row) throw new Error(DEMO_LLM_MISS);
        return JSON.parse(row.body);
      }
      const answer = await live.create(params);
      const body = JSON.stringify(answer);
      await db
        .insert(scrapingdogCache)
        .values({ key, endpoint: LLM_CACHE_ENDPOINT, params: { model: String((params as any).model ?? '') }, body, contentType: 'application/json', expiresAt: new Date(Date.now() + TTL_MS) })
        .onConflictDoUpdate({ target: scrapingdogCache.key, set: { body, expiresAt: new Date(Date.now() + TTL_MS) } })
        .catch(() => undefined);
      return answer;
    },
  };
}
