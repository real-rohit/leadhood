/**
 * Chat brain v3 (P6): run-level numbers from v3 decision traces (golden-set runs, shadow replays):
 * cost and latency per turn, cache hit rate, model rounds per turn, outcomes and tool use.
 */
export interface V3RunMetrics {
  turns: number;
  /** Turns that produced no reply (blocked by the gate, or nothing to send). */
  emptyReplies: number;
  costPerTurnUsd: number | null;
  latencyMsMedian: number | null;
  latencyMsP90: number | null;
  /** Cached prompt tokens / all prompt tokens. */
  cacheHitRate: number | null;
  /** Share of model rounds that read the cache at all. */
  cachedRoundShare: number | null;
  roundsPerTurn: number | null;
  correctiveRetryShare: number | null;
  outcomes: Record<string, number>;
  handovers: number;
  tools: Record<string, number>;
  gateBlocks: Record<string, number>;
  notStockedTurns: number;
  offerTurns: number;
}

const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
}

/** Pure: traces as BrainV3Service.draftEval / runTurn record them (+ costUsd, latencyMs, empty). */
export function summarizeV3Traces(
  traces: Array<Record<string, any>>,
): V3RunMetrics {
  const real = traces.filter((t) => t && (t.roundCount ?? 0) > 0);
  const sum = (f: (t: Record<string, any>) => number) =>
    real.reduce((n, t) => n + (Number(f(t)) || 0), 0);
  const prompt = sum((t) => t.tokens?.prompt);
  const cached = sum((t) => t.tokens?.cached);
  const rounds = sum((t) => t.roundCount);
  const count = <T extends string>(list: T[]) =>
    list.reduce<Record<string, number>>((m, k) => {
      m[k] = (m[k] ?? 0) + 1;
      return m;
    }, {});
  const lat = real.map((t) => Number(t.latencyMs) || 0).sort((a, b) => a - b);
  return {
    turns: real.length,
    emptyReplies: real.filter((t) => t.empty).length,
    costPerTurnUsd: real.length
      ? round(sum((t) => t.costUsd) / real.length, 5)
      : null,
    latencyMsMedian: quantile(lat, 0.5),
    latencyMsP90: quantile(lat, 0.9),
    cacheHitRate: prompt ? round(cached / prompt, 3) : null,
    cachedRoundShare: rounds
      ? round(sum((t) => t.cacheHitRounds) / rounds, 3)
      : null,
    roundsPerTurn: real.length ? round(rounds / real.length, 2) : null,
    correctiveRetryShare: real.length
      ? round(real.filter((t) => t.correctiveRetry).length / real.length, 3)
      : null,
    outcomes: count(real.map((t) => String(t.outcome ?? 'unknown'))),
    handovers: real.filter((t) => t.handover).length,
    tools: count(
      real.flatMap((t) =>
        (t.toolCalls ?? []).map((c: any) => String(c?.name ?? c)),
      ),
    ),
    gateBlocks: count(
      real.flatMap((t) =>
        (t.gate ?? []).flatMap((g: any) =>
          (g.checks ?? [])
            .filter((c: any) => c.outcome === 'block')
            .map((c: any) => String(c.check)),
        ),
      ),
    ),
    notStockedTurns: real.filter((t) => (t.notStocked ?? []).length).length,
    offerTurns: real.filter((t) => (t.offers ?? []).length).length,
  };
}
