import { creditArgsToUsd, creditsKeyFor, creditsView, isPlatformMoneyTool, usdToCredits } from './mcp-credits-view.util.js';

const RATE = 264;

describe('mcp credits view', () => {
  it('names the credits field after the USD one', () => {
    expect(creditsKeyFor('costUsd')).toBe('costCredits');
    expect(creditsKeyFor('usd')).toBe('credits');
    expect(creditsKeyFor('usdPerSecond')).toBe('creditsPerSecond');
    expect(creditsKeyFor('maxAiVideoUsdPerVideo')).toBe('maxAiVideoCreditsPerVideo');
  });

  it('rounds a cost up and a cap to the nearest credit', () => {
    expect(usdToCredits(0.017, RATE)).toBe(4.5); // 4.488 → 4.5
    expect(usdToCredits(0.33, RATE)).toBe(88); // 87.12 → 88
    expect(usdToCredits(1.5, RATE, true)).toBe(396);
    expect(usdToCredits(0, RATE)).toBe(0);
  });

  it('turns every USD field of an answer into credits and drops the USD', () => {
    const out = creditsView(
      {
        totalUsd: 0.33,
        capUsd: 1.5,
        estimateUsd: '0.039',
        usdInr: 88,
        creditsPerUsd: 264,
        tools: [{ id: 'veo', usd: 0.4, credits: 106 }],
        serviceDailyCapUsd: { replies: 0.5, checks: null },
        name: 'Costs $0.33',
      },
      RATE,
    ) as Record<string, any>;
    expect(out).toEqual({
      totalCredits: 88,
      capCredits: 396,
      estimateCredits: 11, // 10.296 → whole credits above 10
      usdInr: 88,
      creditsPerUsd: 264,
      tools: [{ id: 'veo', credits: 106 }],
      serviceDailyCapCredits: { replies: 132, checks: null },
      name: 'Costs $0.33',
    });
  });

  it('converts tool-specific bare cost fields and drops rupee copies of AI budgets', () => {
    expect(creditsView({ total: { cost: 0.5, costByOp: { chat: 0.25 } } }, RATE, 'get_agent_impact')).toEqual({
      total: { costCredits: 132, costByOpCredits: { chat: 66 } },
    });
    expect(creditsView({ limitUsd: 0.2, limitInr: 17, maxDailyUsd: 5 }, RATE, 'get_ai_employee_budget')).toEqual({
      limitCredits: 53,
      maxDailyCredits: 1320,
    });
  });

  it('leaves the answer alone without a rate', () => {
    const v = { costUsd: 1 };
    expect(creditsView(v, 0)).toBe(v);
  });

  it('turns credit caps and confirmations back into USD, at any depth', () => {
    expect(creditArgsToUsd({ confirmCostCredits: 4.5, projectId: 'p' }, RATE)).toEqual({ confirmCostUsd: 0.017046, projectId: 'p' });
    expect(creditArgsToUsd({ settings: { broll: { maxAiVideoCreditsPerVideo: 396 } } }, RATE)).toEqual({
      settings: { broll: { maxAiVideoUsdPerVideo: 1.5 } },
    });
    // The org spend caps stay in credits: they are stored as the owner set them.
    const caps = { serviceDailyCapCredits: { replies: 132 }, dailySpendCapCredits: 500 };
    expect(creditArgsToUsd(caps, RATE)).toBe(caps);
    // An older caller's USD wins.
    expect(creditArgsToUsd({ confirmCostUsd: 0.4, confirmCostCredits: 1 }, RATE)).toEqual({ confirmCostUsd: 0.4 });
  });

  it('a confirmation in credits still covers the USD estimate it came from', () => {
    for (const usd of [0.017, 0.039, 0.31, 0.33, 1.234567]) {
      const shown = usdToCredits(usd, RATE);
      const back = creditArgsToUsd({ confirmCostCredits: shown }, RATE).confirmCostUsd as number;
      expect(back).toBeGreaterThanOrEqual(usd);
    }
  });

  it('keeps USD for Super Admin / Leadhood-only tools', () => {
    expect(isPlatformMoneyTool('Leadhood super admin only: the vendor prices')).toBe(true);
    expect(isPlatformMoneyTool("Leadhood only (super admins, or the owner / admin of Leadhood's own workspace)")).toBe(true);
    expect(isPlatformMoneyTool('What the AI edit of a project would cost')).toBe(false);
  });
});
