'use client';

import { useQuery } from '@tanstack/react-query';
import { TRADING_KEYS, isRouteMissing } from '@/services/trading.service';

/**
 * One part of a deal from builder A / B routes. `missing` = the route is not on the server yet
 * (the panel says "not live yet" instead of an error).
 */
export function useDealPart<T>(dealId: string, part: string, fetcher: () => Promise<T>, opts: { enabled?: boolean; refetchInterval?: number } = {}) {
  const q = useQuery({
    queryKey: TRADING_KEYS.part(dealId, part),
    queryFn: async (): Promise<{ data: T | null; missing: boolean }> => {
      try {
        return { data: await fetcher(), missing: false };
      } catch (err) {
        if (isRouteMissing(err)) return { data: null, missing: true };
        throw err;
      }
    },
    retry: false,
    enabled: opts.enabled ?? true,
    refetchInterval: opts.refetchInterval,
  });
  return { ...q, data: q.data?.data ?? null, missing: !!q.data?.missing };
}
