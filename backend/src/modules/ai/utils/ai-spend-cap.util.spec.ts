import {
  AiSpendCapExceededError,
  budgetAlertTtlSeconds,
  budgetAlertedRedisKey,
  buildBudgetPatch,
  budgetEventText,
  isServiceCapError,
  withServiceCapFallback,
  evaluateBudget,
  getMonthlySpendRedisKey,
  getServiceSpendRedisKey,
  getSpendCapRedisKey,
  resolveBudgetSettings,
  capCreditsFromUsd,
  capUsdFromCredits,
  hasAnySpendCap,
  spendCapMessage,
  type BudgetSnapshot,
} from './ai-spend-cap.util';

const base = (over: Partial<BudgetSnapshot> = {}): BudgetSnapshot => ({
  settings: resolveBudgetSettings({ dailySpendCapUsd: 10, monthlySpendCapUsd: 100 }),
  daySpendUsd: 0,
  monthSpendUsd: 0,
  serviceSpendUsd: {},
  dayFraction: 0.5,
  monthFraction: 0.5,
  ...over,
});

describe('resolveBudgetSettings', () => {
  it('fills defaults and drops bad values', () => {
    const s = resolveBudgetSettings({
      dailySpendCapUsd: '5',
      softAlertPcts: [95, 85, 150, 85],
      serviceDailyCapUsd: { replies: 2, bogus: 9, tasks: 0 },
      anomalyMultiplier: 0.5,
      alertChannel: 'sms',
    });
    expect(s).toEqual({
      dailySpendCapUsd: 5,
      monthlySpendCapUsd: null,
      softAlertPcts: [85, 95],
      serviceDailyCapUsd: { replies: 2 },
      // No rate given: old USD caps stay, no credit numbers.
      dailySpendCapCredits: null,
      monthlySpendCapCredits: null,
      serviceDailyCapCredits: {},
      anomalyMultiplier: 2,
      alertChannel: 'app',
    });
  });
  it('keeps anomaly off when set to 0', () => {
    expect(resolveBudgetSettings({ anomalyMultiplier: 0 }).anomalyMultiplier).toBe(0);
  });
});

describe('credit caps (owner 2026-11-25: limits in credits)', () => {
  const RATE = 100; // credits per USD

  it('converts both ways', () => {
    expect(capUsdFromCredits(500, RATE)).toBe(5);
    expect(capCreditsFromUsd(5, RATE)).toBe(500);
    expect(capCreditsFromUsd(0.001, RATE)).toBe(1); // a real cap never shows 0
    expect(capUsdFromCredits(500, 0)).toBeNull();
    expect(capCreditsFromUsd(5, 0)).toBeNull();
    expect(capUsdFromCredits(333, 264)).toBeCloseTo(1.261364, 6);
  });

  it('a credit cap is checked in USD at today\'s rate', () => {
    const s = resolveBudgetSettings({ dailySpendCapCredits: 500, dailySpendCapUsd: 5 }, RATE);
    expect(s.dailySpendCapCredits).toBe(500);
    expect(s.dailySpendCapUsd).toBe(5);
  });

  it('a rate change keeps the owner\'s credit number (the USD moves)', () => {
    const saved = { dailySpendCapCredits: 500, dailySpendCapUsd: 5, serviceDailyCapCredits: { replies: 200 }, serviceDailyCapUsd: { replies: 2 } };
    const later = resolveBudgetSettings(saved, 125);
    expect(later.dailySpendCapCredits).toBe(500);
    expect(later.dailySpendCapUsd).toBe(4);
    expect(later.serviceDailyCapCredits).toEqual({ replies: 200 });
    expect(later.serviceDailyCapUsd).toEqual({ replies: 1.6 });
  });

  it('unknown rate: a credit cap falls back to the USD saved with it', () => {
    const s = resolveBudgetSettings({ monthlySpendCapCredits: 3000, monthlySpendCapUsd: 30 }, 0);
    expect(s.monthlySpendCapUsd).toBe(30);
    expect(s.monthlySpendCapCredits).toBe(3000);
  });

  it('old USD-only settings keep working and read as credits', () => {
    const s = resolveBudgetSettings({ dailySpendCapUsd: 10, serviceDailyCapUsd: { tasks: 0.5 } }, RATE);
    expect(s.dailySpendCapUsd).toBe(10);
    expect(s.dailySpendCapCredits).toBe(1000);
    expect(s.serviceDailyCapUsd).toEqual({ tasks: 0.5 });
    expect(s.serviceDailyCapCredits).toEqual({ tasks: 50 });
    expect(hasAnySpendCap({ dailySpendCapUsd: 10 })).toBe(true);
    expect(hasAnySpendCap({ serviceDailyCapCredits: { replies: 5 } })).toBe(true);
    expect(hasAnySpendCap({ serviceDailyCapUsd: { replies: null } })).toBe(false);
    expect(hasAnySpendCap(null)).toBe(false);
  });

  it('the cap trips at the right credit amount', () => {
    const settings = resolveBudgetSettings({ dailySpendCapCredits: 500, dailySpendCapUsd: 5 }, 125); // 500 credits = $4 now
    const snap = (usd: number) => base({ settings, daySpendUsd: usd, dayFraction: 0.1, monthSpendUsd: 0 });
    expect(evaluateBudget(snap(3.99)).map((e) => e.kind)).not.toContain('budget_crossed');
    const ev = evaluateBudget(snap(4));
    expect(ev).toEqual([expect.objectContaining({ kind: 'budget_crossed', capUsd: 4, capCredits: 500 })]);
    const text = budgetEventText(ev[0], 125);
    expect(text.body).toContain("Today's 500-credit AI limit is used up");
    expect(text.body).not.toContain('$');
  });

  it('the stop message says credits, never dollars', () => {
    const e = new AiSpendCapExceededError('o', 4, 4.2, false, 'day', 500);
    expect(e.message).toContain("Today's 500-credit AI limit is used up");
    expect(e.message).not.toContain('$');
    expect(e.capCredits).toBe(500);
    expect(spendCapMessage('month', 3000, true)).toContain("This month's 3,000-credit AI limit is used up");
    expect(spendCapMessage('replies', 200)).toContain('AI limit for replies is used up');
    expect(new AiSpendCapExceededError('o', 1, null, true, 'day').message).not.toContain('$');
  });

  it('a credit patch stores the credits as typed plus the USD at today\'s rate', () => {
    expect(buildBudgetPatch({ dailySpendCapCredits: 500, monthlySpendCapCredits: 0 }, { creditsPerUsd: RATE })).toEqual({
      dailySpendCapCredits: 500,
      dailySpendCapUsd: 5,
      monthlySpendCapCredits: null,
      monthlySpendCapUsd: null,
    });
    // Credits win when both are sent.
    expect(buildBudgetPatch({ dailySpendCapCredits: 300, dailySpendCapUsd: 99 }, { creditsPerUsd: RATE })).toMatchObject({
      dailySpendCapCredits: 300,
      dailySpendCapUsd: 3,
    });
  });

  it('a USD patch (older callers) clears the credit cap', () => {
    expect(buildBudgetPatch({ dailySpendCapUsd: 2 }, { creditsPerUsd: RATE })).toEqual({
      dailySpendCapUsd: 2,
      dailySpendCapCredits: null,
    });
  });

  it('partial update: one service changes, the other saved limits stay', () => {
    const current = {
      dailySpendCapCredits: 500,
      serviceDailyCapCredits: { replies: 200, tasks: 50 },
      serviceDailyCapUsd: { replies: 2, tasks: 0.5, calls: 1 },
    };
    const patch = buildBudgetPatch({ serviceDailyCapCredits: { tasks: 80 } }, { creditsPerUsd: RATE, current });
    expect(patch).toEqual({
      serviceDailyCapCredits: { replies: 200, tasks: 80 },
      serviceDailyCapUsd: { replies: 2, tasks: 0.8, calls: 1 },
    });
    // Day / month caps are not in the patch, so the shallow merge keeps them.
    expect(patch).not.toHaveProperty('dailySpendCapCredits');
    // 0 removes only that service.
    expect(buildBudgetPatch({ serviceDailyCapCredits: { replies: 0 } }, { creditsPerUsd: RATE, current })).toEqual({
      serviceDailyCapCredits: { tasks: 50 },
      serviceDailyCapUsd: { tasks: 0.5, calls: 1 },
    });
    // A USD service cap clears that service's credit cap only.
    expect(buildBudgetPatch({ serviceDailyCapUsd: { tasks: 1 } }, { creditsPerUsd: RATE, current })).toEqual({
      serviceDailyCapCredits: { replies: 200 },
      serviceDailyCapUsd: { replies: 2, tasks: 1, calls: 1 },
    });
  });

  it('rejects bad credit values', () => {
    expect(() => buildBudgetPatch({ dailySpendCapCredits: -5 }, { creditsPerUsd: RATE })).toThrow(/dailySpendCapCredits/);
    expect(() => buildBudgetPatch({ serviceDailyCapCredits: { nope: 1 } })).toThrow(/unknown service/);
  });
});

describe('buildBudgetPatch', () => {
  it('maps 0 to null and validates services', () => {
    expect(buildBudgetPatch({ monthlySpendCapUsd: 0, serviceDailyCapUsd: { calls: 1, marketing: 0 } })).toEqual({
      monthlySpendCapUsd: null,
      monthlySpendCapCredits: null,
      serviceDailyCapUsd: { calls: 1 },
      serviceDailyCapCredits: {},
    });
    expect(() => buildBudgetPatch({ serviceDailyCapUsd: { nope: 1 } })).toThrow(/unknown service/);
    expect(() => buildBudgetPatch({ alertChannel: 'pigeon' })).toThrow(/alertChannel/);
    expect(() => buildBudgetPatch({ anomalyMultiplier: 0.3 })).toThrow(/anomalyMultiplier/);
  });
  it('ignores fields not given', () => {
    expect(buildBudgetPatch({})).toEqual({});
  });
});

describe('redis keys', () => {
  const d = new Date('2026-11-03T10:00:00Z');
  it('scopes day, month and service', () => {
    expect(getSpendCapRedisKey('o', d)).toBe('ai:spend:o:2026-11-03');
    expect(getMonthlySpendRedisKey('o', d)).toBe('ai:spend:o:2026-11');
    expect(getServiceSpendRedisKey('o', 'replies', d)).toBe('ai:spend:o:2026-11-03:replies');
  });

  it('dedupes month alerts per month, day and service alerts per day', () => {
    expect(budgetAlertedRedisKey('o', 'day:85', d)).toBe('ai:budget:alerted:o:2026-11-03:day:85');
    expect(budgetAlertedRedisKey('o', 'service:tasks', d)).toBe('ai:budget:alerted:o:2026-11-03:service:tasks');
    expect(budgetAlertedRedisKey('o', 'month:100', d)).toBe('ai:budget:alerted:o:2026-11:month:100');
    expect(budgetAlertedRedisKey('o', 'month:pace', d)).toBe('ai:budget:alerted:o:2026-11:month:pace');
    expect(budgetAlertTtlSeconds('month:95')).toBeGreaterThan(31 * 24 * 3600);
    expect(budgetAlertTtlSeconds('day:95')).toBe(30 * 3600);
  });
});

describe('isServiceCapError', () => {
  it('is true only for a per-service cap, never for the org-wide day / month caps', () => {
    expect(isServiceCapError(new AiSpendCapExceededError('o', 1, 1.2, false, 'decisions'))).toBe(true);
    expect(isServiceCapError(new AiSpendCapExceededError('o', 1, 1.2, false, 'extraction'))).toBe(true);
    expect(isServiceCapError(new AiSpendCapExceededError('o', 1, 1.2, false, 'day'))).toBe(false);
    expect(isServiceCapError(new AiSpendCapExceededError('o', 1, null, true, 'month'))).toBe(false);
    expect(isServiceCapError(new Error('boom'))).toBe(false);
    expect(isServiceCapError(null)).toBe(false);
  });

  it('decisions cap reached in the reply turn: the step falls back and the reply goes on', async () => {
    const onSkipped = jest.fn();
    const analysis = await withServiceCapFallback(
      Promise.reject(new AiSpendCapExceededError('o', 1, 1.2, false, 'decisions')),
      () => ({ intent: 'GENERAL_INQUIRY', requiresEscalation: false }),
      onSkipped,
    );
    expect(analysis).toEqual({ intent: 'GENERAL_INQUIRY', requiresEscalation: false });
    expect(onSkipped).toHaveBeenCalledWith(expect.objectContaining({ scope: 'decisions' }));
    await expect(withServiceCapFallback(Promise.resolve(7), () => 0)).resolves.toBe(7);
  });

  it('org-wide caps and other errors still reach the handoff path', async () => {
    await expect(
      withServiceCapFallback(Promise.reject(new AiSpendCapExceededError('o', 5, 5.1, false, 'day')), () => null),
    ).rejects.toMatchObject({ scope: 'day' });
    await expect(withServiceCapFallback(Promise.reject(new Error('boom')), () => null)).rejects.toThrow('boom');
  });

  it('tells the owner what a service cap does to customer replies', () => {
    const base = { kind: 'service_budget_crossed' as const, key: 'service:x', spentUsd: 2, capUsd: 2, ratio: 100 };
    expect(budgetEventText({ ...base, scope: 'decisions' }).body).toContain('Customer replies keep going without this step');
    expect(budgetEventText({ ...base, scope: 'replies' }).body).toContain('Customer replies are paused for today');
    expect(budgetEventText({ ...base, scope: 'tasks' }).body).toContain('Customer replies and other jobs keep running');
  });
});

describe('evaluateBudget', () => {
  it('is quiet under the first step', () => {
    expect(evaluateBudget(base({ daySpendUsd: 8.4, dayFraction: 0.9, monthSpendUsd: 10 }))).toEqual([]);
  });
  it('fires soft then threshold then hard, once per step', () => {
    const kinds = (spend: number) => evaluateBudget(base({ daySpendUsd: spend, dayFraction: 0.9 })).map((e) => `${e.kind}@${e.key}`);
    expect(kinds(8.5)).toEqual(['soft_budget_crossed@day:85']);
    expect(kinds(9.6)).toEqual(['soft_budget_crossed@day:85', 'threshold_crossed@day:95', 'projected_limit_exceeded@day:pace']);
    expect(kinds(10)).toEqual(['budget_crossed@day:100']);
  });
  it('projects the monthly pace only after a quarter of the month', () => {
    expect(evaluateBudget(base({ monthSpendUsd: 30, monthFraction: 0.2 }))).toEqual([]);
    const ev = evaluateBudget(base({ monthSpendUsd: 30, monthFraction: 0.25 }));
    expect(ev.map((e) => e.kind)).toEqual(['projected_limit_exceeded']);
    expect(ev[0].projectedUsd).toBe(120);
    // Owners see credits only: 120 USD × 264 credits per USD.
    const text = budgetEventText(ev[0], 264);
    expect(text.body).toContain('31,680 credits');
    expect(text.body).not.toContain('$');
    expect(budgetEventText(ev[0]).body).not.toContain('$');
  });
  it('flags a service at its cap and a spend anomaly', () => {
    const s = base({
      settings: resolveBudgetSettings({ serviceDailyCapUsd: { tasks: 1 } }),
      serviceSpendUsd: { tasks: 1.2 },
      hour: { spendUsd: 1, calls: 400, medianSpendUsd: 0.3, medianCalls: 120 },
    });
    const ev = evaluateBudget(s);
    expect(ev.map((e) => e.kind)).toEqual(['service_budget_crossed', 'spend_anomaly']);
    expect(ev[1].ratio).toBeCloseTo(3.33, 1);
  });
  it('does not call a quiet night hour an anomaly', () => {
    const s = base({ hour: { spendUsd: 0.03, calls: 12, medianSpendUsd: 0, medianCalls: 0 } });
    expect(evaluateBudget(s)).toEqual([]);
  });
  it('reports runaway turns', () => {
    const ev = evaluateBudget(base({ runawayTurns: [{ operationType: 'general_chat', reason: 'max_tokens' }] }));
    expect(ev[0]).toMatchObject({ kind: 'runaway_turn', ratio: 1 });
    expect(budgetEventText(ev[0]).title).toContain('runaway');
  });
});
