import { buildHealthReport, healthStatus, isWatchStalled, totalsOf, type AgentUsageRow } from './assistant-health.util.js';

const row = (op: string, calls: number, extra: Partial<AgentUsageRow> = {}): AgentUsageRow => ({
  op,
  calls,
  failures: 0,
  timeouts: 0,
  avgMs: 1000,
  costUsd: 0.01,
  ...extra,
});

describe('assistant-health.util', () => {
  const now = new Date('2026-11-03T10:00:00Z');
  const base = {
    now,
    members: { agentOn: 2, total: 5 },
    model: { provider: 'gemini', model: 'gemini-3.1-flash-lite', route: 'shim' as const },
    spendUsd: 0.5,
    capUsd: 2.5,
    memberCapUsd: 0.4,
    turnsToday: 12,
    usage: [row('staff_assistant', 10, { avgMs: 2000 }), row('staff_assistant_draft', 30, { avgMs: 1000 })],
    watchEnabled: true,
    lastTickAt: '2026-11-03T09:55:00Z',
    openChats: 3,
    aiDown: null,
  };

  it('totals weight latency by calls and sum timeouts', () => {
    const t = totalsOf([row('a', 10, { avgMs: 2000, timeouts: 1 }), row('b', 30, { avgMs: 1000, timeouts: 2 })]);
    expect(t).toEqual({ calls: 40, failures: 0, llmTimeouts24h: 3, avgMs: 1250, costUsd: 0.02 });
  });

  it('healthy org → ok, budget %, ops sorted by calls, openChats + llmTimeouts24h on the card', () => {
    const r = buildHealthReport(base);
    expect(r.status).toBe('ok');
    expect(r.budget.pct).toBe(20);
    expect(r.byOp24h[0].op).toBe('staff_assistant_draft');
    expect(r.openChats).toBe(3);
    expect(r.llm24h.llmTimeouts24h).toBe(0);
    expect(r.watch.stalled).toBe(false);
  });

  it('watch stalled only when on, someone has the agent, and the last tick is old', () => {
    expect(isWatchStalled({ enabled: true, agentOn: 1, lastTickAt: '2026-11-03T09:00:00Z', now: now.getTime() })).toBe(true);
    expect(isWatchStalled({ enabled: false, agentOn: 1, lastTickAt: '2026-11-03T09:00:00Z', now: now.getTime() })).toBe(false);
    expect(isWatchStalled({ enabled: true, agentOn: 0, lastTickAt: null, now: now.getTime() })).toBe(false);
    expect(isWatchStalled({ enabled: true, agentOn: 1, lastTickAt: null, now: now.getTime() })).toBeNull();
  });

  it('down beats warn; reasons listed worst first', () => {
    const r = healthStatus({
      aiDown: { kind: 'credits', since: 'x' },
      stalled: true,
      llm: { calls: 10, failures: 2, llmTimeouts24h: 4, avgMs: 0, costUsd: 0 },
      budgetPct: 85,
      agentOn: 1,
    });
    expect(r.status).toBe('down');
    expect(r.reasons).toEqual(['ai_credits', 'watch_stalled', 'budget_high', 'failures', 'timeouts']);
  });

  it('warns on spent budget, few calls never warn on failures', () => {
    const r = healthStatus({ aiDown: null, stalled: null, llm: { calls: 3, failures: 3, llmTimeouts24h: 0, avgMs: 0, costUsd: 0 }, budgetPct: 100, agentOn: 1 });
    expect(r).toEqual({ status: 'warn', reasons: ['budget_used'] });
  });

  it('zero cap with spend shows 100 %', () => {
    expect(buildHealthReport({ ...base, capUsd: 0, spendUsd: 0.1 }).budget.pct).toBe(100);
  });
});
