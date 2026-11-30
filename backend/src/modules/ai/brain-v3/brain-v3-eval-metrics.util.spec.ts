import { summarizeV3Traces } from './brain-v3-eval-metrics.util.js';

describe('summarizeV3Traces', () => {
  it('cost, latency, cache, rounds, outcomes and tools', () => {
    const m = summarizeV3Traces([
      {
        roundCount: 2,
        tokens: { prompt: 10000, cached: 8000 },
        cacheHitRounds: 2,
        costUsd: 0.02,
        latencyMs: 4000,
        outcome: 'reply',
        toolCalls: [{ name: 'search_products' }],
        gate: [{ ok: true, checks: [] }],
      },
      {
        roundCount: 3,
        tokens: { prompt: 10000, cached: 2000 },
        cacheHitRounds: 1,
        costUsd: 0.04,
        latencyMs: 8000,
        outcome: 'blocked',
        empty: true,
        correctiveRetry: true,
        handover: true,
        notStocked: ['Kota'],
        toolCalls: [{ name: 'search_products' }, { name: 'look_up_handbook' }],
        gate: [{ ok: false, checks: [{ check: 'repeat', outcome: 'block' }] }],
      },
      { skipped: true },
    ]);
    expect(m.turns).toBe(2);
    expect(m.costPerTurnUsd).toBe(0.03);
    expect(m.cacheHitRate).toBe(0.5);
    expect(m.cachedRoundShare).toBe(0.6);
    expect(m.roundsPerTurn).toBe(2.5);
    expect(m.outcomes).toEqual({ reply: 1, blocked: 1 });
    expect(m.tools).toEqual({ search_products: 2, look_up_handbook: 1 });
    expect(m.gateBlocks).toEqual({ repeat: 1 });
    expect(m.emptyReplies).toBe(1);
    expect(m.notStockedTurns).toBe(1);
    expect(m.latencyMsMedian).toBe(8000);
  });

  it('empty input', () => {
    expect(summarizeV3Traces([]).costPerTurnUsd).toBeNull();
  });
});
