import { scoreCase } from './discovery-metrics.js';
import type {
  CaseScore,
  CatalogLot,
  DiscoveryCase,
  DiscoveryEngine,
  EngineOutput,
} from './discovery-eval.types.js';

export interface DiscoveryRunOptions {
  organizationId: string;
  cases: DiscoveryCase[];
  catalog: CatalogLot[];
  engine: DiscoveryEngine;
  /** Stop starting new cases once this much was spent (USD). */
  budgetUsd: number;
  concurrency?: number;
  /** Per-case time limit (ms); a case that takes longer is scored as an error. */
  timeoutMs?: number;
  onResult?: (r: CaseScore, out: EngineOutput | null) => Promise<void> | void;
  shouldStop?: () => boolean;
}

export type DiscoveryStopReason = 'done' | 'budget' | 'cancelled';

/**
 * Runs every case once through the engine (a product search is deterministic enough that one run
 * per case is the score; latency is measured per case) and scores it in code. Cases run with a
 * small concurrency; a failing case is recorded as an error and the run goes on.
 */
export async function runDiscoveryEval(
  opts: DiscoveryRunOptions,
): Promise<{ results: CaseScore[]; stoppedReason: DiscoveryStopReason }> {
  const catalog = new Map(opts.catalog.map((l) => [l.id, l]));
  const queue = [...opts.cases];
  const results: CaseScore[] = [];
  let spent = 0;
  let stoppedReason: DiscoveryStopReason = 'done';
  const timeoutMs = opts.timeoutMs ?? 60_000;

  const one = async (c: DiscoveryCase) => {
    let out: EngineOutput | null = null;
    let error: string | undefined;
    const t0 = Date.now();
    try {
      out = await Promise.race([
        opts.engine.search(opts.organizationId, c),
        new Promise<never>((_, reject) =>
          setTimeout(
            () => reject(new Error(`timed out after ${timeoutMs} ms`)),
            timeoutMs,
          ),
        ),
      ]);
      if (out && !out.latencyMs) out = { ...out, latencyMs: Date.now() - t0 };
    } catch (err: any) {
      error = String(err?.message || err).slice(0, 300);
    }
    const r = scoreCase(c, out, catalog, error);
    spent += r.costUsd || 0;
    results.push(r);
    await opts.onResult?.(r, out);
  };

  const workers = Array.from(
    { length: Math.max(1, opts.concurrency ?? 3) },
    async () => {
      while (queue.length) {
        if (opts.shouldStop?.()) {
          stoppedReason = 'cancelled';
          return;
        }
        if (spent >= opts.budgetUsd) {
          stoppedReason = 'budget';
          return;
        }
        const c = queue.shift();
        if (c) await one(c);
      }
    },
  );
  await Promise.all(workers);
  return { results, stoppedReason };
}

export function estimateDiscoveryRun(
  cases: DiscoveryCase[],
  engine: DiscoveryEngine,
) {
  const photo = cases.filter((c) => c.modality === 'photo').length;
  // Photo cases cost more (image vector + vision check); text cases about one query embedding.
  const totalUsd =
    Math.round(
      (cases.length - photo) * engine.estimatedUsdPerCase * 10000 +
        photo * engine.estimatedUsdPerCase * 6 * 10000,
    ) / 10000;
  return { cases: cases.length, photoCases: photo, totalUsd };
}
