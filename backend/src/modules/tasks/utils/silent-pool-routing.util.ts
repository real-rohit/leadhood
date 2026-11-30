/**
 * Silent leads nobody has worked (§10bn): the lead has no owner, or its owner never messaged, called or
 * noted it (the pool used to park leads on a few people). Their silent-lead tasks go to today's
 * escalation pool, at most `limit` open ones per agent at a time; the rest wait in a queue and are
 * handed out as agents free up or join the pool. Nothing is ever taken away from an agent.
 */

export interface PoolAgentLoad {
  /** Open pool-routed silent tasks this agent holds. */
  open: number;
  /** When this agent last got one (ms) — ties go to whoever waited longest. */
  lastAssignedAt: number;
}

/** Default max open unworked silent leads per agent. 0 = no limit. */
export const DEFAULT_UNWORKED_LEAD_LIMIT = 0;

/** Least-loaded pool agent under `limit` (0 = unlimited); null when everyone is full. */
export function pickAgentWithCapacity(
  pool: string[],
  loads: Map<string, PoolAgentLoad>,
  limit: number,
): string | null {
  let best: string | null = null;
  let bestLoad: PoolAgentLoad | null = null;
  for (const id of [...pool].sort()) {
    const load = loads.get(id) ?? { open: 0, lastAssignedAt: 0 };
    if (limit > 0 && load.open >= limit) continue;
    if (
      !bestLoad ||
      load.open < bestLoad.open ||
      (load.open === bestLoad.open && load.lastAssignedAt < bestLoad.lastAssignedAt)
    ) {
      best = id;
      bestLoad = load;
    }
  }
  return best;
}

export const QUEUE_PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
